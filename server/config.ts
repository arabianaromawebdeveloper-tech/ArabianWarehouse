import path from "node:path";

export type StorageDriver = "local-private" | "s3";

export interface AppConfig {
  nodeEnv: string;
  host: string;
  port: number;
  appOrigin: string;
  trustProxy: boolean;
  databaseUrl: string;
  migrationDatabaseUrl: string;
  pgliteDataDir: string;
  stationTimezone: string;
  sessionCookieName: string;
  sessionTtlHours: number;
  resetTokenTtlMinutes: number;
  storageDriver: StorageDriver;
  storageLocalDir: string;
  allowLocalStorageInProduction: boolean;
  s3Bucket: string;
  s3Region: string;
  s3Endpoint: string;
  s3AccessKeyId: string;
  s3SecretAccessKey: string;
  maxUploadBytes: number;
  maxManifestRows: number;
  maxXlsxUncompressedBytes: number;
  lockoutThreshold: number;
  lockoutMinutes: number;
  rateLimitWindowMs: number;
  rateLimitMaxAttempts: number;
  pgPoolMax: number;
  pgIdleTimeoutMs: number;
  pgConnectionTimeoutMs: number;
  pgStatementTimeoutMs: number;
  pgMigrationStatementTimeoutMs: number;
  appVersion: string;
}

function parseIntEnv(
  raw: string | undefined,
  fallback: number,
  min = 1,
  max?: number,
): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min) {
    return fallback;
  }
  if (max !== undefined && parsed > max) {
    return max;
  }
  return parsed;
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  const isVercel = env.VERCEL === "1";
  const tz = env.STATION_TIMEZONE?.trim() || "Asia/Kolkata";
  const storageDriver: StorageDriver =
    env.STORAGE_DRIVER === "s3" ? "s3" : "local-private";
  const vercelHost =
    env.VERCEL_ENV === "production"
      ? env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || env.VERCEL_URL?.trim()
      : env.VERCEL_URL?.trim() || env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const defaultOrigin =
    isVercel && vercelHost ? `https://${vercelHost}` : "https://localhost:5173";
  const trustProxy =
    env.TRUST_PROXY === "false"
      ? false
      : env.TRUST_PROXY === "true" || isVercel;

  return {
    nodeEnv,
    host: env.HOST ?? "0.0.0.0",
    port: parseIntEnv(env.PORT, 4000),
    appOrigin: (env.APP_ORIGIN?.trim() || defaultOrigin).replace(/\/+$/, ""),
    trustProxy,
    databaseUrl: env.DATABASE_URL ?? "",
    migrationDatabaseUrl:
      env.MIGRATION_DATABASE_URL ?? env.DATABASE_URL ?? "",
    pgliteDataDir: path.resolve(
      env.PGLITE_DATA_DIR ?? path.join(process.cwd(), "data", "pglite-dev"),
    ),
    stationTimezone: isValidTimezone(tz) ? tz : "Asia/Kolkata",
    sessionCookieName: env.SESSION_COOKIE_NAME ?? "arabian_session",
    sessionTtlHours: parseIntEnv(env.SESSION_TTL_HOURS, 12),
    resetTokenTtlMinutes: parseIntEnv(env.RESET_TOKEN_TTL_MINUTES, 30),
    storageDriver,
    storageLocalDir: path.resolve(
      env.STORAGE_LOCAL_DIR ?? path.join(process.cwd(), "data", "private-manifests"),
    ),
    allowLocalStorageInProduction: env.ALLOW_LOCAL_STORAGE_IN_PRODUCTION === "true",
    s3Bucket: env.S3_BUCKET ?? "",
    s3Region: env.S3_REGION ?? "ap-south-1",
    s3Endpoint: (env.S3_ENDPOINT ?? "").replace(/\/+$/, ""),
    s3AccessKeyId: env.S3_ACCESS_KEY_ID ?? "",
    s3SecretAccessKey: env.S3_SECRET_ACCESS_KEY ?? "",
    maxUploadBytes: parseIntEnv(env.MAX_UPLOAD_BYTES, 10 * 1024 * 1024),
    maxManifestRows: parseIntEnv(env.MAX_MANIFEST_ROWS, 50_000),
    maxXlsxUncompressedBytes: parseIntEnv(
      env.MAX_XLSX_UNCOMPRESSED_BYTES,
      50 * 1024 * 1024,
    ),
    lockoutThreshold: parseIntEnv(env.LOCKOUT_THRESHOLD, 5),
    lockoutMinutes: parseIntEnv(env.LOCKOUT_MINUTES, 15),
    rateLimitWindowMs: parseIntEnv(env.RATE_LIMIT_WINDOW_MS, 5 * 60 * 1000),
    rateLimitMaxAttempts: parseIntEnv(env.RATE_LIMIT_MAX_ATTEMPTS, 20),
    pgPoolMax: parseIntEnv(env.PG_POOL_MAX, isVercel ? 5 : 10, 1, 50),
    pgIdleTimeoutMs: parseIntEnv(env.PG_IDLE_TIMEOUT_MS, 30_000, 1000, 300_000),
    pgConnectionTimeoutMs: parseIntEnv(
      env.PG_CONNECTION_TIMEOUT_MS,
      10_000,
      1000,
      60_000,
    ),
    pgStatementTimeoutMs: parseIntEnv(
      env.PG_STATEMENT_TIMEOUT_MS,
      30_000,
      1000,
      300_000,
    ),
    pgMigrationStatementTimeoutMs: parseIntEnv(
      env.PG_MIGRATION_STATEMENT_TIMEOUT_MS,
      120_000,
      5000,
      600_000,
    ),
    appVersion: "1.0.0",
  };
}

export function validateProductionConfig(config: AppConfig): void {
  if (config.nodeEnv !== "production") return;

  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL is required in production");
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(config.appOrigin);
  } catch {
    throw new Error("APP_ORIGIN must be a valid https:// URL in production");
  }

  if (parsedOrigin.protocol !== "https:") {
    throw new Error("APP_ORIGIN must use https:// in production");
  }
  const hostLower = parsedOrigin.hostname.toLowerCase();
  if (hostLower === "localhost" || hostLower === "127.0.0.1" || hostLower === "::1") {
    throw new Error(
      "APP_ORIGIN cannot point to localhost/loopback in production; set the real HTTPS origin",
    );
  }

  if (config.storageDriver !== "s3" && !config.allowLocalStorageInProduction) {
    throw new Error(
      "STORAGE_DRIVER=s3 is required in production (or set ALLOW_LOCAL_STORAGE_IN_PRODUCTION=true for persistent single-node disks)",
    );
  }

  if (config.storageDriver === "s3") {
    if (
      !config.s3Bucket ||
      !config.s3Region ||
      !config.s3Endpoint ||
      !config.s3AccessKeyId ||
      !config.s3SecretAccessKey
    ) {
      throw new Error(
        "S3_BUCKET, S3_REGION, S3_ENDPOINT, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY are required when STORAGE_DRIVER=s3",
      );
    }
    let parsedS3: URL;
    try {
      parsedS3 = new URL(config.s3Endpoint);
    } catch {
      throw new Error("S3_ENDPOINT must be a valid https:// URL in production");
    }
    if (parsedS3.protocol !== "https:") {
      throw new Error("S3_ENDPOINT must use https:// in production");
    }
  }
}
