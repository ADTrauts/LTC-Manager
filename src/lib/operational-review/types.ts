/**
 * Derived historical Review model for one facility service day.
 * Not persisted. Not RLS. Not a live Run snapshot.
 */

import type { LogAttachmentForResolve, PublishedCycleForLogs } from "@/lib/canonical-logs/resolve-log-requirements";
import type { LogHistorySubmission } from "@/lib/canonical-logs/expectation-history";
import type { MenuRuntimeCandidateFact, MenuRuntimeItemFact } from "@/lib/menu-runtime";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import type {
  CoverageAssignmentActual,
  CoverageExpectationStatus,
  CoveragePlanLifecycle,
  CoverageTemplateVersionRow,
} from "@/lib/scheduling/coverage-expectations";

export type ReviewDomainStatus = "evaluated" | "unavailable";

export type ReviewUnavailableReason =
  | "no_historical_ot_version"
  | "attachment_history_not_reliable"
  | "legacy_only_date"
  | "coverage_interval_ambiguous"
  | "coverage_source_unavailable"
  | "unsupported_work_history"
  | "historical_catalog_unresolvable"
  | "no_historical_cycle_version"
  | "key_point_history_unavailable"
  | "unsupported_menu_history"
  | "records_source_unavailable";

export type ReviewDomainAvailability = {
  status: ReviewDomainStatus;
  reason: ReviewUnavailableReason | null;
};

export type ReviewEvidenceState =
  | "completed"
  | "not_complete"
  | "completed_with_corrective_action"
  | "needs_review"
  | "overdue"
  | "waived"
  | "upcoming"
  | "due"
  | "needs_setup"
  | "unavailable"
  | "not_required";

export type ReviewCoverageState =
  | "covered"
  | "at_risk"
  | "uncovered"
  | "not_confirmed"
  | "not_yet_assigned"
  | "unavailable";

export type ReviewLocationEntry = {
  responsibleDepartmentIds?: string[];
  spaceId: string;
  parentUnitId: string | null;
  parentUnitLabel: string | null;
  /** Current SPACE display name. Not historically immutable. */
  displayLabel: string;
  displayLabelIsHistorical: false;
};

export type ReviewEvidenceOccurrence = {
  /** Display only. A scoped equipment name does not assign this check to a room. */
  equipmentLabel?: string;
  /** The form across assignments. formLabel may be an assignment-specific name. */
  catalogLabel?: string;
  formLabel?: string;
  spaceId: string | null;
  parentUnitId: string | null;
  departmentId?: string | null;
  requirementKey: string;
  attachmentId: string;
  attachmentStableKey: string;
  catalogStableKey: string;
  catalogVersion: number;
  slotLabel: string;
  cycleStableKey: string | null;
  windowStartLocal: string | null;
  windowEndLocal: string | null;
  expected: true;
  state: ReviewEvidenceState;
  recordId: string | null;
  occurredAt: string | null;
  recordedAt: string | null;
  operationalDateKey: string;
  inspection?: {
    percentage: number | null;
    outcome: "PASS" | "PASS_WITH_EXCEPTIONS" | "FAIL" | null;
    criticalFailureCount: number;
    exceptionCount: number;
  } | null;
};

export type ReviewCoverageSlot = {
  spaceId: string | null;
  departmentId?: string;
  roleKey: string;
  roleLabel: string;
  requiredCount: number;
  filledCount: number;
  state: ReviewCoverageState;
  templateId: string;
  templateStableKey: string;
  templateVersion: number;
  cycleStableKey: string | null;
  cycleLabel: string | null;
  fillingAssignmentIds: string[];
  sourceItemIds?: string[];
  occurrenceKey?: string | null;
  placeLabel?: string | null;
};

export type ReviewCycleVersion = {
  id: string;
  stableKey: string;
  version: number;
  label: string;
  startLocal: string | null;
  endLocal: string | null;
  expectedMilestones: string[];
  spaceIds: string[];
};

