import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

/**
 * Loads local `.env` into `targetEnv` only if the file exists, without overwriting
 * variables already injected by the host platform or caller environment, and without
 * emitting variable names or values to stdout/stderr.
 */
export function loadCliEnvironment(options: {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
} = {}): { loaded: boolean; envPath: string } {
  const cwd = options.cwd ?? process.cwd();
  const targetEnv = options.env ?? process.env;
  const envPath = path.resolve(cwd, ".env");

  if (!fs.existsSync(envPath)) {
    return { loaded: false, envPath };
  }

  dotenv.config({
    path: envPath,
    processEnv: targetEnv,
    override: false,
    quiet: true,
  });

  return { loaded: true, envPath };
}
