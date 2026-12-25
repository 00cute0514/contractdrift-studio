import type { JsonValue, VaultSnapshot } from "../engine/types";
import { findUnmaskedPii } from "../engine/piiScrubber";
import {
  deleteAmplifyCloudSnapshot,
  listAmplifyCloudSnapshots,
  syncSnapshotToAmplifyCloud,
} from "./amplifyBridge";

const DB_NAME = "contractdrift_studio_vault_v1";
const STORE_NAME = "snapshots";
const FALLBACK_KEY = "contractdrift_studio_snapshots_v1";

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLocalStorageFallback(): VaultSnapshot[] {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    return raw ? (JSON.parse(raw) as VaultSnapshot[]) : [];
  } catch {
    return [];
  }
}

function writeLocalStorageFallback(items: VaultSnapshot[]): void {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota errors in private browsing
  }
}

/**
 * Unconditional Zero-Knowledge Guard: inspects BOTH baseline and observed JSON payloads
 * regardless of UI toggle or `piiVerified` flags. Fail-closed on malformed JSON.
 */
export function verifyPayloadZeroKnowledgeSafe(
  baselineJson: string,
  observedJson: string
): { safe: true } | { safe: false; reason: string; categories: string[] } {
  let parsedBase: JsonValue;
  let parsedObs: JsonValue;
  try {
    parsedBase = JSON.parse(baselineJson) as JsonValue;
    parsedObs = JSON.parse(observedJson) as JsonValue;
  } catch {
    return {
      safe: false,
      reason: "Export Locked: Unable to verify JSON payloads for unmasked PII.",
      categories: ["INVALID_JSON"],
    };
  }

  const hits = [
    ...findUnmaskedPii(parsedBase),
    ...findUnmaskedPii(parsedObs),
  ];

  if (hits.length > 0) {
    const categories = Array.from(new Set(hits.map((h) => h.category)));
    return {
      safe: false,
      reason: `Blocked: ${hits.length} unmasked PII field(s) detected (${categories.join(", ")}). Re-enable Auto-Redaction before saving or exporting.`,
      categories,
    };
  }

  return { safe: true };
}

async function listLocalSnapshots(): Promise<VaultSnapshot[]> {
  const db = await openDb();
  if (!db) {
    return readLocalStorageFallback().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const rows = (req.result as VaultSnapshot[]) ?? [];
      rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      resolve(rows);
    };
    req.onerror = () => resolve(readLocalStorageFallback());
  });
}

export async function listVaultSnapshots(): Promise<VaultSnapshot[]> {
  const [localRows, cloudRows] = await Promise.all([
    listLocalSnapshots(),
    listAmplifyCloudSnapshots(),
  ]);

  if (cloudRows.length === 0) {
    return localRows;
  }

  const seenRemoteIds = new Set<string>();
  const merged: VaultSnapshot[] = [];

  for (const row of localRows) {
    if (row.remoteId) seenRemoteIds.add(row.remoteId);
    merged.push(row);
  }
  for (const cloudRow of cloudRows) {
    if (cloudRow.remoteId && seenRemoteIds.has(cloudRow.remoteId)) continue;
    merged.push(cloudRow);
  }

  merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return merged;
}

export async function saveVaultSnapshot(
  snapshot: VaultSnapshot
): Promise<{
  saved: VaultSnapshot;
  cloudSynced: boolean;
  cloudNote?: string;
  blockedReason?: string;
}> {
  // Unconditional zero-knowledge defense-in-depth check (NEVER gated on snapshot.piiVerified)
  const guard = verifyPayloadZeroKnowledgeSafe(
    snapshot.maskedBaselineJson,
    snapshot.maskedObservedJson
  );
  if (!guard.safe) {
    return {
      saved: snapshot,
      cloudSynced: false,
      blockedReason: guard.reason,
    };
  }

  const verifiedSnap: VaultSnapshot = {
    ...snapshot,
    piiVerified: true,
  };

  const cloud = await syncSnapshotToAmplifyCloud(verifiedSnap);
  const finalSnap: VaultSnapshot = {
    ...verifiedSnap,
    remoteId: cloud.remoteId ?? verifiedSnap.remoteId,
    storageTier: cloud.synced ? "amplify-cloud" : "local-indexeddb",
  };

  const db = await openDb();
  if (!db) {
    const existing = readLocalStorageFallback().filter((s) => s.id !== finalSnap.id);
    writeLocalStorageFallback([finalSnap, ...existing]);
    return { saved: finalSnap, cloudSynced: cloud.synced, cloudNote: cloud.reason };
  }

  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(finalSnap);
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      const existing = readLocalStorageFallback().filter((s) => s.id !== finalSnap.id);
      writeLocalStorageFallback([finalSnap, ...existing]);
      resolve();
    };
  });

  return { saved: finalSnap, cloudSynced: cloud.synced, cloudNote: cloud.reason };
}

export interface DeleteVaultSnapshotResult {
  deleted: boolean;
  cloudDeleted: boolean;
  error?: string;
}

export async function deleteVaultSnapshot(
  id: string,
  remoteId?: string
): Promise<DeleteVaultSnapshotResult> {
  if (remoteId) {
    const cloudRes = await deleteAmplifyCloudSnapshot(remoteId);
    if (!cloudRes.deleted) {
      return {
        deleted: false,
        cloudDeleted: false,
        error:
          cloudRes.reason ??
          "Remote Amplify Cloud delete failed. Local snapshot preserved for retry.",
      };
    }
  }
  const db = await openDb();
  if (!db) {
    writeLocalStorageFallback(readLocalStorageFallback().filter((s) => s.id !== id));
    return { deleted: true, cloudDeleted: Boolean(remoteId) };
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return { deleted: true, cloudDeleted: Boolean(remoteId) };
}

export function encodeShareableHash(baseline: string, observed: string, title: string): string {
  const guard = verifyPayloadZeroKnowledgeSafe(baseline, observed);
  if (!guard.safe) {
    throw new Error(guard.reason);
  }
  const payload = JSON.stringify({ t: title, b: baseline, o: observed });
  const bytes = new TextEncoder().encode(payload);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `#snapshot=${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

export function decodeShareableHash(
  hash: string
): { title: string; baseline: string; observed: string } | null {
  if (!hash.startsWith("#snapshot=")) return null;
  try {
    const b64 = hash.slice("#snapshot=".length).replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = JSON.parse(new TextDecoder().decode(bytes)) as {
      t?: string;
      b?: string;
      o?: string;
    };
    if (typeof decoded.b === "string" && typeof decoded.o === "string") {
      return {
        title: typeof decoded.t === "string" ? decoded.t : "Shared Contract Snapshot",
        baseline: decoded.b,
        observed: decoded.o,
      };
    }
    return null;
  } catch {
    return null;
  }
}
