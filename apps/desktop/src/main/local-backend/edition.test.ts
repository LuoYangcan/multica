// @vitest-environment node
import { mkdtemp, writeFile } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => tmpdir() },
}));
vi.mock("./edition", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./edition")>()),
  LOCAL_EDITION: true,
}));

import { loadRuntimeConfig } from "../runtime-config-loader";

describe("local edition runtime config", () => {
  it("points at the bundled server and ignores desktop.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "multica-local-config-"));
    const configPath = join(dir, "desktop.json");
    await writeFile(
      configPath,
      JSON.stringify({ schemaVersion: 1, apiUrl: "https://api.multica.ai" }),
    );

    await expect(
      loadRuntimeConfig({ isDev: false, configPath, env: {} }),
    ).resolves.toEqual({
      ok: true,
      config: {
        schemaVersion: 1,
        apiUrl: "http://127.0.0.1:18080",
        wsUrl: "ws://127.0.0.1:18080/ws",
        appUrl: "http://127.0.0.1:18080",
      },
    });
  });
});
