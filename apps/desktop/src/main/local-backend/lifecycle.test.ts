// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createLocalBackend, type LocalBackendSteps } from "./lifecycle";

function recordingSteps(overrides: Partial<LocalBackendSteps> = {}) {
  const calls: string[] = [];
  const step =
    <T>(name: string, result?: T) =>
    async () => {
      calls.push(name);
      return result as T;
    };
  const steps: LocalBackendSteps = {
    stopOrphanServer: step("stopOrphanServer"),
    startPostgres: step("startPostgres"),
    migrate: step("migrate"),
    startServer: step("startServer"),
    signIn: step("signIn", "token-1"),
    stopServer: step("stopServer"),
    stopPostgres: step("stopPostgres"),
  };
  for (const [name, impl] of Object.entries(overrides)) {
    steps[name as keyof LocalBackendSteps] = (async () => {
      calls.push(name);
      return (impl as () => Promise<unknown>)();
    }) as never;
  }
  return { steps, calls };
}

describe("createLocalBackend", () => {
  it("starts PostgreSQL, migrates, starts the server, then signs in", async () => {
    const { steps, calls } = recordingSteps();
    const backend = createLocalBackend(steps, vi.fn());

    await expect(backend.start()).resolves.toBe("token-1");
    expect(calls).toEqual([
      "stopOrphanServer",
      "startPostgres",
      "migrate",
      "startServer",
      "signIn",
    ]);
  });

  it("stops the server before PostgreSQL", async () => {
    const { steps, calls } = recordingSteps();
    const backend = createLocalBackend(steps, vi.fn());
    await backend.start();
    calls.length = 0;

    await backend.stop();
    expect(calls).toEqual(["stopServer", "stopPostgres"]);
  });

  it("does not start the server when migrations fail, and stops only PostgreSQL", async () => {
    const { steps, calls } = recordingSteps({
      migrate: () => Promise.reject(new Error("migrate up exited with code 1")),
    });
    const backend = createLocalBackend(steps, vi.fn());

    await expect(backend.start()).rejects.toThrow("migrate up");
    await backend.stop();
    expect(calls).toEqual([
      "stopOrphanServer",
      "startPostgres",
      "migrate",
      "stopPostgres",
    ]);
  });

  it("still stops PostgreSQL when stopping the server fails", async () => {
    const { steps, calls } = recordingSteps({
      stopServer: () => Promise.reject(new Error("kill failed")),
    });
    const backend = createLocalBackend(steps, vi.fn());
    await backend.start();

    await expect(backend.stop()).rejects.toThrow("kill failed");
    expect(calls.slice(-2)).toEqual(["stopServer", "stopPostgres"]);
  });

  it("reports a failed sign-in without failing the start", async () => {
    const error = new Error("send-code failed: HTTP 429");
    const { steps } = recordingSteps({ signIn: () => Promise.reject(error) });
    const onSignInError = vi.fn();
    const backend = createLocalBackend(steps, onSignInError);

    await expect(backend.start()).resolves.toBeNull();
    expect(onSignInError).toHaveBeenCalledWith(error);
  });

  it("stops nothing twice", async () => {
    const { steps, calls } = recordingSteps();
    const backend = createLocalBackend(steps, vi.fn());
    await backend.start();
    await backend.stop();
    calls.length = 0;

    await backend.stop();
    expect(calls).toEqual([]);
  });
});
