/**
 * Pure Review presenter. Interprets OperationalReviewDayViewModel for UI.
 * No Prisma. No scores. No readiness.
 */

import type { RepairStatus } from "@prisma/client";
import { workOrderStatusLabel } from "@/lib/asset-operations/types";
import { getFacilityServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { milestoneVarianceLabel } from "@/lib/operational-review/milestone-variance";
import { assignmentCoversLocation } from "@/lib/scheduling/coverage-expectations";
import { calledOffShiftExcludesAssignment } from "@/lib/scheduling/call-off-window";

import {
  occurrenceFromReviewEvidenceState,
  operationalOccurrenceLabel,
  summarizeOperationalOccurrences,
} from "@/lib/operational-occurrence/classify-operational-requirement";

import { roomChoiceLabels } from "./room-choice-labels";
import type {
  OperationalReviewDayViewModel,
  ReviewAssignmentActual,
  ReviewCoverageState,
  ReviewDomainAvailability,
  ReviewEvidenceOccurrence,
  ReviewEvidenceState,
  ReviewLocationEntry,
  ReviewMenuFinding,
  ReviewMilestoneItem,
  ReviewUnavailableReason,
  ReviewWorkOrderEvent,
} from "./types";

export type ReviewSummaryItem = {
  id: string;
  label: string;
  name: string;
  count: number;
};

/** Each recorded deficiency has its own id, even when two end for the same reason. */
export function observedCoverageSummary(episodes: readonly { id: string }[]): ReviewSummaryItem | null {
  const count = new Set(episodes.map((episode) => episode.id)).size;
  if (!count) return null;
  return {
    id: "coverage-observed",
    name: "Observed coverage deficiencies",
    count,
    label: count === 1 ? "1 observed coverage deficiency" : `${count} observed coverage deficiencies`,
  };
}

export type PresentedEvidenceRow = {
  requirementKey: string;
  spaceId: string | null;
  locationLabel: string;
  requirementLabel: string;
  windowLabel: string | null;
  state: ReviewEvidenceState;
  stateLabel: string;
  attention: boolean;
  recordId: string | null;
  recordHref: string | null;
  occurredAtLabel: string | null;
  recordedAtLabel: string | null;
  recordedLater: boolean;
};

export type PresentedCoverageRow = {
  spaceId: string | null;
  departmentId: string | null;
  locationLabel: string;
  cycleLabel: string | null;
  roleKey: string;
  cycleStableKey: string | null;
  occurrenceKey: string | null;
  roleLabel: string;
  requiredCount: number;
  assignedCount: number;
  state: ReviewCoverageState;
  stateLabel: string;
  attention: boolean;
};

export function assignmentVisibleForReviewSpace(
  assignment: ReviewAssignmentActual,
  room: Pick<ReviewLocationEntry, "spaceId" | "parentUnitId" | "responsibleDepartmentIds">,
): boolean {
  if (
    room.responsibleDepartmentIds &&
    (!assignment.departmentId || !room.responsibleDepartmentIds.includes(assignment.departmentId))
  ) {
    return false;
  }
  return assignmentCoversLocation(
    {
      id: assignment.id,
      roleKey: assignment.roleKey,
      status: assignment.status,
      unitId: assignment.unitId,
      coveredSpaceIds: assignment.coveredSpaceIds,
      startsAt: null,
      endsAt: null,
    },
    room.spaceId,
    room.parentUnitId,
  );
}

const ELIGIBLE_ASSIGNMENT_STATUSES = new Set(["PLANNED", "ACTIVE"]);

/** A shift belongs in a room only when an eligible assignment there overlaps it. */
export function shiftVisibleForReviewSpace(input: {
  employeeId: string;
  departmentId: string | null;
  plannedStart: string | null;
  plannedEnd: string | null;
  assignments: readonly ReviewAssignmentActual[];
  spaceId: string | null;
  locations: readonly Pick<ReviewLocationEntry, "spaceId" | "parentUnitId" | "responsibleDepartmentIds">[];
  serviceDate: string;
  timeZone: string;
}): boolean {
  if (!input.spaceId) return true;
  const location = input.locations.find((row) => row.spaceId === input.spaceId);
  if (!location) return false;
  return input.assignments.some((assignment) => {
    if (!ELIGIBLE_ASSIGNMENT_STATUSES.has(assignment.status)) return false;
    if (!assignment.employeeId || assignment.employeeId !== input.employeeId) return false;
    if (!input.departmentId || assignment.departmentId !== input.departmentId) return false;
    if (!assignmentVisibleForReviewSpace(assignment, location)) return false;
    return calledOffShiftExcludesAssignment({
      shift: {
        employeeId: input.employeeId,
        departmentId: input.departmentId,
        serviceDateKey: input.serviceDate,
        plannedStart: input.plannedStart,
        plannedEnd: input.plannedEnd,
      },
      assignment: {
        employeeId: assignment.employeeId,
        departmentId: assignment.departmentId,
        startsAt: assignment.startsAt ? new Date(assignment.startsAt) : null,
        endsAt: assignment.endsAt ? new Date(assignment.endsAt) : null,
        serviceDateKey: input.serviceDate,
      },
      timeZone: input.timeZone,
    });
  });
}

export type PresentedMilestoneRow = {
  kindLabel: string;
  expectedTimeLabel: string | null;
  actualTimeLabel: string | null;
  enteredTimeLabel: string | null;
  varianceLabel: string | null;
  missing: boolean;
  pending: boolean;
  planOnly: boolean;
  required: boolean;
  spaceId: string | null;
  occurrenceKey: string | null;
};

export type PresentedServiceCycle = {
  stableKey: string;
  label: string;
  periodLabel: string | null;
  milestones: PresentedMilestoneRow[];
};

export type PresentedLocationRow = {
  spaceId: string;
  displayLabel: string;
  parentUnitId: string | null;
  parentUnitLabel: string | null;
  /** Facility room type and responsible teams. */
  contextLabel: string | null;
  currentLocationHref: string | null;
  exceptionCount: number;
  observedDeficiencyCount?: number;
  exceptionSummary: string;
  availabilityNotes: string[];
  paceLabel?: string | null;
  happeningLabel?: string | null;
  plannedLabel?: string | null;
  assignedLabel?: string | null;
  actualLabel?: string | null;
  evidenceLabel?: string | null;
};

export type PresentedAssetRow = {
  issueId: string;
  spaceId: string | null;
  locationLabel: string;
  impactLabel: string;
  observedAtLabel: string;
  href: string;
};

export type PresentedMenuRow = {
  code: ReviewMenuFinding["code"];
  spaceId: string | null;
  locationLabel: string;
  cycleLabel: string;
  menuName: string | null;
  peerNames: string[];
  message: string;
  attention: true;
  statusKind: "alert" | "progress";
  href: string;
  hrefLabel: string;
};

export type LocationFilterOption = {
  spaceId: string;
  displayLabel: string;
};

export type OperationalReviewDayPresentation = {
  serviceDate: string;
  serviceDateLabel: string;
  isToday: boolean;
  facilityLabel: string;
  departmentId: string | null;
  locationOptions: LocationFilterOption[];
  empty: boolean;
  quiet: boolean;
  summaryItems: ReviewSummaryItem[];
  unavailableDomains: ReviewSummaryItem[];
  locations: PresentedLocationRow[];
  evidence: {
    availability: ReviewDomainAvailability;
    unavailableMessage: string | null;
    attention: PresentedEvidenceRow[];
    scheduled: PresentedEvidenceRow[];
    completed: PresentedEvidenceRow[];
  };
  coverage: {
    availability: ReviewDomainAvailability;
    unavailableMessage: string | null;
    slots: PresentedCoverageRow[];
    assignments: ReviewAssignmentActual[];
    assignmentEditLimitation: string | null;
    assignmentHistoryUnavailable: boolean;
    unitHistoryUnavailable: boolean;
    periodTimingUnavailable: boolean;
    scheduleReadUnavailable: boolean;
    assignmentReadUnavailable: boolean;
    observedEpisodes: Array<{ id: string; note: string }>;
  };
  presence: OperationalReviewDayViewModel["presence"];
  service: {
    availability: ReviewDomainAvailability;
    unavailableMessage: string | null;
    cycles: PresentedServiceCycle[];
  };
  assets: {
    rows: PresentedAssetRow[];
  };
  menu: {
    availability: ReviewDomainAvailability;
    unavailableMessage: string | null;
    rows: PresentedMenuRow[];
  };
  workOrders: PresentedWorkOrders | null;
  preventiveMaintenance: PresentedPreventiveMaintenance | null;
  emptyWithoutWorkOrders?: boolean;
};

export type PresentedWorkOrderRow = {
  id: string;
  occurrenceKey: string;
  repairId: string;
  repairCode: string;
  title: string;
  spaceId: string | null;
  locationLabel: string;
  kind: ReviewWorkOrderEvent["kind"];
  kindLabel: string;
  atLabel: string;
  href: string | null;
  ownerDetail: boolean;
  detail: string | null;
  pmOccurrenceId: string | null;
  attribution: string | null;
};

export type PresentedWorkOrders = {
  status: "evaluated" | "unavailable" | "withheld";
  message: string | null;
  limitation: string | null;
  distinctCount: number;
  requestCount: number;
  cancellationCount: number;
  completionCount: number;
  rows: PresentedWorkOrderRow[];
};

export function workOrderKindLabel(kind: ReviewWorkOrderEvent["kind"], status?: string | null): string {
  switch (kind) {
    case "requested":
      return "requested";
    case "cancelled":
      return "canceled";
    case "completed":
      return "completed";
    case "status_observed":
      if (!status) return "status recorded";
      return `status recorded as ${status === "WAITING_ON_VENDOR" ? "Waiting on vendor" : workOrderStatusLabel(status as RepairStatus)}`;
  }
}

export function countOwnerWorkOrderActivity(rows: readonly { occurrenceKey: string; kind: ReviewWorkOrderEvent["kind"]; ownerDetail: boolean }[]): {
  distinctCount: number;
  requestCount: number;
  cancellationCount: number;
  completionCount: number;
} {
  const owner = rows.filter((row) => row.ownerDetail);
  return {
    distinctCount: new Set(owner.map((row) => row.occurrenceKey)).size,
    requestCount: owner.filter((row) => row.kind === "requested").length,
    cancellationCount: owner.filter((row) => row.kind === "cancelled").length,
    completionCount: owner.filter((row) => row.kind === "completed").length,
  };
}

export type PresentedPreventiveMaintenanceRow = {
  occurrenceKey: string;
  spaceId: string | null;
  locationLabel: string;
  label: string;
  ownerStatus: string;
  outcomeLabel: string;
  scheduledDateLabel: string;
  outcomeAtLabel: string | null;
  reason: string | null;
  disclosure: string | null;
  href: string | null;
};

export type PresentedPreventiveMaintenance = {
  status: "evaluated" | "unavailable" | "withheld";
  message: string | null;
  limitation: string | null;
  distinctCount: number;
  completedCount: number;
  skippedCount: number;
  openCount: number;
  rows: PresentedPreventiveMaintenanceRow[];
};

export function countPreventiveMaintenance(
  rows: readonly { occurrenceKey: string; ownerStatus: string }[],
): Pick<PresentedPreventiveMaintenance, "distinctCount" | "completedCount" | "skippedCount" | "openCount"> {
  const seen = new Set<string>();
  let completedCount = 0;
  let skippedCount = 0;
  let openCount = 0;
  for (const row of rows) {
    if (seen.has(row.occurrenceKey)) continue;
    seen.add(row.occurrenceKey);
    if (row.ownerStatus === "COMPLETED") completedCount += 1;
    else if (row.ownerStatus === "SKIPPED") skippedCount += 1;
    else if (row.ownerStatus === "OPEN") openCount += 1;
  }
  return { distinctCount: seen.size, completedCount, skippedCount, openCount };
}

export function preventiveMaintenanceOutcomeLabel(band: string, status: string): string {
  if (status === "COMPLETED" || band === "COMPLETED") return "Completed";
  if (status === "SKIPPED" || band === "SKIPPED") return "Skipped";
  if (band === "OVERDUE") return "Overdue";
  if (band === "DUE") return "Due today";
  if (band === "UPCOMING") return "Due soon";
  return "Open";
}

export function preventiveMaintenanceActivityLabel(counts: {
  distinctCount: number;
  completedCount: number;
  skippedCount: number;
  openCount: number;
}): string {
  const noun = counts.distinctCount === 1 ? "check" : "checks";
  return `${counts.distinctCount} scheduled ${noun} · ${counts.completedCount} completed · ${counts.skippedCount} skipped · ${counts.openCount} open`;
}

/** Day and Range use the same counts and the same exception language. */
export function preventiveMaintenanceSummary(data: PresentedPreventiveMaintenance | null): ReviewSummaryItem[] {
  if (!data || data.status === "withheld") return [];
  const items: ReviewSummaryItem[] = [];
  const { openCount, skippedCount } = data;
  if (openCount) {
    const overdue = new Set(data.rows
      .filter((row) => row.ownerStatus === "OPEN" && row.outcomeLabel === "Overdue")
      .map((row) => row.occurrenceKey)).size;
    const noun = openCount === 1 ? "check" : "checks";
    const state = overdue === openCount ? "overdue" : overdue ? `open · ${overdue} overdue` : "open";
    items.push({
      id: "preventive-maintenance-open",
      name: overdue ? `Preventive maintenance open (${overdue} overdue)` : "Preventive maintenance open",
      count: openCount,
      label: `${openCount} preventive maintenance ${noun} ${state}`,
    });
  }
  if (skippedCount) {
    items.push({
      id: "preventive-maintenance-skipped",
      name: "Preventive maintenance skipped",
      count: skippedCount,
      label: `${skippedCount} preventive maintenance check${skippedCount === 1 ? "" : "s"} skipped`,
    });
  }
  return items;
}

export function incompletePreventiveChecks(data: PresentedPreventiveMaintenance | null): ReviewSummaryItem[] {
  if (!data || data.status === "withheld") return [];
  const count = new Set(data.rows.filter((row) => row.disclosure).map((row) => row.occurrenceKey)).size;
  return count ? [{
    id: "preventive-maintenance-incomplete",
    name: "Preventive maintenance checks with incomplete history",
    count,
    label: `Preventive maintenance history is incomplete for ${count} check${count === 1 ? "" : "s"}.`,
  }] : [];
}

function formatRecordedOutcome(iso: string | null, timeZone: string, serviceDate: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const outcomeDay = toServiceDateKey(getFacilityServiceDate(timeZone, date));
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: outcomeDay.slice(0, 4) === serviceDate.slice(0, 4) ? undefined : "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function preventiveMaintenanceLocationLabel(
  row: { spaceId: string | null; placement: "room" | "unit" | "unplaced" },
  locations: readonly ReviewLocationEntry[],
): string {
  if (row.placement === "unit") return "Unit";
  if (!row.spaceId || row.placement === "unplaced") return "Recorded location unavailable";
  return locations.find((place) => place.spaceId === row.spaceId)?.displayLabel ?? "Recorded location unavailable";
}

export function workOrderActivityLabel(counts: {
  distinctCount: number;
  requestCount: number;
  cancellationCount: number;
  completionCount: number;
}): string {
  const noun = counts.distinctCount === 1 ? "Work Order" : "Work Orders";
  return `${counts.distinctCount} ${noun} with activity · ${counts.requestCount} requested · ${counts.cancellationCount} canceled · ${counts.completionCount} completed`;
}

const SERVICE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isReviewServiceDateKey(value: string | null | undefined): value is string {
  return Boolean(value && SERVICE_DATE_RE.test(value.trim()));
}

export function unavailableExplanation(reason: ReviewUnavailableReason | null): string {
  switch (reason) {
    case "key_point_history_unavailable":
      return "Key Point history is unavailable. Service totals are incomplete.";
    case "records_source_unavailable":
      return "Record evidence is unavailable.";
    case "coverage_source_unavailable":
      return "Coverage is unavailable. Assignment and staffing results are incomplete.";
    case "legacy_only_date":
      return "Historical expectation unavailable for this date.";
    case "unsupported_work_history":
      return "Historical Work data is not yet available.";
    case "unsupported_menu_history":
      return "Historical Menu configuration is not available for this date.";
    default:
      return "The configuration effective for this date cannot be reconstructed reliably.";
  }
}

export function evidenceStateLabel(state: ReviewEvidenceState): string {
  if (state === "unavailable") return "Unavailable";
  const occurrence = occurrenceFromReviewEvidenceState(state);
  return occurrence ? operationalOccurrenceLabel(occurrence) : state;
}

export function coverageStateLabel(state: ReviewCoverageState): string {
  switch (state) {
    case "covered":
      return "Covered";
    case "at_risk":
      return "At risk";
    case "uncovered":
      return "Uncovered";
    case "not_confirmed":
      return "Not confirmed";
    case "not_yet_assigned":
      return "Not yet assigned";
    case "unavailable":
      return "Unavailable";
  }
}

export function formatServiceDateLabel(serviceDate: string): string {
  const [year, month, day] = serviceDate.split("-").map(Number);
  return new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1)).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatClock(hhmm: string | null): string | null {
  if (!hhmm) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return hhmm;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(minutes).padStart(2, "0")} ${meridiem}`;
}

function formatInstant(iso: string | null, timezone: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function facilityDateKeyOfInstant(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export function reviewCatalogLabel(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

function locationLabelFor(
  spaceId: string | null,
  locations: readonly ReviewLocationEntry[],
): string {
  if (!spaceId) return "Unassigned location";
  return locations.find((row) => row.spaceId === spaceId)?.displayLabel ?? "Unassigned location";
}

function domainUnavailable(
  availability: ReviewDomainAvailability,
): string | null {
  if (availability.status !== "unavailable") return null;
  return unavailableExplanation(availability.reason);
}

function countBy<T>(rows: readonly T[], predicate: (row: T) => boolean): number {
  return rows.reduce((count, row) => (predicate(row) ? count + 1 : count), 0);
}

function evidenceAttention(state: ReviewEvidenceState): boolean {
  return (
    state === "not_complete" ||
    state === "overdue" ||
    state === "waived" ||
    state === "needs_review" ||
    state === "completed_with_corrective_action" ||
    state === "unavailable"
  );
}

function coverageAttention(state: ReviewCoverageState): boolean {
  return state === "at_risk" || state === "uncovered" || state === "unavailable";
}

function presentMenuFinding(
  finding: ReviewMenuFinding,
  locations: readonly ReviewLocationEntry[],
): PresentedMenuRow {
  const locationLabel = locationLabelFor(finding.spaceId, locations);
  const hrefAndMessage = menuFindingPresentation(finding);
  return {
    code: finding.code,
    spaceId: finding.spaceId,
    locationLabel,
    cycleLabel: finding.cycleLabel,
    menuName: finding.menuName,
    peerNames: finding.peerMenuNames,
    message: hrefAndMessage.message,
    attention: true,
    statusKind: finding.code === "MENU_MULTIPLE_CONFIGURED" ? "progress" : "alert",
    href: hrefAndMessage.href,
    hrefLabel: hrefAndMessage.hrefLabel,
  };
}

function menuFindingPresentation(finding: ReviewMenuFinding): {
  message: string;
  href: string;
  hrefLabel: string;
} {
  switch (finding.code) {
    case "MENU_NOT_CONFIGURED":
      return {
        message: "No menu is configured for this service.",
        href: "/menus",
        hrefLabel: "Configure menu",
      };
    case "MENU_CONTENT_MISSING":
      return {
        message: `${finding.menuName ?? "This menu"} has no items for today's ${finding.cycleLabel}.`,
        href:
          finding.menuId && finding.weekNumber !== null && finding.dayIndex !== null
            ? `/menus/${finding.menuId}?tab=menu&week=${finding.weekNumber}&day=${finding.dayIndex}`
            : finding.menuId
              ? `/menus/${finding.menuId}?tab=menu`
              : "/menus",
        hrefLabel: "Open menu",
      };
    case "MENU_ROTATION_UNCONFIGURED":
      return {
        message: `${finding.menuName ?? "This menu"} cannot be rotated for this service. Cycle settings need configuration.`,
        href: finding.menuId ? `/menus/${finding.menuId}?tab=overview` : "/menus",
        hrefLabel: "Open menu",
      };
    case "MENU_PERIOD_MAPPING_BROKEN":
      return {
        message: `${finding.cycleLabel} is mapped to a Menu period that is no longer configured.`,
        href: finding.menuId ? `/menus/${finding.menuId}?tab=applicability` : "/menus",
        hrefLabel: "Review locations",
      };
    case "MENU_MULTIPLE_CONFIGURED":
      return {
        message: "Multiple menus were configured for this service.",
        href: "/menus",
        hrefLabel: "Review menus",
      };
  }
}

