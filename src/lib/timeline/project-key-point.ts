import { parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";
import {
  describeKeyTimeStatus,
  expectedKeyTimeToday,
  type KeyPointTracking,
  type KeyTimeDayTiming,
  type KeyTimeStatus,
} from "@/lib/operational-cycles/key-time-day-expectation";

import { establishedKeyPointOccurrenceKey, forecastKeyPointIdentity } from "./identity";
import type { TimelineEntry, TimelineMode } from "./types";

const EFFECTIVE_CYCLE_STATUS = new Set(["PUBLISHED", "RETIRED"]);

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
}): KeyTimeStatus {
  const described = describeKeyTimeStatus(input);
  const expected = expectedKeyTimeToday(input);
  const tracking = input.occurrenceTracking ?? "REQUIRED";
  if (!expected || input.actualDueLocal || tracking !== "REQUIRED") return described;
  if (input.serviceDate < input.todayKey) {
    return {
      key: "overdue",
      label: described.key === "overdue" ? described.label : "Overdue",
    };
  }
  if (input.serviceDate > input.todayKey) {
    return {
      key: input.adjustedDueLocal ? "adjusted" : "upcoming",
      label: described.label,
    };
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
  mode?: Extract<TimelineMode, "operational" | "historical">;
}): TimelineEntry | null {
  if (!EFFECTIVE_CYCLE_STATUS.has(input.cycleStatus)) return null;
  const expectationId = input.timing.expectationId.trim();
  if (!expectationId) return null;
  const mode: Extract<TimelineMode, "operational" | "historical"> =
    input.mode ?? (input.serviceDate === input.todayKey ? "operational" : "historical");
  const status = resolveOperationalKeyPointStatus({
    configuredDueLocal: input.timing.configuredDueLocal,
    adjustedDueLocal: input.timing.adjustedDueLocal,
    actualDueLocal: input.timing.actualDueLocal,
    nowLocalHhMm: input.nowLocalHhMm,
    occurrenceTracking: input.timing.occurrenceTracking,
    serviceDate: input.serviceDate,
    todayKey: input.todayKey,
  });
  const effectiveLocal = expectedKeyTimeToday(input.timing);
  const closed = isKeyPointExecutionClosed(status.key);
  const required = (input.timing.occurrenceTracking ?? "REQUIRED") === "REQUIRED";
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
    factKind: "established",
    mode,
    executionOpen: !closed,
    reviewRequired: keyPointReviewRequired(status.key),
    acceptsCompletion: !closed && required,
    label: input.timing.cycleLabel,
  };
}
