// @vitest-environment node
import { describe, expect, it } from "vitest";
import { backendEnv } from "./backend-env";

describe("backendEnv", () => {
  const env = backendEnv({
    base: {
      HOME: "/Users/me",
      PATH: "/usr/bin:/bin",
      TMPDIR: "/var/folders/x/T/",
      USER: "me",
      DATABASE_URL: "postgres://elsewhere/multica",
      S3_BUCKET: "someone-elses-bucket",
    },
    socketDir: "/var/folders/x/T/multica local-pg",
    jwtSecret: "secret",
    verificationCode: "042913",
    uploadsDir: "/Users/me/Library/Application Support/Multica Local/uploads",
  });

  it("serves the API on loopback only", () => {
    expect(env.MULTICA_LISTEN_HOST).toBe("127.0.0.1");
    expect(env.PORT).toBe("18080");
    expect(env.LOCAL_UPLOAD_BASE_URL).toBe("http://127.0.0.1:18080");
  });

  it("connects to PostgreSQL over the encoded socket directory", () => {
    expect(env.DATABASE_URL).toBe(
      "postgres://multica@/multica?host=%2Fvar%2Ffolders%2Fx%2FT%2Fmultica%20local-pg&sslmode=disable",
    );
  });

  it("enables this launch's verification code", () => {
    expect(env.APP_ENV).toBe("local");
    expect(env.MULTICA_DEV_VERIFICATION_CODE).toBe("042913");
  });

  it("does not pass through server configuration from the user's environment", () => {
    expect(env.S3_BUCKET).toBeUndefined();
    expect(env.HOME).toBe("/Users/me");
    expect(env.PATH).toBe("/usr/bin:/bin");
  });
});
