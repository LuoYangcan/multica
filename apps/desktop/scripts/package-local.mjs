#!/usr/bin/env node
// Packages the "Multica Local" edition (electron-builder.local.yml) on a
// macOS arm64 host:
//   1. stages build-local/backend, shipped as Resources/backend: the Go server
//      and migrate binaries, the server/migrations directory they read at
//      runtime, and a relocatable PostgreSQL build;
//   2. bundles the CLI and the voice engine as a normal package build does;
//   3. builds the Electron bundles with MAIN_VITE_LOCAL_EDITION=true;
//   4. runs electron-builder with the local config (ad-hoc signed DMG in
//      dist-local/).

import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveVersion, envWithLocalBins } from "./package.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(here, "..");
const repoRoot = resolve(desktopRoot, "..", "..");
const serverDir = join(repoRoot, "server");
const stageRoot = join(desktopRoot, "build-local");
const backendDir = join(stageRoot, "backend");

// Relocatable builds (dylibs resolve through @loader_path) that include
// contrib, which the migrations need for pgcrypto and pg_trgm.
const PG_VERSION = "17.12.0";
const PG_ASSET = `postgresql-${PG_VERSION}-aarch64-apple-darwin.tar.gz`;
const PG_URL = `https://github.com/theseus-rs/postgresql-binaries/releases/download/${PG_VERSION}/${PG_ASSET}`;
const PG_SHA256 = "2f752033b208f9a6a12ef64a9ee23bf19149cff160841980db1e221bf7d24809";
const PG_BINARIES = ["postgres", "initdb", "pg_ctl"];
// LLVM is only for JIT (disabled at runtime) and Python only for PL/Python;
// together they are most of the download.
const PG_LIB_EXCLUDES = [/^libLLVM/, /^llvmjit/, /^bitcode$/, /python/i, /\.a$/, /^pgxs$/, /^pkgconfig$/];

function log(message) {
  console.log(`[package-local] ${message}`);
}

function run(command, args, extraEnv = {}) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    cwd: desktopRoot,
    env: { ...envWithLocalBins(), ...extraEnv },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function git(...args) {
  try {
    return execFileSync("git", args, { encoding: "utf-8", cwd: repoRoot }).trim();
  } catch {
    return "";
  }
}

async function downloadPostgres() {
  const file = join(stageRoot, "cache", PG_ASSET);
  if (!existsSync(file)) {
    await mkdir(dirname(file), { recursive: true });
    log(`downloading ${PG_URL}`);
    const response = await fetch(PG_URL);
    if (!response.ok) throw new Error(`${PG_URL}: HTTP ${response.status}`);
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
  }
  const digest = createHash("sha256").update(await readFile(file)).digest("hex");
  if (digest !== PG_SHA256) {
    await rm(file, { force: true });
    throw new Error(`${PG_ASSET} has sha256 ${digest}, expected ${PG_SHA256}`);
  }
  return file;
}

async function stagePostgres(destDir) {
  const tarball = await downloadPostgres();
  const extractDir = await mkdtemp(join(tmpdir(), "multica-local-pg-"));
  try {
    execFileSync("tar", ["-xzf", tarball, "-C", extractDir]);
    const pgRoot = join(extractDir, `postgresql-${PG_VERSION}-aarch64-apple-darwin`);
    await mkdir(join(destDir, "bin"), { recursive: true });
    for (const name of PG_BINARIES) {
      await cp(join(pgRoot, "bin", name), join(destDir, "bin", name));
    }
    // verbatimSymlinks keeps the relative dylib links pointing inside the bundle.
    await cp(join(pgRoot, "lib"), join(destDir, "lib"), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (src) => !PG_LIB_EXCLUDES.some((pattern) => pattern.test(basename(src))),
    });
    await cp(join(pgRoot, "share"), join(destDir, "share"), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (src) => basename(src) !== "doc",
    });
    for (const notice of ["LICENSE", "COPYRIGHT", "dependency-notices"]) {
      await cp(join(pgRoot, notice), join(destDir, notice), { recursive: true });
    }
  } finally {
    await rm(extractDir, { recursive: true, force: true });
  }
}

async function main() {
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    console.error("[package-local] the local edition is built on and for macOS arm64 only");
    process.exit(1);
  }

  const version = deriveVersion();
  await rm(backendDir, { recursive: true, force: true });
  await mkdir(backendDir, { recursive: true });

  const ldflags = `-X main.version=${version || "dev"} -X main.commit=${git("rev-parse", "--short", "HEAD") || "unknown"}`;
  for (const [name, pkg] of [
    ["server", "./cmd/server"],
    ["migrate", "./cmd/migrate"],
  ]) {
    log(`go build ${pkg}`);
    execFileSync("go", ["build", "-ldflags", ldflags, "-o", join(backendDir, name), pkg], {
      cwd: serverDir,
      stdio: "inherit",
      env: { ...process.env, CGO_ENABLED: "0", GOOS: "darwin", GOARCH: "arm64" },
    });
  }
  // Next to the binaries, where server and migrate look for it.
  await cp(join(serverDir, "migrations"), join(backendDir, "migrations"), { recursive: true });
  log(`staging PostgreSQL ${PG_VERSION}`);
  await stagePostgres(join(backendDir, "postgres"));

  run("node", [join(here, "bundle-cli.mjs")]);
  if (!statSync(join(desktopRoot, "resources", "bin", "multica"), { throwIfNoEntry: false })?.isFile()) {
    console.error("[package-local] the bundled CLI is missing; install Go and retry");
    process.exit(1);
  }
  run("node", [join(here, "bundle-voice-engine.mjs")]);
  run("electron-vite", ["build"], { MAIN_VITE_LOCAL_EDITION: "true" });

  await rm(join(desktopRoot, "dist-local"), { recursive: true, force: true });
  run("electron-builder", [
    "--config",
    "electron-builder.local.yml",
    "--mac",
    "--arm64",
    "--publish",
    "never",
    ...(version ? [`-c.extraMetadata.version=${version}`] : []),
  ]);
}

await main();