function milestoneKindLabel(kind: ReviewMilestoneItem["kind"]): string {
  switch (kind) {
    case "SERVERY_READY":
      return "Servery Ready";
    case "MEAL_SERVICE_STARTED":
      return "Meal Service Started";
    case "KEY_TIME":
      return "Key Time";
  }
}

export { milestoneVarianceLabel } from "@/lib/operational-review/milestone-variance";

export function reviewRequirementLabel(row: ReviewEvidenceOccurrence): string {
  const form = row.formLabel?.trim();
  const slot = row.slotLabel.trim();
  if (!form) return slot || reviewCatalogLabel(row.catalogStableKey);
  return slot && slot !== form ? `${form} · ${slot}` : form;
}

function presentEvidence(
  row: ReviewEvidenceOccurrence,
  locations: readonly ReviewLocationEntry[],
  timezone: string,
): PresentedEvidenceRow {
  const recordedLater =
    Boolean(row.recordedAt) &&
    facilityDateKeyOfInstant(row.recordedAt!, timezone) > row.operationalDateKey;
  return {
    requirementKey: row.requirementKey,
    spaceId: row.spaceId,
    locationLabel: row.equipmentLabel ?? locationLabelFor(row.spaceId, locations),
    requirementLabel: reviewRequirementLabel(row),
    windowLabel:
      row.windowStartLocal && row.windowEndLocal
        ? `${formatClock(row.windowStartLocal)}–${formatClock(row.windowEndLocal)}`
        : formatClock(row.windowStartLocal),
    state: row.state,
    stateLabel: evidenceStateLabel(row.state),
    attention: evidenceAttention(row.state),
    recordId: row.recordId,
    recordHref: row.recordId ? `/staffing/logs/records/${row.recordId}` : null,
    occurredAtLabel: formatInstant(row.occurredAt, timezone),
    recordedAtLabel: formatInstant(row.recordedAt, timezone),
    recordedLater,
  };
}

