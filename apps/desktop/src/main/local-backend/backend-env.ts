import { LOCAL_API_HOST, LOCAL_API_PORT, LOCAL_API_URL } from "./edition";
import { databaseUrl } from "./postgres";

/** Environment for the bundled PostgreSQL tools, migrate, and server. */
export function backendEnv(options: {
  base: NodeJS.ProcessEnv;
  socketDir: string;
  jwtSecret: string;
  verificationCode: string;
  uploadsDir: string;
}): NodeJS.ProcessEnv {
  const { base } = options;
  return {
    // Only what the binaries need from the user's environment, so variables a
    // shell exports for another Multica (DATABASE_URL, S3_BUCKET, ...) cannot
    // reach this one.
    HOME: base.HOME,
    PATH: base.PATH,
    TMPDIR: base.TMPDIR,
    USER: base.USER,
    APP_ENV: "local",
    DATABASE_URL: databaseUrl(options.socketDir),
    JWT_SECRET: options.jwtSecret,
    PORT: String(LOCAL_API_PORT),
    MULTICA_LISTEN_HOST: LOCAL_API_HOST,
    MULTICA_DEV_VERIFICATION_CODE: options.verificationCode,
    LOCAL_UPLOAD_DIR: options.uploadsDir,
    // Absolute attachment URLs: the renderer is not served from the API origin.
    LOCAL_UPLOAD_BASE_URL: LOCAL_API_URL,
    DO_NOT_TRACK: "1",
  };
}
