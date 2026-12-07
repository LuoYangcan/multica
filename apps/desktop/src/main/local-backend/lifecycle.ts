export interface LocalBackendSteps {
  stopOrphanServer(): Promise<void>;
  startPostgres(): Promise<void>;
  migrate(): Promise<void>;
  /** Resolves once the server answers /readyz. */
  startServer(): Promise<void>;
  signIn(): Promise<string>;
  stopServer(): Promise<void>;
  stopPostgres(): Promise<void>;
}

export interface LocalBackend {
  /** Resolves with a session token, or null when sign-in failed. */
  start(): Promise<string | null>;
  /** Stops whatever start() brought up: the server, then PostgreSQL. */
  stop(): Promise<void>;
}

export function createLocalBackend(
  steps: LocalBackendSteps,
  onSignInError: (error: unknown) => void,
): LocalBackend {
  let postgresRunning = false;
  let serverRunning = false;

  return {
    async start() {
      // The orphan holds a connection to the PostgreSQL that is restarted next.
      await steps.stopOrphanServer();
      postgresRunning = true;
      await steps.startPostgres();
      await steps.migrate();
      serverRunning = true;
      await steps.startServer();
      try {
        return await steps.signIn();
      } catch (error) {
        onSignInError(error);
        return null;
      }
    },

    async stop() {
      try {
        if (serverRunning) {
          serverRunning = false;
          await steps.stopServer();
        }
      } finally {
        if (postgresRunning) {
          postgresRunning = false;
          await steps.stopPostgres();
        }
      }
    },
  };
}
