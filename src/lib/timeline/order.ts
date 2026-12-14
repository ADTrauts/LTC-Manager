/**
 * Work Order queue rank. Lower is more urgent.
 * LOW and MEDIUM present as Routine, matching presentWorkOrderPriority.
 * Owners that do not define a priority share this routine rank.
 */
export const TIMELINE_ROUTINE_PRIORITY_RANK = 3;

export function workOrderPriorityRank(priority: string | null | undefined): number {
  switch (priority) {
    case "EMERGENCY":
      return 0;
    case "URGENT":
      return 1;
    case "HIGH":
      return 2;
    default:
      return TIMELINE_ROUTINE_PRIORITY_RANK;
  }
}

/**
 * Earliest effective instant, then stable identity.
 * A missing instant sorts after dated peers. No deadline is invented.
 */
export function compareByEffectiveInstantThenIdentity(
  a: { effectiveInstant: Date | null; stableId: string },
  b: { effectiveInstant: Date | null; stableId: string },
): number {
  const aTime = a.effectiveInstant?.getTime();
  const bTime = b.effectiveInstant?.getTime();
  const aMissing = aTime == null || Number.isNaN(aTime);
  const bMissing = bTime == null || Number.isNaN(bTime);
  if (aMissing !== bMissing) return aMissing ? 1 : -1;
  if (!aMissing && !bMissing && aTime !== bTime) return aTime - bTime;
  return a.stableId.localeCompare(b.stableId);
}

/**
 * Explicit domain priority, then earliest effective instant, then stable identity.
 * A missing rank shares the routine rank so the order stays total.
 */
export function compareTimelineActionOrder(
  a: {
    domainPriorityRank?: number | null;
    effectiveInstant: Date | null;
    stableId: string;
  },
  b: {
    domainPriorityRank?: number | null;
    effectiveInstant: Date | null;
    stableId: string;
  },
): number {
  const rank =
    (a.domainPriorityRank ?? TIMELINE_ROUTINE_PRIORITY_RANK) -
    (b.domainPriorityRank ?? TIMELINE_ROUTINE_PRIORITY_RANK);
  if (rank !== 0) return rank;
  return compareByEffectiveInstantThenIdentity(a, b);
}
