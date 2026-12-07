import { app, dialog, shell } from "electron";
import type { ChildProcess } from "child_process";
import { randomBytes, randomInt } from "crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "fs/promises";
import { join } from "path";
import { resolveDialogLocale } from "../dialog-locale";
import { requestLocalSessionToken } from "./auto-login";
import { backendEnv } from "./backend-env";
import { LOCAL_ACCOUNT_EMAIL, LOCAL_API_URL } from "./edition";
import { createLocalBackend, type LocalBackend } from "./lifecycle";
import { startPostgres, stopPostgres, type PostgresRunner } from "./postgres";
import { expectSuccess, runCommand } from "./run-command";
import {
  startServer,
  stopOrphanServer,
  stopServer,
  waitForServerReady,
} from "./server-process";

const LOG_FILES = ["backend.log", "postgres.log", "migrate.log", "server.log"];

export type LocalBackendLaunch =
  | { ok: true; sessionToken: string | null }
  | { ok: false };

/**
 * Starts PostgreSQL, migrations, and the server bundled under
 * Resources/backend, and stops them again when the app quits. On failure the
 * user has been shown the error and the caller should quit.
 */
export async function launchLocalBackend(
  getLocale: () => string,
): Promise<LocalBackendLaunch> {
  const userData = app.getPath("userData");
  const logsDir = join(userData, "logs");
  const copy = dialogCopy(getLocale());
  const log = (message: string) =>
    appendFile(
      join(logsDir, "backend.log"),
      `${new Date().toISOString()} ${message}\n`,
    ).catch(() => {});

  try {
    await mkdir(logsDir, { recursive: true });
    // Keep the previous launch's logs one generation back.
    await Promise.all(
      LOG_FILES.map((name) =>
        rename(join(logsDir, name), join(logsDir, `${name}.1`)).catch(() => {}),
      ),
    );
    const backend = await createBackend(userData, logsDir, copy, log);
    stopOnQuit(backend, log);
    return { ok: true, sessionToken: await backend.start() };
  } catch (error) {
    await log(`start failed: ${errorMessage(error)}`);
    const { response } = await dialog.showMessageBox({
      type: "error",
      message: copy.startFailed,
      detail: `${errorMessage(error).slice(0, 1000)}\n\n${copy.logs(logsDir)}`,
      buttons: [copy.openLogs, copy.quit],
    });
    if (response === 0) await shell.openPath(logsDir);
    return { ok: false };
  }
}

async function createBackend(
  userData: string,
  logsDir: string,
  copy: DialogCopy,
  log: (message: string) => Promise<void>,
): Promise<LocalBackend> {
  const backendDir = join(process.resourcesPath, "backend");
  const pidFile = join(userData, "server.pid");
  const postgres = {
    binDir: join(backendDir, "postgres", "bin"),
    dataDir: join(userData, "pgdata"),
    // macOS caps socket paths at 104 bytes, which a path under Application
    // Support can exceed. The per-user temp dir is short and private; it is
    // read from the system because $TMPDIR is whatever launched the app.
    socketDir: join(await darwinUserTempDir(), "multica-local-pg"),
    logFile: join(logsDir, "postgres.log"),
  };
  const verificationCode = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const env = backendEnv({
    base: process.env,
    socketDir: postgres.socketDir,
    jwtSecret: await loadOrCreateSecret(join(userData, "jwt-secret")),
    verificationCode,
    uploadsDir: join(userData, "uploads"),
  });
  const run: PostgresRunner = (file, args, input) =>
    runCommand(file, args, { env, input });

  let server: ChildProcess | null = null;
  let serverReady = false;
  let serverStopRequested = false;

  return createLocalBackend(
    {
      stopOrphanServer: () => stopOrphanServer(pidFile),
      startPostgres: () => startPostgres(postgres, run),
      migrate: async () => {
        const { code, output } = await runCommand(join(backendDir, "migrate"), ["up"], {
          cwd: backendDir,
          env,
        });
        await writeFile(join(logsDir, "migrate.log"), output);
        if (code !== 0) throw new Error(`migrate up exited with code ${code}; see migrate.log`);
      },
      startServer: async () => {
        // cwd is where the server finds its migrations directory.
        const child = await startServer({
          serverBin: join(backendDir, "server"),
          cwd: backendDir,
          env,
          logFile: join(logsDir, "server.log"),
          pidFile,
        });
        server = child;
        child.once("exit", (code, signal) => {
          // An exit during startup is reported by the start failure instead.
          if (!serverReady || serverStopRequested) return;
          void log(`server exited unexpectedly (code ${code ?? signal})`);
          void dialog
            .showMessageBox({
              type: "error",
              message: copy.serverExited,
              detail: copy.logs(logsDir),
              buttons: [copy.openLogs, copy.ok],
            })
            .then(({ response }) => {
              if (response === 0) void shell.openPath(logsDir);
            });
        });
        await waitForServerReady(child, LOCAL_API_URL);
        serverReady = true;
      },
      signIn: () =>
        requestLocalSessionToken({
          apiUrl: LOCAL_API_URL,
          email: LOCAL_ACCOUNT_EMAIL,
          code: verificationCode,
        }),
      stopServer: async () => {
        serverStopRequested = true;
        if (server) await stopServer(server, pidFile);
      },
      stopPostgres: () => stopPostgres(postgres, run),
    },
    (error) => void log(`automatic sign-in failed: ${errorMessage(error)}`),
  );
}

/**
 * Holds the quit until the server and PostgreSQL have stopped. will-quit runs
 * after the daemon's before-quit gate, so the daemon is already down by then.
 */
function stopOnQuit(backend: LocalBackend, log: (message: string) => Promise<void>): void {
  let stopping = false;
  let stopped = false;
  app.on("will-quit", (event) => {
    if (stopped) return;
    event.preventDefault();
    if (stopping) return;
    stopping = true;
    void backend
      .stop()
      .catch((error) => log(`stop failed: ${errorMessage(error)}`))
      .finally(() => {
        stopped = true;
        app.quit();
      });
  });
}

async function darwinUserTempDir(): Promise<string> {
  const output = await expectSuccess(
    "getconf DARWIN_USER_TEMP_DIR",
    runCommand("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], { env: process.env }),
  );
  return output.trim();
}

async function loadOrCreateSecret(path: string): Promise<string> {
  const existing = await readFile(path, "utf-8").catch(() => "");
  if (existing.trim()) return existing.trim();
  const secret = randomBytes(32).toString("hex");
  await writeFile(path, secret, { mode: 0o600 });
  return secret;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type DialogCopy = ReturnType<typeof dialogCopy>;

function dialogCopy(locale: string) {
  return resolveDialogLocale(locale).startsWith("zh")
    ? {
        startFailed: "Multica Local 启动失败",
        serverExited: "本地服务意外退出，请退出并重新打开 Multica Local。",
        logs: (dir: string) => `日志目录：${dir}`,
        openLogs: "打开日志目录",
        quit: "退出",
        ok: "好",
      }
    : {
        startFailed: "Multica Local could not start",
        serverExited: "The local server stopped unexpectedly. Quit and reopen Multica Local.",
        logs: (dir: string) => `Logs: ${dir}`,
        openLogs: "Open Logs Folder",
        quit: "Quit",
        ok: "OK",
      };
}
