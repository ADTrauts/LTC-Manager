/** Only discard another Supervisor lens or membership in the same owner and day. */
export function isStaleSupervisorSelection(candidate: string, current: string | null): boolean {
  if (!current || candidate === current || candidate === `${current}:detail`) return false;
  // dashboardClockStorageKey uses the manager key as the Supervisor prefix.
  // A trailing colon keeps similar owner IDs distinct. Manager keys have no suffix.
  const boundary = ":SUPERVISOR:";
  const index = current.indexOf(boundary);
  if (index < 0 || !current.startsWith("vssyl-dashboard-clock:")) return false;
  const prefix = current.slice(0, index + boundary.length);
  return candidate.startsWith(`${prefix}department:`) || candidate.startsWith(`${prefix}team:`);
}

export function invalidateStaleDashboardClockState(storageKey: string | null): void {
  if (!storageKey) return;
  try {
    // Accessing sessionStorage can itself throw in a restricted browser.
    const storage = typeof window !== "undefined" ? window.sessionStorage : undefined;
    if (!storage) return;
    const stale: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && isStaleSupervisorSelection(key, storageKey)) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
  } catch {
    // In-memory navigation still works when storage is blocked.
  }
}
