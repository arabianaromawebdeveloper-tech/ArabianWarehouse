import Papa from "papaparse";
import { cleanCode, isValidAwb } from "./manifest";

export const LEGACY_STORAGE_KEY = "arabian-scanner-session-v1";
export const LEGACY_BACKUP_KEY = "arabian-scanner-legacy-backup-v1";

export interface LegacyBackupData {
  quarantinedAt: string;
  fileName: string;
  manifest: string[];
  scanned: string[];
}

export function quarantineLegacyLocalStorage(): LegacyBackupData | null {
  try {
    const existingBackup = localStorage.getItem(LEGACY_BACKUP_KEY);
    const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);

    if (legacyRaw) {
      try {
        const data = JSON.parse(legacyRaw) as Partial<{
          version: number;
          manifest: unknown[];
          scanned: unknown[];
          fileName: string;
        }>;
        if (
          data?.version === 1 &&
          Array.isArray(data.manifest) &&
          data.manifest.length > 0 &&
          !existingBackup
        ) {
          const cleanManifest = [
            ...new Set(data.manifest.map(cleanCode).filter((c) => isValidAwb(c))),
          ];
          const manifestSet = new Set(cleanManifest);
          const cleanScanned = Array.isArray(data.scanned)
            ? [
                ...new Set(data.scanned.map(cleanCode)),
              ].filter((c) => manifestSet.has(c))
            : [];

          if (cleanManifest.length > 0) {
            const payload: LegacyBackupData = {
              quarantinedAt: new Date().toISOString(),
              fileName:
                typeof data.fileName === "string"
                  ? data.fileName
                  : "legacy-session.csv",
              manifest: cleanManifest,
              scanned: cleanScanned,
            };
            localStorage.setItem(LEGACY_BACKUP_KEY, JSON.stringify(payload));
          }
        }
      } catch {
        // Ignore corrupt legacy JSON cleanly.
      }
      // Remove the shared unauthenticated key so no operator inherits another's active session.
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }

    const stored = localStorage.getItem(LEGACY_BACKUP_KEY);
    if (!stored) return null;
    return JSON.parse(stored) as LegacyBackupData;
  } catch {
    return null;
  }
}

export function buildLegacyBackupCsv(data: LegacyBackupData): string {
  const scannedSet = new Set(data.scanned);
  return Papa.unparse({
    fields: ["AWB", "Status", "LegacyFileName"],
    data: data.manifest.map((awb) => [
      awb,
      scannedSet.has(awb) ? "SCANNED" : "MISSING",
      data.fileName,
    ]),
  });
}

export function clearLegacyBackup(): void {
  try {
    localStorage.removeItem(LEGACY_BACKUP_KEY);
  } catch {
    // Ignore storage errors.
  }
}
