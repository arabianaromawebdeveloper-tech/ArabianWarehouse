import type { DbClient } from "../db/types.js";

export function formatReportDate(date: Date, timeZone: string): string {
  // en-CA produces ISO YYYY-MM-DD cleanly in the target IANA timezone.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export async function getStationTimezone(
  db: DbClient,
  fallbackTimezone = "Asia/Kolkata",
): Promise<string> {
  try {
    const res = await db.query<{ value_json: unknown }>(
      "SELECT value_json FROM app_config WHERE key = 'station_timezone' LIMIT 1",
    );
    const raw = res.rows[0]?.value_json;
    if (typeof raw === "string" && raw.trim()) {
      Intl.DateTimeFormat("en-US", { timeZone: raw.trim() });
      return raw.trim();
    }
  } catch {
    // Fall back safely if app_config is invalid or unavailable.
  }
  return fallbackTimezone;
}
