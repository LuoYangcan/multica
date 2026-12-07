// @vitest-environment node
import { mkdtemp, readFile, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { stopPostgres, type PostgresLayout, type PostgresRunner } from "./postgres";

async function layoutWithPidFile(pidFile: string | null): Promise<PostgresLayout> {
  const dataDir = await mkdtemp(join(tmpdir(), "multica local-pgdata-"));
  if (pidFile !== null) await writeFile(join(dataDir, "postmaster.pid"), pidFile);
  return { binDir: "/bundle/postgres/bin", dataDir, socketDir: "/tmp/s", logFile: "/tmp/l" };
}

function fakeRun(psOutput: string | null) {
  const calls: string[][] = [];
  const run: PostgresRunner = async (file, args) => {
    calls.push([file, ...args]);
    if (file === "/bin/ps") {
      return psOutput === null ? { code: 1, output: "" } : { code: 0, output: psOutput };
    }
    return { code: 0, output: "" };
  };
  return { run, calls };
}

describe("stopPostgres", () => {
  it("does nothing without a postmaster.pid", async () => {
    const layout = await layoutWithPidFile(null);
    const { run, calls } = fakeRun(null);

    await stopPostgres(layout, run);
    expect(calls).toEqual([]);
  });

  it("stops a postmaster running on the data directory", async () => {
    const layout = await layoutWithPidFile("4242\n/data\n");
    const { run, calls } = fakeRun(`/bundle/postgres/bin/postgres -D ${layout.dataDir}\n`);

    await stopPostgres(layout, run);
    expect(calls).toEqual([
      ["/bin/ps", "-o", "command=", "-p", "4242"],
      ["/bundle/postgres/bin/pg_ctl", "-D", layout.dataDir, "-m", "fast", "-w", "stop"],
    ]);
  });

  it("leaves a pid file whose process is gone for PostgreSQL to clear", async () => {
    const layout = await layoutWithPidFile("4242\n");
    const { run, calls } = fakeRun(null);

    await stopPostgres(layout, run);
    expect(calls).toHaveLength(1);
    await expect(readFile(join(layout.dataDir, "postmaster.pid"), "utf-8")).resolves.toBe("4242\n");
  });

  it("removes a stale pid file now pointing at an unrelated process without signalling it", async () => {
    const layout = await layoutWithPidFile("4242\n");
    const { run, calls } = fakeRun("/Applications/Notes.app/Contents/MacOS/Notes\n");

    await stopPostgres(layout, run);
    expect(calls.map(([file]) => file)).toEqual(["/bin/ps"]);
    await expect(readFile(join(layout.dataDir, "postmaster.pid"))).rejects.toThrow();
  });
});
