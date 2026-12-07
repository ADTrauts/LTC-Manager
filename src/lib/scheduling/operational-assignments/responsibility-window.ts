import {
  getFacilityLocalParts,
  getFacilityServiceDate,
  parseFacilityLocalScheduledStartOnDate,
  resolveFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { formatLocalTime, resolveFacilityWindowInstants } from "@/lib/operational-time/local-window";

export function parseAssignmentWindowInstant(
  serviceDateKey: string,
  timeLocal: string | null | undefined,
  facilityTimezone: string | null | undefined,
): Date | null {
  return parseFacilityLocalScheduledStartOnDate(timeLocal, serviceDateKey, resolveFacilityTimezone(facilityTimezone));
}

type StoredWindow = { startsAt: Date | null; endsAt: Date | null };

/** An omitted edit keeps the stored instant, including its DST offset. */
export function resolveAssignmentWindow(
  serviceDateKey: string,
  startLocal: string | undefined | null,
  endLocal: string | undefined | null,
  timezone: string,
  stored: StoredWindow = { startsAt: null, endsAt: null },
): StoredWindow {
  if (startLocal === undefined && endLocal === undefined) return stored;

  const storedClock = (instant: Date | null) => {
    if (!instant) return null;
    const { hour, minute } = getFacilityLocalParts(instant, timezone);
    return formatLocalTime({ hours: hour, minutes: minute });
  };
  const startClock = startLocal === undefined ? storedClock(stored.startsAt) : startLocal;
  const endClock = endLocal === undefined ? storedClock(stored.endsAt) : endLocal;
  let startsAt: Date | null;
  let endsAt: Date | null;
  if (startClock && endClock) {
    const window = resolveFacilityWindowInstants({
      operationalDateKey: serviceDateKey, startLocal: startClock, endLocal: endClock, facilityTimezone: timezone,
    });
    if (!window) throw new Error("Assignment time must be a valid local clock time.");
    assertValidResponsibilityWindow(window.startsAt, window.endsAt);
    startsAt = startLocal === undefined ? stored.startsAt : window.startsAt;
    endsAt = endLocal === undefined ? stored.endsAt : window.endsAt;
    if (endLocal === undefined && endsAt &&
        getFacilityServiceDate(timezone, endsAt).getTime() !== getFacilityServiceDate(timezone, window.endsAt).getTime()) {
      throw new Error("Enter both Assignment times to move the end to another civil date.");
    }
  } else {
    startsAt = startLocal === undefined ? stored.startsAt : parseAssignmentWindowInstant(serviceDateKey, startLocal, timezone);
    endsAt = endLocal === undefined ? stored.endsAt : parseAssignmentWindowInstant(serviceDateKey, endLocal, timezone);
    if ((startLocal && !startsAt) || (endLocal && !endsAt)) {
      throw new Error("Assignment time must be a valid local clock time.");
    }
  }
  assertValidResponsibilityWindow(startsAt, endsAt);
  return { startsAt, endsAt };
}

/** A requirement without its own hours inherits its selected Cycle's window. */
export function resolveCoverageAssignmentWindow(
  serviceDateKey: string,
  item: {
    startsAtLocal: string | null; endsAtLocal: string | null;
    cycleStableKey?: string | null; cycleStartsAt?: string | null; cycleEndsAt?: string | null;
    governingTimezone?: string;
  },
  timezone: string,
): StoredWindow {
  const configured = resolveAssignmentWindow(serviceDateKey, item.startsAtLocal, item.endsAtLocal, item.governingTimezone ?? timezone);
  if (item.cycleStableKey == null && item.cycleStartsAt == null && item.cycleEndsAt == null) return configured;
  if (item.cycleStartsAt == null || item.cycleEndsAt == null) {
    throw new Error("The selected Cycle is missing Assignment window times.");
  }
  const cycle = { startsAt: new Date(item.cycleStartsAt), endsAt: new Date(item.cycleEndsAt) };
  if (!(cycle.startsAt.getTime() < cycle.endsAt.getTime())) {
    throw new Error("The selected Cycle must have a valid start time before its end time.");
  }
  if (!configured.startsAt && !configured.endsAt) return cycle;
  if (!responsibilityWindowsOverlap(configured.startsAt, configured.endsAt, cycle.startsAt, cycle.endsAt)) {
    throw new Error("Configured Assignment hours do not overlap the selected Cycle.");
  }
  return configured;
}

export function assertValidResponsibilityWindow(startsAt: Date | null, endsAt: Date | null): void {
  if (startsAt && endsAt && startsAt.getTime() >= endsAt.getTime()) {
    throw new Error("Assignment start time must be before end time.");
  }
}

/** True when two active windows overlap (null bounds treated as full-day). */
export function responsibilityWindowsOverlap(
  aStart: Date | null,
  aEnd: Date | null,
  bStart: Date | null,
  bEnd: Date | null,
): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd) return true;
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** A bounded window may end on the civil day following its owning service date. */
export function adjacentAssignmentDates(serviceDate: Date): [Date, Date, Date] {
  const previous = new Date(serviceDate);
  const next = new Date(serviceDate);
  previous.setUTCDate(previous.getUTCDate() - 1);
  next.setUTCDate(next.getUTCDate() + 1);
  return [previous, serviceDate, next];
}

type DatedWindow = StoredWindow & { serviceDate: Date };

/** A missing bound retains the existing conservative full-day overlap rule, scoped to its own civil day. */
export function datedResponsibilityWindowsOverlap(a: DatedWindow, b: DatedWindow, timezone: string): boolean {
  if (a.serviceDate.getTime() === b.serviceDate.getTime()) {
    return responsibilityWindowsOverlap(a.startsAt, a.endsAt, b.startsAt, b.endsAt);
  }
  const bounds = (row: DatedWindow) => {
    if (row.startsAt && row.endsAt) return { startsAt: row.startsAt, endsAt: row.endsAt };
    return resolveFacilityWindowInstants({
      operationalDateKey: toServiceDateKey(row.serviceDate), startLocal: "00:00", endLocal: "00:00",
      overnight: true, facilityTimezone: timezone,
    })!;
  };
  const left = bounds(a);
  const right = bounds(b);
  return responsibilityWindowsOverlap(left.startsAt, left.endsAt, right.startsAt, right.endsAt);
}
