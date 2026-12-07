// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { requestLocalSessionToken } from "./auto-login";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("requestLocalSessionToken", () => {
  it("requests a code, then verifies this launch's code for the local account", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(200, { message: "Verification code sent" }))
      .mockResolvedValueOnce(jsonResponse(200, { token: "jwt-1", user: {} }));

    await expect(
      requestLocalSessionToken({
        apiUrl: "http://127.0.0.1:18080",
        email: "me@local.multica",
        code: "042913",
        fetch,
      }),
    ).resolves.toBe("jwt-1");

    expect(fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body))])).toEqual([
      ["http://127.0.0.1:18080/auth/send-code", { email: "me@local.multica" }],
      [
        "http://127.0.0.1:18080/auth/verify-code",
        { email: "me@local.multica", code: "042913" },
      ],
    ]);
  });

  it("fails without verifying when a code was requested less than a minute ago", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(429, { error: "please wait" }));

    await expect(
      requestLocalSessionToken({
        apiUrl: "http://127.0.0.1:18080",
        email: "me@local.multica",
        code: "042913",
        fetch,
      }),
    ).rejects.toThrow("HTTP 429");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("fails when the code is rejected", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(200, {}))
      .mockResolvedValueOnce(jsonResponse(400, { error: "invalid or expired code" }));

    await expect(
      requestLocalSessionToken({
        apiUrl: "http://127.0.0.1:18080",
        email: "me@local.multica",
        code: "042913",
        fetch,
      }),
    ).rejects.toThrow("verify-code failed: HTTP 400");
  });
});
