/**
 * One Preventive Maintenance obligation on the shared Timeline.
 * The occurrence owns the scheduled civil day. The generated Work Order owns
 * the technician deadline and closeout. This stores nothing and authorizes nothing.
 */

import { getFacilityLocalParts, resolveFacilityTimezone } from "@/lib/operational-time";
import type { CivilDate } from "@/lib/preventive-maintenance/civil-date";
import { parseCivilDate } from "@/lib/preventive-maintenance/civil-date";
import {
  presentPmOccurrence,
  type PmOccurrencePresentation,
} from "@/lib/preventive-maintenance/version-semantics";

import {
  forecastPreventiveMaintenanceOccurrenceKey,
  preventiveMaintenanceOccurrenceKey,
} from "./identity";
import type { TimelineEntry, TimelineMode } from "./types";

export type PmCalendarBand = PmOccurrencePresentation | "PROJECTED";

export type ProjectedPreventiveMaintenance = {
  entry: TimelineEntry;
  planId: string;
  assetId: string | null;
  relatedRepairIds: readonly string[];
  activeRepairId: string | null;
  /** Derived from the civil day. Stored status stays on the entry. */
  calendarBand: PmCalendarBand;
  completedAt: Date | null;
  skippedAt: Date | null;
};

function localClock(instant: Date, timeZone: string): string {
  const parts = getFacilityLocalParts(instant, timeZone);
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

function asDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function bandLabel(band: PmCalendarBand): string {
  switch (band) {
    case "OVERDUE":
      return "Overdue";
    case "DUE":
      return "Due today";
    case "UPCOMING":
      return "Due soon";
    case "COMPLETED":
      return "Completed";
    case "SKIPPED":
      return "Skipped";
    case "PROJECTED":
      return "Upcoming schedule";
    default:
      return "Scheduled";
  }
}

/**
 * Project one scheduled obligation.
 * `scheduledDate` is the service date. Planned and effective clocks stay empty.
 * Completion and skip keep their own timestamps. Execution stays on the Work Order.
 */
export function projectPreventiveMaintenance(input: {
  occurrenceId: string | null;
  planId: string;
  planVersionId: string | null;
  scheduledDate: CivilDate | Date;
  status: string;
  facilityToday: CivilDate | Date;
  now: Date;
  timeZone?: string | null;
  mode?: TimelineMode;
  departmentId: string | null;
  placeId: string | null;
  assetId: string | null;
  relatedRepairIds?: readonly string[];
  activeRepairId?: string | null;
  label: string;
  completedAt?: Date | string | null;
  skippedAt?: Date | string | null;
  /** Open obligation that cannot generate a Work Order. The date band stays separate. */
  needsConfiguration?: boolean;
  /** An unverified version cannot establish a lead window for a future check. */
  versionDetailsEligible?: boolean;
}): ProjectedPreventiveMaintenance {
  const scheduledDate = parseCivilDate(input.scheduledDate);
  const facilityToday = parseCivilDate(input.facilityToday);
  const timeZone = resolveFacilityTimezone(input.timeZone);
  const stored = Boolean(input.occurrenceId);
  const mode = input.mode ?? (stored ? "operational" : "forecast");
  const forecast = mode === "forecast" || !stored;
  const calendarBand: PmCalendarBand = forecast
    ? "PROJECTED"
    : presentPmOccurrence({
        status: input.status,
        scheduledDate,
        facilityToday,
      });
  const completedAt = input.status === "COMPLETED" ? asDate(input.completedAt) : null;
  const skippedAt = input.status === "SKIPPED" ? asDate(input.skippedAt) : null;
  const actual = completedAt ?? skippedAt;
  const versionId = input.planVersionId ?? "";
  const scheduledOnly = calendarBand === "UPCOMING" && input.versionDetailsEligible === false;
  const entry: TimelineEntry = {
    identity: {
      ownerKind: "PREVENTIVE_MAINTENANCE",
      occurrenceKey: forecast
        ? forecastPreventiveMaintenanceOccurrenceKey({
            planId: input.planId,
            planVersionId: versionId,
            scheduledDate,
          })
        : preventiveMaintenanceOccurrenceKey(input.occurrenceId!),
      occurrenceId: forecast ? null : input.occurrenceId,
      serviceDate: scheduledDate,
      sourceRevision: input.planVersionId,
      departmentId: input.departmentId,
      placeId: input.placeId,
      parentRef: input.planId || null,
    },
    timing: {
      plannedLocal: null,
      adjustedLocal: null,
      effectiveLocal: null,
      actualLocal: actual ? localClock(actual, timeZone) : null,
      recordedAt: actual,
      effectiveInstant: null,
    },
    ownerStatus: input.status,
    ownerStatusLabel:
      scheduledOnly
        ? "Scheduled"
        : !forecast && input.needsConfiguration && input.status === "OPEN"
          ? "Needs configuration"
          : bandLabel(calendarBand),
    factKind: forecast ? "forecast" : "established",
    mode: forecast ? "forecast" : mode,
    executionOpen: false,
    reviewRequired: false,
    acceptsCompletion: false,
    label: input.label,
  };
  return {
    entry,
    planId: input.planId,
    assetId: input.assetId,
    relatedRepairIds: input.relatedRepairIds ?? [],
    activeRepairId: input.activeRepairId ?? null,
    calendarBand,
    completedAt,
    skippedAt,
  };
}
