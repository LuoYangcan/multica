import { access, appendFile, mkdir, readFile, rename, rm, writeFile } from "fs/promises";
import { join } from "path";
import { expectSuccess, type CommandResult } from "./run-command";

const DB_USER = "multica";
const DB_NAME = "multica";
// Rewritten on every start and pulled in by postgresql.conf, so the socket
// directory can follow the current temp dir without editing the main file.
const SETTINGS_FILE = "multica-local.conf";

export interface PostgresLayout {
  binDir: string;
  dataDir: string;
  socketDir: string;
  logFile: string;
}

export type PostgresRunner = (
  file: string,
  args: readonly string[],
  input?: string,
) => Promise<CommandResult>;

export function databaseUrl(socketDir: string): string {
  return `postgres://${DB_USER}@/${DB_NAME}?host=${encodeURIComponent(socketDir)}&sslmode=disable`;
}

export async function startPostgres(
  layout: PostgresLayout,
  run: PostgresRunner,
): Promise<void> {
  if (!(await exists(join(layout.dataDir, "PG_VERSION")))) {
    await initCluster(layout, run);
  }
  await writeFile(join(layout.dataDir, SETTINGS_FILE), settings(layout.socketDir));
  await mkdir(layout.socketDir, { recursive: true, mode: 0o700 });

  // A postmaster left behind by a force-quit still owns the data directory.
  await stopPostgres(layout, run);
  await expectSuccess(
    "pg_ctl start",
    run(join(layout.binDir, "pg_ctl"), [
      "-D",
      layout.dataDir,
      "-l",
      layout.logFile,
      "-w",
      "-t",
      "60",
      "start",
    ]),
  );
}

/** Stops the postmaster when one is running on the data directory. */
export async function stopPostgres(
  layout: PostgresLayout,
  run: PostgresRunner,
): Promise<void> {
  const pidFile = join(layout.dataDir, "postmaster.pid");
  const firstLine = (await readFile(pidFile, "utf-8").catch(() => "")).split("\n", 1)[0];
  const pid = Number.parseInt(firstLine, 10);
  if (!Number.isInteger(pid) || pid <= 0) return;

  const ps = await run("/bin/ps", ["-o", "command=", "-p", String(pid)]);
  // No such process: PostgreSQL clears the stale file itself on start.
  if (ps.code !== 0) return;
  // After an unclean shutdown the pid may now belong to an unrelated process,
  // which pg_ctl would signal and PostgreSQL would refuse to start over.
  if (!ps.output.includes(` -D ${layout.dataDir}`)) {
    await rm(pidFile, { force: true });
    return;
  }
  await expectSuccess(
    "pg_ctl stop",
    run(join(layout.binDir, "pg_ctl"), ["-D", layout.dataDir, "-m", "fast", "-w", "stop"]),
  );
}

async function initCluster(layout: PostgresLayout, run: PostgresRunner): Promise<void> {
  // Built under a temporary name and renamed when complete, so an interrupted
  // first launch starts over instead of leaving a cluster without its database.
  const initDir = `${layout.dataDir}.init`;
  await rm(initDir, { recursive: true, force: true });
  await expectSuccess(
    "initdb",
    run(join(layout.binDir, "initdb"), [
      "-D",
      initDir,
      "-U",
      DB_USER,
      "--auth=trust",
      "--encoding=UTF8",
      // A C locale would make pg_trgm drop CJK characters.
      "--locale=en_US.UTF-8",
    ]),
  );
  // exit_on_error turns a failed statement into a non-zero exit code.
  await expectSuccess(
    "create database",
    run(
      join(layout.binDir, "postgres"),
      ["--single", "-D", initDir, "-c", "exit_on_error=on", "postgres"],
      `CREATE DATABASE ${DB_NAME};\n`,
    ),
  );
  await appendFile(
    join(initDir, "postgresql.conf"),
    `\ninclude_if_exists = '${SETTINGS_FILE}'\n`,
  );
  await rename(initDir, layout.dataDir);
}

function settings(socketDir: string): string {
  return [
    // Unix socket only: nothing else on the machine or network can connect.
    "listen_addresses = ''",
    `unix_socket_directories = '${socketDir.replace(/'/g, "''")}'`,
    // The bundled PostgreSQL ships without LLVM.
    "jit = off",
    "",
  ].join("\n");
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