function compareLabel(a: string, b: string): number {
  return a.localeCompare(b);
}

/** Called only when a room filter is active. Preserve the legacy unit rule. */
export function milestoneInRoom(row: ReviewMilestoneItem, locations: readonly ReviewLocationEntry[]): boolean {
  if (row.spaceId == null) return row.kind !== "KEY_TIME";
  return locations.some((location) => location.spaceId === row.spaceId);
}

/** Only an attachment-specific gap can be ruled out by selecting another room. */
export function evidenceForReviewSpace(
  evidence: OperationalReviewDayViewModel["evidence"],
  spaceId: string | null,
): OperationalReviewDayViewModel["evidence"] {
  if (!spaceId) return evidence;
  const occurrences = evidence.occurrences.filter((row) => row.spaceId === spaceId);
  if (
    evidence.availability.reason === "attachment_history_not_reliable" &&
    evidence.occurrences.some((row) => row.state === "unavailable") &&
    !occurrences.some((row) => row.state === "unavailable")
  ) {
    return { occurrences, availability: { status: "evaluated", reason: null } };
  }
  return { occurrences, availability: evidence.availability };
}

export function presentOperationalReviewDay(
  model: OperationalReviewDayViewModel,
  options?: { spaceId?: string | null; todayKey?: string | null },
): OperationalReviewDayPresentation {
  const spaceId = options?.spaceId?.trim() || null;
  const verifiedRoom = !spaceId || model.locations.some((row) => row.spaceId === spaceId);
  const locations = spaceId
    ? model.locations.filter((row) => row.spaceId === spaceId)
    : [...model.locations].sort((a, b) => compareLabel(a.displayLabel, b.displayLabel));
  const room = spaceId ? locations[0] : undefined;

  const matchesSpace = (id: string | null) => !spaceId || id === spaceId;
  const shiftInRoom = (row: {
    employeeId: string;
    departmentId?: string | null;
    plannedStart?: string | null;
    plannedEnd?: string | null;
  }) =>
    shiftVisibleForReviewSpace({
      employeeId: row.employeeId,
      departmentId: row.departmentId ?? null,
      plannedStart: row.plannedStart ?? null,
      plannedEnd: row.plannedEnd ?? null,
      assignments: model.coverage.assignments,
      spaceId,
      locations: model.locations,
      serviceDate: model.serviceDate,
      timeZone: model.timezone,
    });

  const evidence = evidenceForReviewSpace(model.evidence, spaceId);
  const evidenceRows = evidence.occurrences
    .map((row) => presentEvidence(row, model.locations, model.timezone))
    .sort((a, b) => {
      if (a.attention !== b.attention) return a.attention ? -1 : 1;
      const location = compareLabel(a.locationLabel, b.locationLabel);
      if (location !== 0) return location;
      return compareLabel(a.requirementLabel, b.requirementLabel);
    });

  const coverageSlots = (verifiedRoom ? model.coverage.slots : [])
    .filter((row) => matchesSpace(row.spaceId))
    .map((row): PresentedCoverageRow => ({
      spaceId: row.spaceId,
      departmentId: row.departmentId ?? null,
      locationLabel: row.spaceId
        ? locationLabelFor(row.spaceId, model.locations)
        : row.placeLabel || row.occurrenceKey || "Unit",
      cycleLabel: row.cycleLabel,
      roleKey: row.roleKey,
      cycleStableKey: row.cycleStableKey,
      occurrenceKey: row.occurrenceKey ?? null,
      roleLabel: row.roleLabel,
      requiredCount: row.requiredCount,
      assignedCount: row.filledCount,
      state: row.state,
      stateLabel: coverageStateLabel(row.state),
      attention: coverageAttention(row.state),
    }))
    .sort((a, b) => {
      if (a.attention !== b.attention) return a.attention ? -1 : 1;
      const location = compareLabel(a.locationLabel, b.locationLabel);
      if (location !== 0) return location;
      return compareLabel(a.roleLabel, b.roleLabel);
    });

  const assignments = verifiedRoom
    ? model.coverage.assignments.filter((row) =>
        !room || assignmentVisibleForReviewSpace(row, room),
      )
    : [];
  const observedEpisodes = verifiedRoom
    ? (model.coverage.observedEpisodes ?? [])
        .filter((row) => matchesSpace(row.spaceId))
        .map((row) => ({ id: row.id, note: row.note }))
    : [];

  const milestoneItems = model.milestones.items.filter((row) => !spaceId || milestoneInRoom(row, locations));
  const cycles = [...model.cycles.versions]
    .filter((cycle) => !spaceId || cycle.spaceIds.length === 0 || cycle.spaceIds.includes(spaceId))
    .sort((a, b) => compareLabel(a.startLocal ?? "", b.startLocal ?? "") || compareLabel(a.label, b.label))
    .map((cycle): PresentedServiceCycle => {
      const items = milestoneItems
        .filter((row) => {
          if (row.cycleId) return row.cycleId === cycle.id;
          if (row.kind === "KEY_TIME") {
            return row.cycleStableKey === cycle.stableKey && row.cycleVersion === cycle.version;
          }
          return row.cycleStableKey === cycle.stableKey;
        })
        .map((row): PresentedMilestoneRow => {
          const actualTimeLabel = row.actualLocal
            ? formatClock(row.actualLocal)
            : formatInstant(row.actualOccurredAt, model.timezone);
          const enteredDate = row.actualRecordedAt && row.kind === "KEY_TIME"
            ? toServiceDateKey(getFacilityServiceDate(model.timezone, new Date(row.actualRecordedAt)))
            : null;
          const enteredTimeLabel = formatInstant(row.actualRecordedAt, model.timezone);
          const required = row.required !== false;
          return {
            kindLabel: milestoneKindLabel(row.kind),
            expectedTimeLabel: formatClock(row.expectedTimeLocal),
            actualTimeLabel,
            enteredTimeLabel:
              enteredDate && enteredDate !== model.serviceDate && enteredTimeLabel
                ? enteredDate + " " + enteredTimeLabel
                : actualTimeLabel && enteredTimeLabel && actualTimeLabel !== enteredTimeLabel ? enteredTimeLabel : null,
            varianceLabel: milestoneVarianceLabel({
              serviceDate: model.serviceDate,
              timezone: model.timezone,
              expectedTimeLocal: row.expectedTimeLocal,
              actualOccurredAt: row.actualOccurredAt,
              keyPointActualLocal: row.actualLocal,
            }),
            missing: required && !row.pending && !actualTimeLabel,
            pending: Boolean(row.pending),
            planOnly: Boolean(row.planOnly),
            required,
            spaceId: row.spaceId,
            occurrenceKey: row.occurrenceKey ?? null,
          };
        });
      return {
        stableKey: cycle.stableKey,
        label: cycle.label,
        periodLabel:
          cycle.startLocal && cycle.endLocal
            ? `${formatClock(cycle.startLocal)}–${formatClock(cycle.endLocal)}`
            : formatClock(cycle.startLocal),
        milestones: items,
      };
    });

  const assets = model.assets.impacts
    .filter((row) => matchesSpace(row.spaceId))
    .map((row): PresentedAssetRow => ({
      issueId: row.issueId,
      spaceId: row.spaceId,
      locationLabel: locationLabelFor(row.spaceId, model.locations),
      impactLabel:
        row.operationalImpact === "EQUIPMENT_UNAVAILABLE" ? "Equipment unavailable" : "Service at risk",
      observedAtLabel: formatInstant(row.observedAt, model.timezone) ?? row.observedAt,
      href: `/asset-issues/${row.issueId}`,
    }));

  const menuRows = model.menu.findings
    .filter((row) => matchesSpace(row.spaceId))
    .map((row) => presentMenuFinding(row, model.locations));

  const workOrderSource = model.workOrders;
  const conflict = verifiedRoom && workOrderSource?.conflicts?.some((row) => matchesSpace(row.spaceId));
  const workOrderRows = (verifiedRoom ? workOrderSource?.events ?? [] : [])
    .filter((row) => matchesSpace(row.spaceId))
    .map((row): PresentedWorkOrderRow => ({
      id: row.id,
      occurrenceKey: row.occurrenceKey,
      repairId: row.repairId,
      repairCode: row.repairCode,
      title: row.title,
      spaceId: row.spaceId,
      locationLabel: row.spaceId
        ? model.locations.find((place) => place.spaceId === row.spaceId)?.displayLabel ?? "Recorded location unavailable"
        : "Unit",
      kind: row.kind,
      kindLabel: workOrderKindLabel(row.kind, row.observedStatus),
      atLabel: formatInstant(row.at, model.timezone) ?? "",
      href: row.ownerDetail ? `/repairs/${row.repairId}` : null,
      ownerDetail: row.ownerDetail,
      detail: row.detail,
      pmOccurrenceId: row.pmOccurrenceId,
      attribution: row.attribution,
    }));
  const workOrderCounts = countOwnerWorkOrderActivity(workOrderRows);
  const workOrders: PresentedWorkOrders | null = workOrderSource
    ? {
        status: conflict ? "unavailable" : workOrderSource.status,
        message: conflict
          ? "Work Order activity is incomplete. Recorded statuses conflict at the same time."
          : workOrderSource.message,
        limitation: workOrderSource.status === "evaluated" ? workOrderSource.limitation : null,
        ...workOrderCounts,
        rows: workOrderRows,
      }
    : null;

  const preventiveSource = model.preventiveMaintenance;
  const preventiveRows = (verifiedRoom ? preventiveSource?.rows ?? [] : [])
    .filter((row) => matchesSpace(row.spaceId))
    .map((row): PresentedPreventiveMaintenanceRow => ({
      occurrenceKey: row.occurrenceKey,
      spaceId: row.spaceId,
      locationLabel: preventiveMaintenanceLocationLabel(row, model.locations),
      label: row.label,
      ownerStatus: row.ownerStatus,
      outcomeLabel: preventiveMaintenanceOutcomeLabel(row.calendarBand, row.ownerStatus),
      scheduledDateLabel: formatServiceDateLabel(row.serviceDate),
      outcomeAtLabel: formatRecordedOutcome(row.outcomeAt, model.timezone, row.serviceDate),
      reason: row.skipReason,
      disclosure: row.disclosure,
      href: row.repairId ? `/repairs/${row.repairId}` : null,
    }));
  const preventiveCounts = countPreventiveMaintenance(
    (verifiedRoom ? preventiveSource?.rows ?? [] : []).filter((row) => matchesSpace(row.spaceId)),
  );
  const preventiveMaintenance: PresentedPreventiveMaintenance | null = preventiveSource
    ? {
        status: preventiveSource.status,
        message: preventiveSource.message,
        limitation: preventiveSource.status === "evaluated" ? preventiveSource.limitation : null,
        ...preventiveCounts,
        rows: preventiveRows,
      }
    : null;

  const daySummary = summarizeOperationalOccurrences(
    evidenceRows
      .map((row) => occurrenceFromReviewEvidenceState(row.state))
      .filter((state): state is NonNullable<typeof state> => state != null),
  );
  const missed = daySummary.missed;
  const corrective = daySummary.exceptions;
  const evidenceUnavailable = countBy(evidenceRows, (row) => row.state === "unavailable");
  const coverageGaps = countBy(coverageSlots, (row) => row.state === "uncovered" || row.state === "at_risk");
  const missingMilestones = countBy(
    cycles.flatMap((cycle) => cycle.milestones),
    (row) => row.missing,
  );
  const lateMilestones = countBy(
    cycles.flatMap((cycle) => cycle.milestones),
    (row) => row.required && Boolean(row.varianceLabel?.includes("late")),
  );

  const summaryItems: ReviewSummaryItem[] = [];
  if (missed > 0) {
    summaryItems.push({
      id: "evidence-missed",
      name: "Evidence missed",
      count: missed,
      label: `${missed} evidence item${missed === 1 ? "" : "s"} missed`,
    });
  }
  if (daySummary.overdue > 0) {
    summaryItems.push({
      id: "evidence-overdue",
      name: "Evidence overdue",
      count: daySummary.overdue,
      label: `${daySummary.overdue} evidence item${daySummary.overdue === 1 ? "" : "s"} overdue`,
    });
  }
  if (daySummary.needsReview > 0) {
    summaryItems.push({
      id: "evidence-review",
      name: "Evidence needs review",
      count: daySummary.needsReview,
      label: `${daySummary.needsReview} evidence item${daySummary.needsReview === 1 ? "" : "s"} need review`,
    });
  }
  if (corrective > 0) {
    summaryItems.push({
      id: "evidence-corrective",
      name: "Corrective actions",
      count: corrective,
      label: `${corrective} completed with corrective action`,
    });
  }
  if (evidenceUnavailable > 0) {
    summaryItems.push({
      id: "evidence-unavailable",
      name: "Evidence unavailable",
      count: evidenceUnavailable,
      label: `${evidenceUnavailable} evidence expectation${evidenceUnavailable === 1 ? "" : "s"} unavailable`,
    });
  }
  const observed = observedCoverageSummary(observedEpisodes);
  if (observed) summaryItems.push(observed);
  if (coverageGaps > 0) {
    summaryItems.push({
      id: "coverage-gaps",
      name: "Coverage gaps",
      count: coverageGaps,
      label: `${coverageGaps} coverage gap${coverageGaps === 1 ? "" : "s"}`,
    });
  }
  if (lateMilestones > 0) {
    const firstLate = cycles
      .flatMap((cycle) => cycle.milestones.map((row) => ({ cycle: cycle.label, row })))
      .find((item) => item.row.required && item.row.varianceLabel?.includes("late"));
    summaryItems.push({
      id: "service-late",
      name: "Late service milestones",
      count: lateMilestones,
      label: firstLate
        ? `${firstLate.row.kindLabel} ${firstLate.row.varianceLabel}`
        : `${lateMilestones} service timing exception${lateMilestones === 1 ? "" : "s"}`,
    });
  }
  if (missingMilestones > 0) {
    summaryItems.push({
      id: "service-missing",
      name: "Service not recorded",
      count: missingMilestones,
      label: `${missingMilestones} service milestone${missingMilestones === 1 ? "" : "s"} not recorded`,
    });
  }
  if (assets.length > 0) {
    summaryItems.push({
      id: "assets",
      name: "Asset impacts",
      count: assets.length,
      label: `${assets.length} asset operational impact${assets.length === 1 ? "" : "s"}`,
    });
  }
  if (menuRows.length > 0) {
    summaryItems.push({
      id: "menu-exceptions",
      name: "Menu exceptions",
      count: menuRows.length,
      label: `${menuRows.length} menu exception${menuRows.length === 1 ? "" : "s"}`,
    });
  }
  if (workOrders && workOrders.distinctCount > 0) {
    summaryItems.push({
      id: "work-orders",
      name: "Work Orders with activity",
      count: workOrders.distinctCount,
      label: workOrderActivityLabel(workOrders),
    });
  }
  summaryItems.push(...preventiveMaintenanceSummary(preventiveMaintenance));

  const unavailableDomains: ReviewSummaryItem[] = [];
  const conflicts = milestoneItems.filter((row) => row.deadlineUncertain).length;
  if (conflicts) {
    unavailableDomains.push({
      id: "service-deadline",
      name: "Service timing incomplete",
      count: conflicts,
      label: "Conflicting adjustments prevent a reliable deadline. Verified actuals are shown.",
    });
  }
  const pushUnavailable = (id: string, domain: string, availability: ReviewDomainAvailability) => {
    if (availability.status !== "unavailable") return;
    unavailableDomains.push({
      id,
      name: `${domain} unavailable`,
      count: 1,
      label: `${domain}: ${unavailableExplanation(availability.reason)}`,
    });
  };
  pushUnavailable("evidence-domain", "Evidence", evidence.availability);
  pushUnavailable("coverage-domain", "Coverage", model.coverage.availability);
  if (
    model.coverage.periodTimingUnavailable ||
    (model.coverage.availability.status === "evaluated" &&
      coverageSlots.some((row) => row.state === "unavailable"))
  ) {
    unavailableDomains.push({
      id: "coverage-timing",
      name: "Coverage timing incomplete",
      count: Math.max(1, coverageSlots.filter((row) => row.state === "unavailable").length),
      label: "A coverage period could not be timed. Those needs are not counted as covered or uncovered.",
    });
  }
  if (model.coverage.unitHistoryUnavailable) {
    unavailableDomains.push({
      id: "coverage-units",
      name: "Coverage unit history incomplete",
      count: 1,
      label: "Unit history is incomplete. Verified room coverage stays.",
    });
  }
  if (model.coverage.assignmentHistoryUnavailable) {
    unavailableDomains.push({
      id: "assignment-history",
      name: "Assignment history incomplete",
      count: 1,
      label: "Assignment history is incomplete, so earlier locations are unverified.",
    });
  }
  if (model.coverage.partialIntervalAmbiguity) {
    unavailableDomains.push({
      id: "coverage-interval",
      name: "Coverage interval incomplete",
      count: 1,
      label: "One department's coverage interval is ambiguous and cannot prove a gap.",
    });
  }
  if (model.coverage.episodeHistoryUnavailable) {
    unavailableDomains.push({
      id: "coverage-episodes",
      name: "Coverage episode history unavailable",
      count: 1,
      label: "Coverage episode history is unavailable. Reconstructed counts stay.",
    });
  }
  pushUnavailable("service-domain", "Service", model.milestones.availability);
  if (model.coverage.periodTimingUnavailable && model.milestones.availability.status === "evaluated") {
    unavailableDomains.push({
      id: "service-partial",
      name: "Service timing incomplete",
      count: 1,
      label: "Service timing is incomplete. Some departments’ service periods could not be loaded.",
    });
  }
  pushUnavailable("menu-domain", "Menu", model.menu.availability);
  if (workOrders?.status === "unavailable" && workOrders.message) {
    unavailableDomains.push({
      id: "work-orders-unavailable",
      name: "Days with incomplete Work Order history",
      count: 1,
      label: workOrders.message,
    });
  }
  unavailableDomains.push(...incompletePreventiveChecks(preventiveMaintenance));
  if (preventiveMaintenance?.status === "unavailable" && preventiveMaintenance.message) {
    unavailableDomains.push({
      id: "preventive-maintenance-unavailable",
      name: "Preventive maintenance unavailable",
      count: 1,
      label: preventiveMaintenance.message,
    });
  }

  const presentedLocations: PresentedLocationRow[] = locations.map((location) => {
    const locationEvidence = evidenceRows.filter((row) => row.spaceId === location.spaceId);
    const locationCoverage = coverageSlots.filter((row) => row.spaceId === location.spaceId);
    const locationAssets = assets.filter((row) => row.spaceId === location.spaceId);
    const locationMenu = menuRows.filter((row) => row.spaceId === location.spaceId);
    const observedHere = observedCoverageSummary(
      (model.coverage.observedEpisodes ?? []).filter((episode) => episode.spaceId === location.spaceId),
    );
    const exceptionCount =
      countBy(locationEvidence, (row) => row.attention) +
      countBy(locationCoverage, (row) => row.attention) +
      locationAssets.length +
      locationMenu.length;
    const notes: string[] = [];
    if (locationEvidence.some((row) => row.state === "unavailable")) {
      notes.push("Historical evidence expectation unavailable");
    }
    if (locationCoverage.some((row) => row.state === "unavailable")) {
      notes.push("Historical coverage expectation unavailable");
    }
    return {
      spaceId: location.spaceId,
      displayLabel: location.displayLabel,
      parentUnitId: location.parentUnitId,
      parentUnitLabel: location.parentUnitLabel,
      contextLabel: null,
      currentLocationHref: location.parentUnitId
        ? `/unit/${location.parentUnitId}?space=${location.spaceId}`
        : null,
      exceptionCount,
      observedDeficiencyCount: observedHere?.count,
      exceptionSummary: observedHere
        ? [
            exceptionCount ? `${exceptionCount} exception${exceptionCount === 1 ? "" : "s"}` : "",
            observedHere.label,
          ].filter(Boolean).join(" · ")
        : exceptionCount === 0
          ? "No exceptions"
          : `${exceptionCount} exception${exceptionCount === 1 ? "" : "s"}`,
      availabilityNotes: notes,
    };
  });

  const hasOtherItems =
    presentedLocations.length > 0 ||
    evidenceRows.length > 0 ||
    coverageSlots.length > 0 ||
    observedEpisodes.length > 0 ||
    cycles.length > 0 ||
    model.presence.scheduled.filter((row) => shiftInRoom(row)).length > 0 ||
    model.presence.exceptions.filter((row) => shiftInRoom(row)).length > 0 ||
    assets.length > 0 ||
    menuRows.length > 0 ||
    unavailableDomains.some((item) =>
      item.id !== "work-orders-unavailable" && !item.id.startsWith("preventive-maintenance-"),
    );
  const hasAnyItem =
    hasOtherItems ||
    workOrderRows.length > 0 ||
    preventiveRows.length > 0 ||
    unavailableDomains.length > 0;
  const preventiveBlocksClear = Boolean(
    preventiveMaintenance &&
      (preventiveMaintenance.status === "unavailable" ||
        preventiveMaintenance.openCount > 0 ||
        preventiveMaintenance.skippedCount > 0),
  );

  return {
    serviceDate: model.serviceDate,
    serviceDateLabel: formatServiceDateLabel(model.serviceDate),
    isToday: Boolean(options?.todayKey && options.todayKey === model.serviceDate),
    facilityLabel: model.facilityLabel,
    departmentId: model.departmentId,
    locationOptions: [...roomChoiceLabels(model.locations)]
      .sort((a, b) => compareLabel(a[1], b[1]))
      .map(([spaceId, displayLabel]) => ({ spaceId, displayLabel })),
    empty: !hasAnyItem,
    emptyWithoutWorkOrders: !hasOtherItems,
    quiet:
      hasAnyItem &&
      summaryItems.every((item) => item.id === "work-orders") &&
      unavailableDomains.length === 0 &&
      !preventiveBlocksClear,
    summaryItems,
    unavailableDomains,
    locations: presentedLocations,
    evidence: {
      availability: evidence.availability,
      unavailableMessage: domainUnavailable(evidence.availability),
      attention: evidenceRows.filter((row) => row.attention),
      scheduled: evidenceRows.filter((row) => row.state === "upcoming" || row.state === "due"),
      completed: evidenceRows.filter(
        (row) => !row.attention && row.state !== "upcoming" && row.state !== "due",
      ),
    },
    coverage: {
      availability: model.coverage.availability,
      unavailableMessage: domainUnavailable(model.coverage.availability),
      slots: coverageSlots,
      assignments,
      assignmentHistoryUnavailable: model.coverage.assignmentHistoryUnavailable === true,
      unitHistoryUnavailable: model.coverage.unitHistoryUnavailable === true,
      periodTimingUnavailable: model.coverage.periodTimingUnavailable === true,
      scheduleReadUnavailable: model.coverage.scheduleReadUnavailable === true,
      assignmentReadUnavailable: model.coverage.assignmentReadUnavailable === true,
      observedEpisodes,
      assignmentEditLimitation: model.coverage.assignmentHistoryUnavailable
        ? "Assignment history is incomplete, so earlier locations are unverified."
        : assignments.some((row) => row.locationChangedDuringEdits)
          ? "Some assignments were edited during this service day. Assigned locations shown are the latest recorded state, not a minute-by-minute history."
          : null,
    },
    presence: {
      scheduled: model.presence.scheduled.filter((row) => shiftInRoom(row)),
      exceptions: model.presence.exceptions.filter((row) => shiftInRoom(row)),
      attendanceClaimed: false,
    },
    service: {
      availability: model.milestones.availability,
      unavailableMessage: domainUnavailable(model.milestones.availability),
      cycles,
    },
    assets: { rows: assets },
    menu: {
      availability: model.menu.availability,
      unavailableMessage: domainUnavailable(model.menu.availability),
      rows: menuRows,
    },
    workOrders,
    preventiveMaintenance,
  };
}

export function presenceExceptionLabel(kind: OperationalReviewDayViewModel["presence"]["exceptions"][number]["kind"]): string {
  switch (kind) {
    case "called_off":
      return "Call-off";
    case "reassigned":
      return "Reassigned";
    default:
      return "Presence exception";
  }
}
