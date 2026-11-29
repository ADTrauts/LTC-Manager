import { facilityLocalDateToServiceDate } from "@/lib/operational-time";

export {
  formatLocalTime,
  isStructurallyOvernight,
  parseLocalTime,
  resolveFacilityWindowInstants as resolveCycleWindowInstants,
  type ParsedLocalTime,
} from "@/lib/operational-time/local-window";

/**
 * Phase 9A write-time overlap: same-day non-overnight windows only.
 * Overnight cycles are excluded from this check (structural overnight is rare in Dietary defaults).
 */
export function windowsOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/**
 * True when the operational date's civil weekday is in applicableDays (0=Sun … 6=Sat).
 * Civil YYYY-MM-DD weekday is timezone-invariant for facility service-date keys.
 */
export function isApplicableWeekday(
  applicableDaysOfWeek: readonly number[],
  operationalDateKey: string,
  _facilityTimezone?: string | null,
): boolean {
  void _facilityTimezone;
  if (applicableDaysOfWeek.length === 0) return false;
  const serviceDate = facilityLocalDateToServiceDate(operationalDateKey);
  const weekday = serviceDate.getUTCDay();
  return applicableDaysOfWeek.includes(weekday);
}

/** Intersection of two weekday sets. */
export function weekdaySetsIntersect(
  a: readonly number[],
  b: readonly number[],
): boolean {
  const setB = new Set(b);
  return a.some((d) => setB.has(d));
}
