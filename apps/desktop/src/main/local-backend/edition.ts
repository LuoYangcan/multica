import type { RuntimeConfig } from "../../shared/runtime-config";

const env = import.meta.env as ImportMetaEnv & {
  readonly MAIN_VITE_LOCAL_EDITION?: string;
};

/**
 * Build-time switch for the single-machine edition, which runs its own server
 * and PostgreSQL instead of connecting to a remote Multica. Set by
 * scripts/package-local.mjs; every other build leaves it off.
 */
export const LOCAL_EDITION = env.MAIN_VITE_LOCAL_EDITION === "true";

export const LOCAL_APP_NAME = "Multica Local";

export const LOCAL_API_HOST = "127.0.0.1";
// Fixed so the daemon profile derived from the API URL stays the same across launches.
export const LOCAL_API_PORT = 18080;
export const LOCAL_API_URL = `http://${LOCAL_API_HOST}:${LOCAL_API_PORT}`;

/** The one account this edition signs in as; nobody types it. */
export const LOCAL_ACCOUNT_EMAIL = "me@local.multica";

export const LOCAL_RUNTIME_CONFIG: RuntimeConfig = Object.freeze({
  schemaVersion: 1,
  apiUrl: LOCAL_API_URL,
  wsUrl: `ws://${LOCAL_API_HOST}:${LOCAL_API_PORT}/ws`,
  // No web frontend ships with this edition.
  appUrl: LOCAL_API_URL,
});
