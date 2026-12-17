/**
 * One evidence snapshot per Reports request.
 * The summary and the audit table must not each take a fresh clock or a
 * second read. A later export is its own request and reads again.
 */

import { AsyncLocalStorage } from "node:async_hooks";

type EvidenceSnapshot = {
  status: "empty" | "ready" | "unavailable";
  rows: unknown[];
};

const snapshots = new AsyncLocalStorage<EvidenceSnapshot>();

export function runWithSharedEvidenceSnapshot<T>(work: () => Promise<T>): Promise<T> {
  return snapshots.run({ status: "empty", rows: [] }, work);
}

/**
 * The first successful read in the active request is the snapshot.
 * A failure becomes unavailable for every later read in that request.
 * Outside a request there is no snapshot, and a failure still throws.
 */
export async function readOperationalEvidence<T>(load: () => Promise<T[]>): Promise<{
  rows: T[];
  unavailable: boolean;
}> {
  const snapshot = snapshots.getStore();
  if (snapshot?.status === "unavailable") return { rows: [], unavailable: true };
  if (snapshot?.status === "ready") return { rows: snapshot.rows as T[], unavailable: false };
  try {
    const rows = await load();
    if (snapshot) {
      snapshot.status = "ready";
      snapshot.rows = rows;
    }
    return { rows, unavailable: false };
  } catch (error) {
    if (!snapshot) throw error;
    snapshot.status = "unavailable";
    snapshot.rows = [];
    return { rows: [], unavailable: true };
  }
}