export type ReviewMilestoneItem = {
  kind: "SERVERY_READY" | "MEAL_SERVICE_STARTED" | "KEY_TIME";
  cycleId?: string;
  cycleStableKey: string;
  cycleVersion: number;
  cycleLabel: string;
  expectedTimeLocal: string | null;
  spaceId: string | null;
  unitId: string | null;
  actualOccurredAt: string | null;
  actualRecordedAt: string | null;
  actualLocal?: string | null;
  pending?: boolean;
  deadlineUncertain?: boolean;
  planOnly?: boolean;
  /** Omitted means a required service milestone. */
  required?: boolean;
  occurrenceKey?: string | null;
};

export type ReviewScheduledPresence = {
  scheduleEntryId: string;
  employeeId: string;
  employeeDisplayName: string;
  unitId: string | null;
  departmentId: string | null;
  shift: string | null;
  plannedStart?: string | null;
  plannedEnd?: string | null;
};

export type ReviewPresenceException = {
  overrideId: string;
  employeeId: string;
  employeeDisplayName: string;
  departmentId?: string | null;
  kind: "called_off" | "reassigned" | "presence_exception";
  reason: string;
  oldUnitId: string | null;
  newUnitId: string | null;
  plannedStart?: string | null;
  plannedEnd?: string | null;
};

export type ReviewAssignmentActual = {
  id: string;
  roleKey: string;
  status: string;
  departmentId?: string | null;
  employeeId: string | null;
  employeeDisplayName: string | null;
  unitId: string | null;
  coveredSpaceIds: string[];
  startsAt: string | null;
  endsAt: string | null;
  hasCallDown: boolean;
  locationChangedDuringEdits: boolean;
};

export type ReviewAssetImpact = {
  issueId: string;
  spaceId: string | null;
  operationalImpact: "SERVICE_AT_RISK" | "EQUIPMENT_UNAVAILABLE";
  observedAt: string;
};

export type ReviewWorkOrderEventKind = "requested" | "cancelled" | "completed" | "status_observed";

/** One recorded Work Order event. The occurrence key stays `work-order:{Repair.id}`. */
export type ReviewWorkOrderEvent = {
  id: string;
  occurrenceKey: string;
  repairId: string;
  repairCode: string;
  title: string;
  spaceId: string | null;
  unitId: string | null;
  serviceDate: string;
  kind: ReviewWorkOrderEventKind;
  observedStatus?: string | null;
  at: string;
  /** Owner read. A requester keeps status without the repair link or internal note. */
  ownerDetail: boolean;
  detail: string | null;
  pmOccurrenceId: string | null;
  /** Set when the stored repair has no responsible department. */
  attribution: string | null;
};

/** Where the governing repair snapshot places the obligation. */
export type ReviewPreventiveMaintenancePlacement = "room" | "unit" | "unplaced";

/**
 * One stored Preventive Maintenance obligation on its scheduled civil date.
 * The occurrence key stays `pm:{PreventiveMaintenanceOccurrence.id}`.
 */
export type ReviewPreventiveMaintenanceRow = {
  /** Internal owner key for partitioning the interval before presentation. */
  departmentId?: string;
  occurrenceKey: string;
  serviceDate: string;
  label: string;
  ownerStatus: string;
  calendarBand: string;
  spaceId: string | null;
  placement: ReviewPreventiveMaintenancePlacement;
  /** Facility-local outcome instant, only when it belongs to the stored state and the review clock. */
  outcomeAt: string | null;
  skipReason: string | null;
  disclosure: string | null;
  /** Governing repair, and only when that repair's owner authorized the link. */
  repairId: string | null;
};

export type ReviewPreventiveMaintenance = {
  status: "evaluated" | "unavailable" | "withheld";
  message: string | null;
  limitation: string | null;
  rows: ReviewPreventiveMaintenanceRow[];
};

