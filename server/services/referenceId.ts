import type { DbClient } from "../db/types.js";

const PORTAL_PREFIX_RULES: ReadonlyArray<{
  match: RegExp;
  prefix: string;
}> = [
  { match: /\bAMAZON\b|AMAZON/i, prefix: "AMZ" },
  { match: /\bMYNTRA\b|MYNTRA/i, prefix: "MYN" },
  { match: /\bFLIPKART\b|FLIPKART/i, prefix: "FLP" },
  { match: /\bMEESHO\b|MEESHO/i, prefix: "MSO" },
  { match: /\bAJIO\b|AJIO/i, prefix: "AJO" },
  { match: /\bNYKAA\b|NYKAA/i, prefix: "NYK" },
  { match: /\bSHOPIFY\b|SHOPIFY/i, prefix: "SHP" },
  { match: /BLUE\s*DART|BLUEDART/i, prefix: "BLD" },
  { match: /\bDELHIVERY\b|DELHIVERY/i, prefix: "DLV" },
];

/**
 * Resolve a stable uppercase alphanumeric prefix for a portal slot.
 * Known merchants map to canonical 3-letter codes (AMZ, MYN, FLP, ...);
 * default slots (PORTAL_2..PORTAL_5) and custom portals deterministically
 * resolve to distinct 3-character prefixes so sequences never collide.
 */
export function resolvePortalReferencePrefix(
  portalCode: string,
  portalName: string,
  portalSlot?: number,
): string {
  const combined = `${portalCode} ${portalName}`.toUpperCase();
  for (const rule of PORTAL_PREFIX_RULES) {
    if (rule.match.test(combined)) {
      return rule.prefix;
    }
  }

  const normalizedCode = portalCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const genericPortalMatch = /^PORTAL([1-5])$/.exec(normalizedCode);
  if (genericPortalMatch?.[1]) {
    return `PT${genericPortalMatch[1]}`;
  }

  const normalizedName = portalName.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const candidate =
    normalizedCode && !normalizedCode.startsWith("PORTAL")
      ? normalizedCode
      : normalizedName;

  if (candidate.length >= 3) {
    return candidate.slice(0, 3);
  }
  if (candidate.length > 0) {
    return candidate.padEnd(3, portalSlot ? String(portalSlot) : "X");
  }
  return portalSlot ? `PT${portalSlot}` : "PTX";
}

/**
 * Format deterministic daily reference ID: `<PREFIX><YYYYMMDD>UNIQUE<SEQ>`
 * e.g. `AMZ20261205UNIQUE001`.
 */
export function formatReferenceId(
  prefix: string,
  reportDate: string,
  sequenceNumber: number,
): string {
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!cleanPrefix) {
    throw new Error("Portal reference prefix must not be empty.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
    throw new Error(`Invalid reportDate for reference ID: ${reportDate}`);
  }
  if (!Number.isInteger(sequenceNumber) || sequenceNumber < 1) {
    throw new Error(`Invalid daily sequence number: ${sequenceNumber}`);
  }
  const compactDate = reportDate.replaceAll("-", "");
  const seqPadded = String(sequenceNumber).padStart(3, "0");
  return `${cleanPrefix}${compactDate}UNIQUE${seqPadded}`;
}

/**
 * Atomically allocate the next daily sequence per (prefix, report_date)
 * using PostgreSQL row-level conflict locking inside the caller's transaction.
 */
export async function allocateDailyReferenceId(
  tx: DbClient,
  params: {
    portalSlot: number;
    portalCode: string;
    portalName: string;
    reportDate: string;
  },
): Promise<{
  referenceId: string;
  prefix: string;
  sequenceNumber: number;
}> {
  const prefix = resolvePortalReferencePrefix(
    params.portalCode,
    params.portalName,
    params.portalSlot,
  );

  const counterRes = await tx.query<{ last_seq: number }>(
    `INSERT INTO daily_reference_counters (prefix, report_date, last_seq)
     VALUES ($1, $2::date, 1)
     ON CONFLICT (prefix, report_date)
     DO UPDATE SET
       last_seq = daily_reference_counters.last_seq + 1,
       updated_at = NOW()
     RETURNING last_seq`,
    [prefix, params.reportDate],
  );

  const sequenceNumber = Number(counterRes.rows[0]?.last_seq ?? 0);
  const referenceId = formatReferenceId(prefix, params.reportDate, sequenceNumber);

  return { referenceId, prefix, sequenceNumber };
}
