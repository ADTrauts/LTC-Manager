/**
 * Shared Timeline projection.
 *
 * Reads Operational Time and owner facts. Stores nothing, authorizes nothing,
 * and does not replace a domain's completion or recurrence rules.
 */

export type TimelineMode = "forecast" | "operational" | "historical";

export type TimelineAvailability = "evaluated" | "unavailable" | "unauthorized";

export type TimelineOwnerKind =
  | "OPERATING_RHYTHM_KEY_POINT"
  | "OPERATING_RHYTHM_PERIOD"
  | "RECORD_REQUIREMENT"
  | "WORK_ORDER"
  | "PREVENTIVE_MAINTENANCE"
  | "COVERAGE_NEED"
  | "ASSIGNMENT"
  | "SHIFT";

export type TimelineFactKind = "forecast" | "established";

export type TimelineOccurrenceIdentity = {
  ownerKind: TimelineOwnerKind;
  /** Stable across Calendar, Run, Dashboard, and Job Flow for one owner occurrence. */
  occurrenceKey: string;
  /** Owner row that can accept a write. Null on a forecast. */
  occurrenceId: string | null;
  serviceDate: string;
  sourceRevision: string | null;
  departmentId: string | null;
  placeId: string | null;
  parentRef: string | null;
};

export type TimelineTiming = {
  plannedLocal: string | null;
  adjustedLocal: string | null;
  effectiveLocal: string | null;
  actualLocal: string | null;
  recordedAt: Date | null;
  /** Instant of the effective local time on the service date. Null when the owner supplied no time. */
  effectiveInstant: Date | null;
};

export type TimelineEntry = {
  identity: TimelineOccurrenceIdentity;
  timing: TimelineTiming;
  ownerStatus: string;
  /** Owner status sentence. A future point does not reuse an overdue sentence. */
  ownerStatusLabel: string;
  factKind: TimelineFactKind;
  mode: TimelineMode;
  /** Still in the employee's execution queue. A late completion is closed. */
  executionOpen: boolean;
  /** Late completion stays available to supervisor review. */
  reviewRequired: boolean;
  /** False for a forecast and for a closed required Key Point. */
  acceptsCompletion: boolean;
  label: string;
};

export type TimelineScope<T> = {
  availability: TimelineAvailability;
  entries: readonly T[];
  /** True only when the scope was evaluated and contains no facts. */
  isEmpty: boolean;
};