export type ReviewWorkOrderActivity = {
  status: "evaluated" | "unavailable" | "withheld";
  message: string | null;
  limitation: string | null;
  events: ReviewWorkOrderEvent[];
  conflicts?: { serviceDate: string; spaceId: string | null }[];
};

export type ReviewMenuFindingCode =
  | "MENU_NOT_CONFIGURED"
  | "MENU_CONTENT_MISSING"
  | "MENU_ROTATION_UNCONFIGURED"
  | "MENU_PERIOD_MAPPING_BROKEN"
  | "MENU_MULTIPLE_CONFIGURED";

export type ReviewMenuFinding = {
  code: ReviewMenuFindingCode;
  serviceDateKey: string;
  departmentId: string;
  spaceId: string | null;
  unitId: string | null;
  cycleStableKey: string;
  cycleLabel: string;
  menuId: string | null;
  menuName: string | null;
  peerMenuNames: string[];
  weekNumber: number | null;
  dayIndex: number | null;
};

export type OperationalReviewDayViewModel = {
  facilityId: string;
  facilityLabel: string;
  departmentId: string | null;
  departmentIds: string[];
  serviceDate: string;
  timezone: string;
  locations: ReviewLocationEntry[];
  evidence: {
    availability: ReviewDomainAvailability;
    occurrences: ReviewEvidenceOccurrence[];
  };
  coverage: {
    availability: ReviewDomainAvailability;
    slots: ReviewCoverageSlot[];
    assignments: ReviewAssignmentActual[];
    observedEpisodes?: ReviewObservedCoverage[];
    /** One department's interval is ambiguous. Its rows are omitted and do not prove a gap. */
    partialIntervalAmbiguity?: boolean;
    assignmentHistoryUnavailable?: boolean;
    episodeHistoryUnavailable?: boolean;
    unitHistoryUnavailable?: boolean;
    periodTimingUnavailable?: boolean;
    scheduleReadUnavailable?: boolean;
    assignmentReadUnavailable?: boolean;
  };
  cycles: {
    availability: ReviewDomainAvailability;
    versions: ReviewCycleVersion[];
  };
  milestones: {
    availability: ReviewDomainAvailability;
    items: ReviewMilestoneItem[];
  };
  presence: {
    scheduled: ReviewScheduledPresence[];
    exceptions: ReviewPresenceException[];
    attendanceClaimed: false;
  };
  work: {
    availability: ReviewDomainAvailability;
  };
  assets: {
    availability: ReviewDomainAvailability;
    impacts: ReviewAssetImpact[];
  };
  /** Absent on cached and partner reads. Private repair facts stay off the shared day cache. */
  workOrders?: ReviewWorkOrderActivity;
  /** Absent on cached and partner reads. Private Preventive Maintenance facts stay off the shared day cache. */
  preventiveMaintenance?: ReviewPreventiveMaintenance;
  menu: {
    availability: ReviewDomainAvailability;
    findings: ReviewMenuFinding[];
  };
};

export type OperationalReviewRangeTotals = {
  evidenceExpected: number;
  evidenceCompleted: number;
  evidenceMissed: number;
  evidenceOverdue: number;
  evidenceWaived: number;
  evidenceUpcoming: number;
  evidenceNeedsReview: number;
  evidenceCorrective: number;
  evidenceUnavailableOccurrences: number;
  evidenceUnavailableDays: number;
  evidenceEvaluatedDays: number;
  coverageExpectedSlots: number;
  coverageCovered: number;
  coverageAtRisk: number;
  coverageUncovered: number;
  coverageUnavailableSlots: number;
  coverageUnavailableDays: number;
  coverageEvaluatedDays: number;
  serviceExpected: number;
  serviceRecorded: number;
  serviceNotRecorded: number;
  serviceLate: number;
  serviceUnavailableDays: number;
  serviceEvaluatedDays: number;
  assetImpacts: number;
  assetImpactDays: number;
  scheduledPresence: number;
  presenceExceptions: number;
  menuFindings: number;
  menuEvaluatedDays: number;
  menuUnavailableDays: number;
};

