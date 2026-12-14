import { parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";
import {
  describeKeyTimeStatus,
  expectedKeyTimeToday,
  formatClock12,
  type KeyPointTracking,
  type KeyTimeDayTiming,
  type KeyTimeStatus,
} from "@/lib/operational-cycles/key-time-day-expectation";

import { establishedKeyPointOccurrenceKey, forecastKeyPointIdentity } from "./identity";
import type { TimelineEntry, TimelineMode } from "./types";

const EFFECTIVE_CYCLE_STATUS = new Set(["PUBLISHED", "RETIRED"]);

/** The service date chooses the mode. A future day is not historical. */
export function timelineModeForServiceDate(
  serviceDate: string,
  todayKey: string,
): Extract<TimelineMode, "forecast" | "operational" | "historical"> {
  if (serviceDate > todayKey) return "forecast";
  if (serviceDate < todayKey) return "historical";
  return "operational";
}

function overdueLabelForEarlierDate(input: {
  expectedLocal: string;
  serviceDate: string;
  todayKey: string;
  nowLocalHhMm: string;
  timeZone?: string | null;
}): string {
  if (!input.timeZone) return "Overdue";
  const dueAt = parseFacilityLocalScheduledStartOnDate(
    input.expectedLocal,
    input.serviceDate,
    input.timeZone,
  );
  const nowAt = parseFacilityLocalScheduledStartOnDate(
    input.nowLocalHhMm,
    input.todayKey,
    input.timeZone,
  );
  if (!dueAt || !nowAt) return "Overdue";
  const minutes = Math.round((nowAt.getTime() - dueAt.getTime()) / 60000);
  return minutes > 0 ? `Overdue ${minutes} min` : "Overdue";
}

function readOnlyStatusLabel(input: {
  configuredDueLocal: string;
  adjustedDueLocal?: string | null;
  key: "upcoming" | "adjusted";
}): KeyTimeStatus {
  if (input.key === "adjusted") {
    const clock = input.adjustedDueLocal ? formatClock12(input.adjustedDueLocal) : null;
    return { key: "adjusted", label: clock ? `Adjusted to ${clock}` : "Adjusted" };
  }
  const expected = expectedKeyTimeToday(input);
  const clock = expected ? formatClock12(expected) : null;
  return { key: "upcoming", label: clock ? `Due ${clock}` : "Due" };
}

export function isKeyPointExecutionClosed(statusKey: string): boolean {
  return statusKey === "completed_on_time" || statusKey === "completed_late";
}

export function keyPointReviewRequired(statusKey: string): boolean {
  return statusKey === "completed_late";
}

/**
 * Owner status for one Key Point on a service date.
 * Uses describeKeyTimeStatus, then the existing past-day and future-day rules.
 */
export function resolveOperationalKeyPointStatus(input: {
  configuredDueLocal: string;
  adjustedDueLocal?: string | null;
  actualDueLocal?: string | null;
  nowLocalHhMm: string;
  occurrenceTracking?: KeyPointTracking | null;
  serviceDate: string;
  todayKey: string;
  timeZone?: string | null;
}): KeyTimeStatus {
  const described = describeKeyTimeStatus(input);
  const expected = expectedKeyTimeToday(input);
  const tracking = input.occurrenceTracking ?? "REQUIRED";
  if (!expected || input.actualDueLocal || tracking !== "REQUIRED") return described;
  if (input.serviceDate < input.todayKey) {
    return {
      key: "overdue",
      label: overdueLabelForEarlierDate({
        expectedLocal: expected,
        serviceDate: input.serviceDate,
        todayKey: input.todayKey,
        nowLocalHhMm: input.nowLocalHhMm,
        timeZone: input.timeZone,
      }),
    };
  }
  if (input.serviceDate > input.todayKey) {
    return readOnlyStatusLabel({
      configuredDueLocal: input.configuredDueLocal,
      adjustedDueLocal: input.adjustedDueLocal,
      key: input.adjustedDueLocal ? "adjusted" : "upcoming",
    });
  }
  return described;
}

export function projectForecastKeyPoint(input: {
  serviceDate: string;
  cycleId: string;
  version: number;
  label: string;
  dueLocal: string;
  spaceId: string | null;
  departmentId: string | null;
  timeZone?: string | null;
  parentRef?: string | null;
}): TimelineEntry {
  const effectiveInstant = input.timeZone
    ? parseFacilityLocalScheduledStartOnDate(input.dueLocal, input.serviceDate, input.timeZone)
    : null;
  return {
    identity: {
      ownerKind: "OPERATING_RHYTHM_KEY_POINT",
      occurrenceKey: forecastKeyPointIdentity(input),
      occurrenceId: null,
      serviceDate: input.serviceDate,
      sourceRevision: String(input.version),
      departmentId: input.departmentId,
      placeId: input.spaceId,
      parentRef: input.parentRef ?? null,
    },
    timing: {
      plannedLocal: input.dueLocal,
      adjustedLocal: null,
      effectiveLocal: input.dueLocal,
      actualLocal: null,
      recordedAt: null,
      effectiveInstant,
    },
    ownerStatus: "upcoming",
    ownerStatusLabel: readOnlyStatusLabel({
      configuredDueLocal: input.dueLocal,
      key: "upcoming",
    }).label,
    factKind: "forecast",
    mode: "forecast",
    executionOpen: false,
    reviewRequired: false,
    acceptsCompletion: false,
    label: input.label,
  };
}

/**
 * One published or retired Key Point expectation.
 * A draft returns null. The caller supplies the effective version for the date.
 */
export function projectEstablishedKeyPoint(input: {
  timing: KeyTimeDayTiming;
  serviceDate: string;
  todayKey: string;
  timeZone: string;
  nowLocalHhMm: string;
  departmentId: string | null;
  cycleStatus: string;
}): TimelineEntry | null {
  if (!EFFECTIVE_CYCLE_STATUS.has(input.cycleStatus)) return null;
  const expectationId = input.timing.expectationId.trim();
  if (!expectationId) return null;
  const mode = timelineModeForServiceDate(input.serviceDate, input.todayKey);
  const status = resolveOperationalKeyPointStatus({
    configuredDueLocal: input.timing.configuredDueLocal,
    adjustedDueLocal: input.timing.adjustedDueLocal,
    actualDueLocal: input.timing.actualDueLocal,
    nowLocalHhMm: input.nowLocalHhMm,
    occurrenceTracking: input.timing.occurrenceTracking,
    serviceDate: input.serviceDate,
    todayKey: input.todayKey,
    timeZone: input.timeZone,
  });
  const effectiveLocal = expectedKeyTimeToday(input.timing);
  const closed = isKeyPointExecutionClosed(status.key);
  const tracking = input.timing.occurrenceTracking ?? "REQUIRED";
  return {
    identity: {
      ownerKind: "OPERATING_RHYTHM_KEY_POINT",
      occurrenceKey: establishedKeyPointOccurrenceKey({
        serviceDate: input.serviceDate,
        expectationId,
      }),
      occurrenceId: expectationId,
      serviceDate: input.serviceDate,
      sourceRevision: String(input.timing.cycleVersion),
      departmentId: input.departmentId,
      placeId: input.timing.spaceId,
      parentRef: input.timing.cycleId,
    },
    timing: {
      plannedLocal: input.timing.configuredDueLocal,
      adjustedLocal: input.timing.adjustedDueLocal,
      effectiveLocal,
      actualLocal: input.timing.actualDueLocal,
      recordedAt: input.timing.completedAt,
      effectiveInstant: effectiveLocal
        ? parseFacilityLocalScheduledStartOnDate(effectiveLocal, input.serviceDate, input.timeZone)
        : null,
    },
    ownerStatus: status.key,
    ownerStatusLabel: status.label,
    factKind: "established",
    mode,
    executionOpen: mode === "forecast" ? false : !closed,
    reviewRequired: keyPointReviewRequired(status.key),
    acceptsCompletion: mode === "operational" && !closed && tracking !== "NONE",
    label: input.timing.cycleLabel,
  };
}
