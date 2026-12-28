import { formatClock12 } from "@/lib/operational-cycles/day-expectation";
import { localHhMmFromInstant, type KeyTimeStatusKey } from "@/lib/operational-cycles/key-time-day-expectation";
import { getFacilityServiceDate, isValidIanaTimezone, toServiceDateKey } from "@/lib/operational-time";

export type RoomStatusReason = {
  asOf: string;
  observedMs: number;
  reasons: string[];
};

/** Keep the same Facility day and evaluation instant used by the owner. */
export function roomObservation(now: Date, day: string, timezone: string) {
  if (!Number.isFinite(now.getTime()) || !timezone || !isValidIanaTimezone(timezone) ||
      day !== toServiceDateKey(getFacilityServiceDate(timezone, now))) return;
  const clock = localHhMmFromInstant(now, timezone);
  return { observedMs: now.getTime(), asOf: `${day} · ${formatClock12(clock)} Facility time` };
}

const validClock = (value: string | null): value is string =>
  value !== null && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Describe the owner's decision. No reclassification from the wall clock, badge or label. */
export function keyPointReason(
  status: KeyTimeStatusKey,
  timing: {
    configured: string | null;
    adjusted: string | null;
    adjustedAt?: Date | null;
    expectedToday: string | null;
    actual: string | null;
    recordedAt: Date | null;
  },
  observedMs: number,
): string | undefined {
  const { configured, adjusted, adjustedAt, expectedToday, actual, recordedAt } = timing;
  // The revision has its own save time, independent of the confirmation.
  if (adjusted === null ? adjustedAt != null :
      !adjustedAt || !Number.isFinite(adjustedAt.getTime()) || adjustedAt.getTime() > observedMs) return;
  if (!validClock(configured) || (adjusted !== null && !validClock(adjusted)) ||
      expectedToday !== (adjusted ?? configured)) return;
  const due = formatClock12(expectedToday);
  const target = adjusted ? `the revised time of ${due}` : `the planned time of ${due}`;
  if (status === "completed_late" || status === "completed_on_time") {
    if (!validClock(actual) || !recordedAt || !Number.isFinite(recordedAt.getTime()) ||
        recordedAt.getTime() > observedMs) return;
    return status === "completed_late"
      ? `The actual time of ${formatClock12(actual)} was after ${target}. This Key Point is complete and still needs review.`
      : `The actual time of ${formatClock12(actual)} met ${target}. Vssyl checks when the work happened, even if someone entered it later.`;
  }
  if (actual !== null || recordedAt !== null) return;
  switch (status) {
    case "overdue":
      return `There was no recorded confirmation when ${target} passed. The work may have started.`;
    case "due":
      return `The room has reached ${target}. Confirmation is due this minute.`;
    case "adjusted":
      if (adjusted) return `The time changed from ${formatClock12(configured)} to ${due}. The revised time is still ahead. Confirmation is due then.`;
      return;
    case "upcoming":
      if (!adjusted) return `This room is scheduled for ${due}. The confirmation is due then.`;
  }
}
