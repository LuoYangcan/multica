import { spawn } from "child_process";

export interface CommandResult {
  code: number | null;
  output: string;
}

export interface RunOptions {
  cwd?: string;
  env: NodeJS.ProcessEnv;
  input?: string;
}

/** Runs a command to completion, collecting stdout and stderr together. */
export function runCommand(
  file: string,
  args: readonly string[],
  options: RunOptions,
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: options.cwd, env: options.env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
    child.stdin.end(options.input ?? "");
  });
}

export async function expectSuccess(
  step: string,
  result: Promise<CommandResult>,
): Promise<string> {
  const { code, output } = await result;
  if (code !== 0) {
    throw new Error(`${step} exited with code ${code}:\n${output.trim()}`);
  }
  return output;
}
