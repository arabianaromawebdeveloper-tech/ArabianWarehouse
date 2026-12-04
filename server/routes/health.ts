import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config.js";
import type { DbAdapter } from "../db/types.js";
import type { ObjectStorage } from "../storage/objectStorage.js";

export function registerHealthRoutes(
  app: FastifyInstance,
  deps: { db: DbAdapter; storage: ObjectStorage; config: AppConfig },
): void {
  app.get("/api/health", async () => {
    return {
      status: "ok",
      version: deps.config.appVersion,
      timestamp: new Date().toISOString(),
    };
  });

  app.get("/api/ready", async (_request, reply) => {
    try {
      await deps.db.query("SELECT 1");
      const mig = await deps.db.query<{ count: string | number }>(
        "SELECT COUNT(*)::int AS count FROM schema_migrations",
      );
      const migrationCount = Number(mig.rows[0]?.count ?? 0);
      const storageHealth = await deps.storage.healthCheck();

      const ok = migrationCount >= 2 && storageHealth.ok;
      return reply.code(ok ? 200 : 503).send({
        status: ok ? "ready" : "degraded",
        database: "ok",
        migrationsApplied: migrationCount,
        storage: storageHealth.ok ? "ok" : "error",
      });
    } catch {
      return reply.code(503).send({
        status: "unavailable",
        database: "error",
      });
    }
  });
}
