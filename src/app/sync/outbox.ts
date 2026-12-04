import type { ScanSource } from "../auth/types";

export interface OutboxScanItem {
  clientEventId: string;
  userId: string;
  scanSessionId: string;
  awb: string;
  source: ScanSource;
  clientCapturedAt: string;
  attempts: number;
  lastError: string | null;
}

const DB_NAME = "arabian-scanner-outbox-v1";
const STORE_NAME = "events";
const FALLBACK_KEY_PREFIX = "arabian-scanner-outbox-fallback-v1:";

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined" && typeof indexedDB.open === "function";
}

function openOutboxDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: "clientEventId",
        });
        store.createIndex("byUser", "userId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function readFallback(userId: string): OutboxScanItem[] {
  try {
    const raw = localStorage.getItem(`${FALLBACK_KEY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OutboxScanItem[]) : [];
  } catch {
    return [];
  }
}

function writeFallback(userId: string, items: OutboxScanItem[]): void {
  try {
    const key = `${FALLBACK_KEY_PREFIX}${userId}`;
    if (!items.length) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(items));
    }
  } catch {
    // Best-effort offline storage only.
  }
}

export async function enqueueOutboxEvent(item: OutboxScanItem): Promise<void> {
  if (!hasIndexedDb()) {
    const existing = readFallback(item.userId).filter(
      (x) => x.clientEventId !== item.clientEventId,
    );
    existing.push(item);
    writeFallback(item.userId, existing);
    return;
  }

  const db = await openOutboxDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function listPendingOutboxEvents(
  userId: string,
  scanSessionId?: string,
): Promise<OutboxScanItem[]> {
  if (!hasIndexedDb()) {
    return readFallback(userId)
      .filter((x) => !scanSessionId || x.scanSessionId === scanSessionId)
      .sort((a, b) => a.clientCapturedAt.localeCompare(b.clientCapturedAt));
  }

  const db = await openOutboxDb();
  try {
    const rows = await new Promise<OutboxScanItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const index = tx.objectStore(STORE_NAME).index("byUser");
      const req = index.getAll(userId);
      req.onsuccess = () => resolve((req.result as OutboxScanItem[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return rows
      .filter((x) => !scanSessionId || x.scanSessionId === scanSessionId)
      .sort((a, b) => a.clientCapturedAt.localeCompare(b.clientCapturedAt));
  } finally {
    db.close();
  }
}

export async function removeOutboxEvents(
  userId: string,
  clientEventIds: string[],
): Promise<void> {
  if (!clientEventIds.length) return;
  const idSet = new Set(clientEventIds);

  if (!hasIndexedDb()) {
    const remaining = readFallback(userId).filter(
      (x) => !idSet.has(x.clientEventId),
    );
    writeFallback(userId, remaining);
    return;
  }

  const db = await openOutboxDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const id of clientEventIds) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function markOutboxRetryError(
  userId: string,
  clientEventIds: string[],
  errorMessage: string,
): Promise<void> {
  if (!clientEventIds.length) return;
  const idSet = new Set(clientEventIds);

  if (!hasIndexedDb()) {
    const next = readFallback(userId).map((x) =>
      idSet.has(x.clientEventId)
        ? { ...x, attempts: x.attempts + 1, lastError: errorMessage }
        : x,
    );
    writeFallback(userId, next);
    return;
  }

  const db = await openOutboxDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const id of clientEventIds) {
        const req = store.get(id);
        req.onsuccess = () => {
          const item = req.result as OutboxScanItem | undefined;
          if (item && item.userId === userId) {
            store.put({
              ...item,
              attempts: item.attempts + 1,
              lastError: errorMessage,
            });
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
