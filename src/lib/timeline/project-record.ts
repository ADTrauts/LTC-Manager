import { productStateLabel } from "@/lib/logs-architecture/due-state";
import type { LogRequirementProductState } from "@/lib/logs-architecture/types";

import type { TimelineEntry, TimelineMode } from "./types";

const CLOSED_RECORD_STATES = new Set<LogRequirementProductState>([
  "COMPLETED",
  "COMPLETED_WITH_EXCEPTION",
]);

const OPEN_RECORD_STATES = new Set<LogRequirementProductState>(["DUE", "OVERDUE", "UPCOMING"]);

/**
 * A saved requirement is finished for the employee.
 * Supervisor review stays on the owner flag and does not reopen the slot.
 */
export function recordExecutionClosed(productState: LogRequirementProductState): boolean {
  return CLOSED_RECORD_STATES.has(productState);
}

/**
 * One Record requirement on the shared Timeline.
 * The occurrence key is the owner's dated requirement key, copied whole.
 * Timing and completion come from the owner. This does not derive a new deadline.
 */
export function projectRecordRequirement(input: {
  requirementKey: string;
  productState: LogRequirementProductState;
  needsSupervisorReview: boolean;
  serviceDate: string;
  mode?: TimelineMode;
  departmentId: string | null;
  placeId: string | null;
  attachmentId: string | null;
  recordId: string | null;
  sourceRevision?: string | null;
  label: string;
  windowStartLocal?: string | null;
  windowEndLocal?: string | null;
  windowStartsAt?: Date | null;
  windowEndsAt?: Date | null;
  recordedAt?: Date | null;
}): TimelineEntry {
  const mode = input.mode ?? "operational";
  const closed = recordExecutionClosed(input.productState);
  const staffOpen = OPEN_RECORD_STATES.has(input.productState);
  const executionOpen = mode !== "forecast" && staffOpen && !closed;
  const effectiveInstant =
    input.windowEndsAt && !Number.isNaN(input.windowEndsAt.getTime()) ? input.windowEndsAt : null;
  return {
    identity: {
      ownerKind: "RECORD_REQUIREMENT",
      occurrenceKey: input.requirementKey,
      occurrenceId: mode === "forecast" ? null : input.recordId,
      serviceDate: input.serviceDate,
      sourceRevision: input.sourceRevision ?? null,
      departmentId: input.departmentId,
      placeId: input.placeId,
      parentRef: input.attachmentId,
    },
    timing: {
      plannedLocal: input.windowStartLocal ?? null,
      adjustedLocal: null,
      effectiveLocal: input.windowEndLocal ?? null,
      actualLocal: null,
      recordedAt: input.recordedAt ?? null,
      effectiveInstant,
    },
    ownerStatus: input.productState,
    ownerStatusLabel: productStateLabel(input.productState),
    factKind: mode === "forecast" ? "forecast" : "established",
    mode,
    executionOpen,
    reviewRequired: input.needsSupervisorReview,
    acceptsCompletion: mode === "operational" && executionOpen,
    label: input.label,
  };
}
