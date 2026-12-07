/**
 * Signs the local account in the way the login page does, with the
 * verification code this launch gave the server as MULTICA_DEV_VERIFICATION_CODE.
 * The server still requires a code request first, at most one per email per
 * minute, so a relaunch within a minute fails here and the renderer keeps
 * whatever session it already stored.
 */
export async function requestLocalSessionToken(options: {
  apiUrl: string;
  email: string;
  code: string;
  fetch?: typeof fetch;
}): Promise<string> {
  const doFetch = options.fetch ?? fetch;
  const post = (path: string, body: unknown) =>
    doFetch(`${options.apiUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const sent = await post("/auth/send-code", { email: options.email });
  if (!sent.ok) throw new Error(`send-code failed: HTTP ${sent.status}`);

  const verified = await post("/auth/verify-code", {
    email: options.email,
    code: options.code,
  });
  if (!verified.ok) throw new Error(`verify-code failed: HTTP ${verified.status}`);
  const { token } = (await verified.json()) as { token?: unknown };
  if (typeof token !== "string" || !token) {
    throw new Error("verify-code response has no token");
  }
  return token;
}
