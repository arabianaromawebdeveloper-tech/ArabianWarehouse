
import fs from "node:fs";
import type { AppConfig } from "../config.js";
import { Pool, type PoolClient } from "pg";
import type { DbAdapter, DbClient, QueryResult, QueryRow } from "./types.js";

const PG_URI_SECRET_RE = /(postgres(?:ql)?:\/\/[^:\s/@]+:)([^@\s]+)(@)/gi;

export function sanitizePgErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "PostgreSQL connection error";

  return raw.replace(PG_URI_SECRET_RE, "$1[REDACTED]$3").slice(0, 240);
}

export interface PgPoolOptions {
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  statementTimeoutMs?: number;
  pool?: Pool;
}

function clampInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function wrapPoolClient(client: PoolClient): DbClient {
  return {
    async query<T extends QueryRow = QueryRow>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<QueryResult<T>> {
      const res = await client.query<T>(sql, params ? [...params] : undefined);

      return {
        rows: res.rows,
        rowCount: res.rowCount ?? res.rows.length,
      };
    },

    async exec(sql: string): Promise<void> {
      await client.query(sql);
    },
  };
}

export function createPgAdapter(
  connectionString: string,
  options: PgPoolOptions = {},
): DbAdapter {
  const max = clampInt(options.max, 10, 1, 50);

  const idleTimeoutMillis = clampInt(
    options.idleTimeoutMillis,
    30_000,
    1000,
    300_000,
  );

  const connectionTimeoutMillis = clampInt(
    options.connectionTimeoutMillis,
    10_000,
    1000,
    60_000,
  );

  const statementTimeoutMs = clampInt(
    options.statementTimeoutMs,
    30_000,
    1000,
    600_000,
  );

  // Preserve strict TLS verification derived from the connection string.
  // Use query_timeout at the driver layer and SET LOCAL statement_timeout
  // inside transactions for Neon PgBouncer compatibility.
  const pool =
    options.pool ??
    new Pool({
      connectionString,
      max,
      idleTimeoutMillis,
      connectionTimeoutMillis,
      query_timeout: statementTimeoutMs,
    });

  pool.on?.("error", (err) => {
    console.error(
      "[pg-pool] idle client error:",
      sanitizePgErrorMessage(err),
    );
  });

  let closed = false;

  return {
    async query<T extends QueryRow = QueryRow>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<QueryResult<T>> {
      const res = await pool.query<T>(sql, params ? [...params] : undefined);

      return {
        rows: res.rows,
        rowCount: res.rowCount ?? res.rows.length,
      };
    },

    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },

    async withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();

      try {
        await client.query("BEGIN");

        await client.query(
          `SET LOCAL statement_timeout = ${statementTimeoutMs}`,
        );

        const result = await fn(wrapPoolClient(client));

        await client.query("COMMIT");

        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Ignore secondary rollback errors when the connection is aborted.
        }

        throw error;
      } finally {
        client.release();
      }
    },

    async close(): Promise<void> {
      if (closed) return;

      closed = true;
      await pool.end();
    },
  };
}

export interface PGliteLike {
  query<T = QueryRow>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[]; affectedRows?: number }>;

  exec(sql: string): Promise<unknown>;

  transaction<T>(
    fn: (tx: {
      query<R = QueryRow>(
        sql: string,
        params?: unknown[],
      ): Promise<{ rows: R[]; affectedRows?: number }>;

      exec(sql: string): Promise<unknown>;
    }) => Promise<T>,
  ): Promise<T>;

  close(): Promise<void>;
}

export function createPGliteAdapter(pgLite: PGliteLike): DbAdapter {
  return {
    async query<T extends QueryRow = QueryRow>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<QueryResult<T>> {
      const res = await pgLite.query<T>(
        sql,
        params ? [...params] : undefined,
      );

      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
      };
    },

    async exec(sql: string): Promise<void> {
      await pgLite.exec(sql);
    },

    async withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      return pgLite.transaction(async (tx) =>
        fn({
          async query<R extends QueryRow = QueryRow>(
            sql: string,
            params?: readonly unknown[],
          ): Promise<QueryResult<R>> {
            const res = await tx.query<R>(
              sql,
              params ? [...params] : undefined,
            );

            return {
              rows: res.rows,
              rowCount: res.affectedRows ?? res.rows.length,
            };
          },

          async exec(sql: string): Promise<void> {
            await tx.exec(sql);
          },
        }),
      );
    },

    async close(): Promise<void> {
      await pgLite.close();
    },
  };
}

export async function openConfiguredDatabase(
  config: AppConfig,
  options: { migration?: boolean } = {},
): Promise<{ db: DbAdapter; mode: "postgres" | "pglite-dev" }> {
  const url = options.migration
    ? config.migrationDatabaseUrl
    : config.databaseUrl;

  if (url) {
    return {
      db: createPgAdapter(url, {
        max: options.migration
          ? Math.min(2, config.pgPoolMax)
          : config.pgPoolMax,

        idleTimeoutMillis: config.pgIdleTimeoutMs,
        connectionTimeoutMillis: config.pgConnectionTimeoutMs,

        statementTimeoutMs: options.migration
          ? config.pgMigrationStatementTimeoutMs
          : config.pgStatementTimeoutMs,
      }),

      mode: "postgres",
    };
  }

  if (config.nodeEnv === "production") {
    throw new Error(
      options.migration
        ? "MIGRATION_DATABASE_URL (or DATABASE_URL) is required in production."
        : "DATABASE_URL is required in production.",
    );
  }

  fs.mkdirSync(config.pgliteDataDir, {
    recursive: true,
    mode: 0o700,
  });

  const { PGlite } = await import("@electric-sql/pglite");
  const instance = new PGlite(config.pgliteDataDir);

  return {
    db: createPGliteAdapter(instance),
    mode: "pglite-dev",
  };
}