export type OperationalReviewRangeViewModel = {
  facilityId: string;
  facilityLabel: string;
  departmentId: string | null;
  timezone: string;
  startServiceDate: string;
  endServiceDate: string;
  dayCount: number;
  todayKey: string;
  days: OperationalReviewDayViewModel[];
  totals: OperationalReviewRangeTotals;
};

export type ReviewSpaceFact = {
  spaceId: string;
  displayLabel: string;
  parentUnitId: string | null;
  parentUnitLabel: string | null;
  unitType?: string | null;
  /** Omitted when the read did not carry responsibility. An empty list is authoritative. */
  responsibleDepartmentIds?: string[];
};

export type ReviewAttachmentSegmentFact = LogAttachmentForResolve & {
  updatedAt: Date;
  createdAt: Date;
};

export type ReviewWaiverFact = {
  departmentId?: string;
  logAttachmentId?: string | null;
  requirementKey: string;
  operationalDateKey: string;
  reason: string;
};

export type ReviewEvidenceRecordFact = LogHistorySubmission & {
  departmentId?: string | null;
  logAttachmentId: string | null;
  attachmentStableKey: string | null;
  catalogStableKey: string | null;
  spaceId: string | null;
  unitId: string | null;
  occurredAt: Date;
  recordedAt: Date;
  inspection?: {
    percentage: number | null;
    outcome: "PASS" | "PASS_WITH_EXCEPTIONS" | "FAIL" | null;
    criticalFailureCount: number;
    exceptionCount: number;
  } | null;
};

export type ReviewCoverageTemplateFact = CoverageTemplateVersionRow & {
  departmentId?: string;
};

export type ReviewAssignmentFact = CoverageAssignmentActual & {
  departmentId: string;
  employeeId: string | null;
  locationChangedDuringEdits: boolean;
};

export type ReviewPlanFact = {
  departmentId: string;
  status: string;
};

export type ReviewCycleFact = OperationalCycleDefinition & {
  departmentId?: string;
};

export type ReviewServeryMilestoneActual = {
  unitId: string;
  mealType: string;
  milestone: "READY" | "SERVICE_STARTED";
  occurredAt: Date;
  recordedAt: Date | null;
};

export type ReviewKeyTimeActual = {
  spaceId: string | null;
  cycleId?: string;
  departmentId?: string;
  cycleStableKey: string;
  cycleVersion: number;
  cycleLabel: string;
  configuredDueLocal: string;
  adjustedDueLocal: string | null;
  completedAt: Date | null;
  occurredAt?: Date | null;
  recordedAt?: Date | null;
  actualLocal?: string | null;
  pending?: boolean;
  deadlineUncertain?: boolean;
  required?: boolean;
  occurrenceKey?: string | null;
  evidenceKind?: "obligation" | "plan_only" | "actual_only";
};

export type ReviewScheduleFact = {
  id: string;
  employeeId: string;
  employeeDisplayName: string;
  unitId: string | null;
  departmentId: string | null;
  shift: string | null;
  plannedStart?: string | null;
  plannedEnd?: string | null;
};

export type ReviewOverrideFact = {
  id: string;
  employeeId: string;
  employeeDisplayName: string;
  departmentId?: string | null;
  reason: string;
  oldUnitId: string | null;
  newUnitId: string;
  /** Set from the Shift's calledOffAt fact, independent of the free-text reason. */
  recordedCallOff?: boolean;
  plannedStart?: string | null;
  plannedEnd?: string | null;
};

export type ReviewCallOffFact = {
  id: string;
  employeeId: string;
  departmentId: string | null;
  serviceDateKey: string;
  plannedStart: string | null;
  plannedEnd: string | null;
};

export type ReviewCoverageEpisodeFact = {
  id: string;
  departmentId: string;
  spaceId: string;
  responsibility: string;
  cycleStableKey: string;
  serviceDateKey: string;
  closeReason: "RESTORED" | "SERVICE_WINDOW_ENDED" | "REQUIREMENT_REMOVED" | null;
  openingState: string;
};

