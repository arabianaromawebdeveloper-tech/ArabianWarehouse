import crypto from "node:crypto";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { hashPassword, validatePasswordStrength } from "../auth/password.js";
import { loadConfig } from "../config.js";
import { openConfiguredDatabase } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { recordAccountAudit } from "../services/securityLog.js";
import { loadCliEnvironment } from "./loadEnv.js";

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

export async function runSeedDeveloperCli(options: {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  promptFn?: (question: string) => Promise<string>;
} = {}): Promise<{ userId: string }> {
  loadCliEnvironment(options);
  const env = options.env ?? process.env;
  const prompt = options.promptFn ?? promptHidden;
  const config = loadConfig(env);
  const { db, mode } = await openConfiguredDatabase(config, { migration: true });
  try {
    if (mode === "pglite-dev") {
      console.warn(
        `[DEV ONLY] DATABASE_URL not set; seeding local PGlite store at ${config.pgliteDataDir}`,
      );
    }
    await runMigrations(db);

    const existingDev = await db.query<{ count: string | number }>(
      "SELECT COUNT(*)::int AS count FROM users WHERE role = 'DEVELOPER' AND is_active = TRUE",
    );
    const devCount = Number(existingDev.rows[0]?.count ?? 0);
    if (devCount > 0 && env.FORCE_NEW_DEVELOPER !== "true") {
      throw new Error(
        "An active DEVELOPER account already exists. Manage developers from the authenticated Developer dashboard or set FORCE_NEW_DEVELOPER=true.",
      );
    }

    const userId =
      env.BOOTSTRAP_DEVELOPER_USER_ID?.trim() ||
      (await prompt("Developer User ID (3-32 chars): "));
    if (!/^[A-Za-z0-9._-]{3,32}$/.test(userId)) {
      throw new Error("Invalid User ID format.");
    }

    const displayName =
      env.BOOTSTRAP_DEVELOPER_NAME?.trim() ||
      (await prompt("Display Name: ")) ||
      userId;

    const password =
      env.BOOTSTRAP_DEVELOPER_PASSWORD ||
      (await prompt("Initial Password (min 8 chars, letters + numbers): "));

    const pwError = validatePasswordStrength(password);
    if (pwError) {
      throw new Error(pwError);
    }

    const hash = await hashPassword(password);
    const id = crypto.randomUUID();

    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO users
          (id, user_id, display_name, password_hash, role, is_active, must_change_password)
         VALUES ($1, $2, $3, $4, 'DEVELOPER', TRUE, FALSE)`,
        [id, userId, displayName, hash],
      );

      await recordAccountAudit(tx, {
        actorUserId: id,
        targetUserId: id,
        action: "DEVELOPER_BOOTSTRAPPED",
        newValue: { userId, displayName, role: "DEVELOPER" },
      });
    });

    console.log(`Developer bootstrap complete for User ID: ${userId}`);
    return { userId };
  } finally {
    await db.close();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  void runSeedDeveloperCli().catch((error) => {
    console.error(
      "Bootstrap failed:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
}
