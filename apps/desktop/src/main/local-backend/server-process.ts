import { spawn, type ChildProcess } from "child_process";
import { closeSync, openSync } from "fs";
import { readFile, rm, writeFile } from "fs/promises";
import { runCommand } from "./run-command";

const STOP_TIMEOUT_MS = 10_000;
const READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 250;
const READY_POLL_TIMEOUT_MS = 2_000;

export interface ServerLaunch {
  serverBin: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  logFile: string;
  pidFile: string;
}

// Matched by suffix because the app may have been moved since the orphan started.
const BUNDLED_SERVER_SUFFIX = "/Contents/Resources/backend/server";

/**
 * A force-quit leaves the server running and holding the port. Its pid file
 * survives in userData; the pid may have been reused by an unrelated process
 * since, so only a process running a bundled server binary is signalled.
 */
export async function stopOrphanServer(pidFile: string): Promise<void> {
  const pid = Number.parseInt(await readFile(pidFile, "utf-8").catch(() => ""), 10);
  if (
    Number.isInteger(pid) &&
    pid > 0 &&
    (await executableOf(pid))?.endsWith(BUNDLED_SERVER_SUFFIX)
  ) {
    signal(pid, "SIGTERM");
    if (!(await waitFor(() => !isAlive(pid), STOP_TIMEOUT_MS))) {
      signal(pid, "SIGKILL");
    }
  }
  await rm(pidFile, { force: true });
}

export async function startServer(launch: ServerLaunch): Promise<ChildProcess> {
  const log = openSync(launch.logFile, "a");
  const child = spawn(launch.serverBin, [], {
    cwd: launch.cwd,
    env: launch.env,
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  await writeFile(launch.pidFile, String(child.pid));
  return child;
}

export async function waitForServerReady(
  child: ChildProcess,
  apiUrl: string,
): Promise<void> {
  const ready = await waitFor(async () => {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`server exited before becoming ready (code ${child.exitCode ?? child.signalCode})`);
    }
    try {
      const response = await fetch(`${apiUrl}/readyz`, {
        signal: AbortSignal.timeout(READY_POLL_TIMEOUT_MS),
      });
      return response.ok;
    } catch {
      return false;
    }
  }, READY_TIMEOUT_MS);
  if (!ready) throw new Error(`server was not ready within ${READY_TIMEOUT_MS / 1000}s`);
}

export async function stopServer(child: ChildProcess, pidFile: string): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    const timedOut = await Promise.race([
      exited.then(() => false),
      delay(STOP_TIMEOUT_MS).then(() => true),
    ]);
    if (timedOut) {
      child.kill("SIGKILL");
      await exited;
    }
  }
  await rm(pidFile, { force: true });
}

async function executableOf(pid: number): Promise<string | null> {
  const { code, output } = await runCommand("/bin/ps", ["-o", "comm=", "-p", String(pid)], {
    env: process.env,
  });
  return code === 0 ? output.trim() : null;
}

/** The process may exit on its own between the check and the signal. */
function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch {
    // Already gone.
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(
  check: () => boolean | Promise<boolean>,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await delay(READY_POLL_MS);
  }
  return false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