export type ReviewObservedCoverage = {
  id: string;
  departmentId: string;
  spaceId: string;
  closeReason: ReviewCoverageEpisodeFact["closeReason"];
  note: string;
};

export type ReviewChildlessUnit = {
  id: string;
  name: string;
  unitType: string | null;
  responsibleDepartmentIds?: string[];
};

export type ReviewAssetImpactFact = {
  issueId: string;
  spaceId: string | null;
  operationalImpact: "SERVICE_AT_RISK" | "EQUIPMENT_UNAVAILABLE";
  observedAt: Date;
};

export type OperationalReviewDayFacts = {
  facilityId: string;
  facilityLabel: string;
  departmentId: string | null;
  departmentIds: string[];
  serviceDate: string;
  timezone: string;
  now: Date;
  todayKey: string;
  spaces: ReviewSpaceFact[];
  attachmentSegments: ReviewAttachmentSegmentFact[];
  evidenceRecords: ReviewEvidenceRecordFact[];
  /** The evidence query failed. Do not invent misses from an empty result. */
  recordsSourceUnavailable?: boolean;
  /** Sparse administrative excuses. Evidence on the same requirement wins. */
  waivers?: ReviewWaiverFact[];
  coverageTemplates: ReviewCoverageTemplateFact[];
  /** Previous, current, and next service dates. Presence lists stay on the viewed day. */
  coverageCallOffs?: ReviewCallOffFact[];
  coverageEpisodes?: ReviewCoverageEpisodeFact[];
  /** A template, plan, assignment, or shift read failed. Do not infer a coverage result. */
  coverageSourcesUnavailable?: boolean;
  assignmentHistoryUnavailable?: boolean;
  episodeHistoryUnavailable?: boolean;
  /** The Unit read failed. Room facts stay. Do not invent a Unit result. */
  unitHistoryUnavailable?: boolean;
  /** Affected departments on this service date only. */
  logCycleFailures?: string[];
  /** Some period reads failed. Cycles from successful reads remain usable. */
  periodTimingUnavailable?: boolean;
  scheduleReadUnavailable?: boolean;
  assignmentReadUnavailable?: boolean;
  /** Units with no responsible child room. They are not synthetic rooms. */
  childlessUnits?: ReviewChildlessUnit[];
  /** Every loaded Unit, including those with responsible rooms. */
  units?: ReviewChildlessUnit[];
  assignments: ReviewAssignmentFact[];
  plans: ReviewPlanFact[];
  cycles: ReviewCycleFact[];
  publishedCyclesForLogs: Array<PublishedCycleForLogs & { departmentId?: string }>;
  serveryMilestoneActuals: ReviewServeryMilestoneActual[];
  keyTimeActuals: ReviewKeyTimeActual[];
  /** Set when Key Points were reconstructed from the governing definition. */
  keyPointHistory?: "reconstructed" | "unavailable";
  scheduledPresence: ReviewScheduleFact[];
  presenceExceptions: ReviewOverrideFact[];
  assetImpacts: ReviewAssetImpactFact[];
  /** Loader-only signal: legacy LogSubmission rows exist for this date. */
  legacySubmissionPresent: boolean;
  coverageStatusByDepartment?: Record<
    string,
    { status: "evaluated" | "unavailable"; reason: ReviewUnavailableReason | null }
  >;
  /** Departments whose Product offers Menus. Empty on past dates. */
  menuDepartmentIds?: string[];
  /** ACTIVE Menu applicability facts for today only. */
  menuCandidates?: MenuRuntimeCandidateFact[];
  /** MenuItems for those ACTIVE Menus. Loaded once, not per context. */
  menuItems?: MenuRuntimeItemFact[];
};

export type CoverageExpectationStatusForReview = CoverageExpectationStatus;
export type CoveragePlanLifecycleForReview = CoveragePlanLifecycle;
