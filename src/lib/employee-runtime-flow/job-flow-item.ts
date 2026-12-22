/**
 * Phase 2C-2A/2B — canonical Job Flow item contract.
 *
 * Job Flow is a composition of owner-referenced facts. It does not persist
 * items, invent overdue state, or replace domain lifecycles. Compatibility Work
 * is an explicit transitional owner kind until later phases remove it.
 */

import type { EvidenceRequirement } from "@/lib/operational-evidence/types";
import {
  compareTimelineActionOrder,
  establishedKeyPointOccurrenceKey,
  isKeyPointExecutionClosed,
  keyPointReviewRequired,
  projectRecordRequirement,
  projectWorkOrder,
  workOrderOccurrenceKey,
  workOrderPriorityRank,
  type ProjectedWorkOrder,
  type TimelineEntry,
} from "@/lib/timeline";

import type {
  EmployeeRuntimeEvidenceItem,
  EmployeeRuntimeMilestone,
} from "./types";

/** Source domains that may contribute composed Job Flow rows. */
export type JobFlowOwnerKind =
  | "OPERATING_RHYTHM_KEY_POINT"
  | "RECORD_REQUIREMENT"
  | "WORK_ORDER"
  | "PREVENTIVE_MAINTENANCE"
  | "ASSIGNMENT_EXCEPTION"
;

/**
 * Owner-derived presentation band. Domains map their own states into this
 * band; Job Flow must not invent overdue when the owner did not.
 */
export type JobFlowItemAttention =
  | "needs_attention"
  | "due_now"
  | "upcoming"
  | "completed"
  | "informational"
  | "not_applicable";

export type JobFlowItemPlace = {
  unitId: string | null;
  spaceId: string | null;
  assetId: string | null;
};

export type JobFlowItemTime = {
  /** Facility-local or absolute window start from the owning domain. */
  windowStartsAt: Date | null;
  windowEndsAt: Date | null;
  dueAt: Date | null;
  /** Owner-supplied civil clock hints (optional; overnight-safe when instants set). */
  windowStartLocal: string | null;
  windowEndLocal: string | null;
};

/**
 * One composed row. `ownerId` is meaningful only within `ownerKind`.
 * No Job-Flow-local lifecycle store — state comes from the owner.
 */
export type JobFlowItem = {
  ownerKind: JobFlowOwnerKind;
  ownerId: string;
  place: JobFlowItemPlace;
  time: JobFlowItemTime;
  /** Opaque owner state token (e.g. Record productState or Work Order status). */
  ownerState: string;
  attention: JobFlowItemAttention;
  label: string;
  href: string | null;
  /** Lower is more urgent. Absent shares the routine rank at selection time. */
  domainPriorityRank?: number | null;
  /** Shared Timeline occurrence key when the owner has one. */
  occurrenceKey?: string;

  /** Late completion stays reviewable after execution closes. */
  reviewRequired?: boolean;
  /**
   * Key Point completion offer from the Timeline entry.
   * Absent means the owner did not say. NONE is false and is not employee work.
   */
  acceptsCompletion?: boolean;
};

/** Assigned Plant Repair row already scoped by the loader (fail-closed). */
export type JobFlowWorkOrderSource = {
  id: string;
  repairCode: string;
  title: string;
  status: string;
  dueAt: Date | null;
  unitId: string;
  spaceId: string | null;
  assetId: string | null;
  /** When set, this WO is the actionable owner for that PM occurrence. */
  pmOccurrenceId: string | null;
  workOrderKind: string;
  /** Stored Repair priority. Absent shares the routine rank. */
  priority?: string | null;
  /** Owner response requirement. It does not change the deadline band. */
  responseRequirement?: string | null;
  /** Terminal instant. Cancellation uses the same owner field as completion, with status CANCELLED. */
  completedAt?: Date | null;
  responsibleDepartmentId?: string | null;
  /** The employee the repair assigns. This is not a daily Assignment. */
  assignedEmployeeId?: string | null;
};

export type JobFlowAssignmentExceptionSource = {
  id: string;
  kind: "CALL_OFF" | "ASSIGNMENT_REVISION";
  label: string;
  ownerState: string;
  unitId: string | null;
  href: string | null;
};

/** Pre-WO PM occurrence. Intentionally unused while WO is the execution owner. */
export type JobFlowPreventiveMaintenanceSource = {
  id: string;
  label: string;
  status: string;
  unitId: string | null;
  spaceId: string | null;
  assetId: string | null;
  /** When a WO already exists for this occurrence, omit the PM item. */
  activeWorkOrderId: string | null;
  dueAt: Date | null;
};

function emptyTime(): JobFlowItemTime {
  return {
    windowStartsAt: null,
    windowEndsAt: null,
    dueAt: null,
    windowStartLocal: null,
    windowEndLocal: null,
  };
}

const ATTENTION_ORDER: Record<JobFlowItemAttention, number> = {
  needs_attention: 0,
  due_now: 1,
  upcoming: 2,
  informational: 3,
  completed: 4,
  not_applicable: 5,
};

function recordAttention(entry: TimelineEntry): JobFlowItemAttention {
  if (!entry.executionOpen) {
    if (entry.ownerStatus === "COMPLETED" || entry.ownerStatus === "COMPLETED_WITH_EXCEPTION") {
      return "completed";
    }
    if (entry.ownerStatus === "NOT_APPLICABLE" || entry.ownerStatus === "NEEDS_SETUP") {
      return "not_applicable";
    }
    return "informational";
  }
  if (entry.ownerStatus === "OVERDUE" || entry.reviewRequired) return "needs_attention";
  if (entry.ownerStatus === "DUE") return "due_now";
  if (entry.ownerStatus === "UPCOMING") return "upcoming";
  return "informational";
}

/** Harbor / canonical Records projection already on the flow. */
export function jobFlowItemFromHarborEvidence(row: EmployeeRuntimeEvidenceItem): JobFlowItem {
  const entry = projectRecordRequirement({
    requirementKey: row.requirementKey,
    productState: row.productState,
    needsSupervisorReview: row.reviewRequired ?? false,
    serviceDate: "",
    mode: row.timelineMode ?? "operational",
    departmentId: null,
    placeId: row.spaceId,
    attachmentId: row.attachmentId,
    recordId: row.recordId,
    label: row.displayName,
    windowStartLocal: row.window.start,
    windowEndLocal: row.window.end,
    windowStartsAt: row.window.startsAt ?? null,
    windowEndsAt: row.window.endsAt ?? null,
  });
  const acceptsCompletion = row.acceptsCompletion ?? entry.acceptsCompletion;
  return {
    ownerKind: "RECORD_REQUIREMENT",
    ownerId: entry.identity.occurrenceKey,
    place: {
      unitId: null,
      spaceId: row.spaceId,
      assetId: null,
    },
    time: {
      windowStartsAt: row.window.startsAt ?? null,
      windowEndsAt: row.window.endsAt ?? null,
      dueAt: entry.timing.effectiveInstant ?? row.window.startsAt ?? null,
      windowStartLocal: row.window.start,
      windowEndLocal: row.window.end,
    },
    ownerState: row.productState,
    attention: recordAttention(entry),
    label: row.displayName,
    href: row.href,
    reviewRequired: row.reviewRequired ?? entry.reviewRequired,
    acceptsCompletion,
  };
}

export function jobFlowItemsFromHarborEvidence(
  rows: readonly EmployeeRuntimeEvidenceItem[],
): JobFlowItem[] {
  return rows.map(jobFlowItemFromHarborEvidence);
}

function templateRecordAcceptsCompletion(state: EvidenceRequirement["state"]): boolean {
  return (
    state !== "COMPLETED" &&
    state !== "COMPLETED_WITH_CORRECTIVE_ACTION" &&
    state !== "NOT_APPLICABLE" &&
    state !== "NOT_CONFIGURED"
  );
}

function templateEvidenceAttention(row: EvidenceRequirement): JobFlowItemAttention {
  if (row.state === "NOT_CONFIRMED" || row.state === "NEEDS_REVIEW" || row.state === "CONFLICT_REVIEW") {
    return "needs_attention";
  }
  if (row.state === "DUE" || row.state === "SAVED_ON_THIS_TABLET" || row.state === "SYNCHRONIZING") {
    return "due_now";
  }
  if (row.state === "UPCOMING") return "upcoming";
  if (row.state === "COMPLETED" || row.state === "COMPLETED_WITH_CORRECTIVE_ACTION") {
    return "completed";
  }
  if (row.state === "NOT_APPLICABLE" || row.state === "NOT_CONFIGURED") return "not_applicable";
  return "informational";
}

/** Legacy template evidence path (when canonical logs are off). */
export function jobFlowItemFromTemplateEvidence(row: EvidenceRequirement): JobFlowItem {
  return {
    ownerKind: "RECORD_REQUIREMENT",
    ownerId: row.requirementKey,
    place: {
      unitId: row.unitId,
      spaceId: row.spaceId,
      assetId: row.assetId ?? null,
    },
    time: {
      windowStartsAt: row.windowStartsAt,
      windowEndsAt: row.windowEndsAt,
      dueAt: row.windowEndsAt,
      windowStartLocal: row.windowStartLocal,
      windowEndLocal: row.windowEndLocal,
    },
    ownerState: row.state,
    attention: templateEvidenceAttention(row),
    label: row.templateName,
    href: null,
    acceptsCompletion: templateRecordAcceptsCompletion(row.state),
  };
}

export function jobFlowItemsFromTemplateEvidence(
  rows: readonly EvidenceRequirement[],
): JobFlowItem[] {
  return rows.map(jobFlowItemFromTemplateEvidence);
}

function milestoneAttention(statusKey: string): JobFlowItemAttention {
  if (isKeyPointExecutionClosed(statusKey)) return "completed";
  switch (statusKey) {
    case "overdue":
      return "needs_attention";
    case "due":
    case "not_recorded":
      return "due_now";
    case "upcoming":
    case "adjusted":
      return "upcoming";
    default:
      return "informational";
  }
}

function milestoneOwnerId(row: EmployeeRuntimeMilestone): string {
  const cycleKey = row.cycleStableKey?.trim() || "legacy";
  if (row.expectationId && row.serviceDate) {
    return establishedKeyPointOccurrenceKey({
      serviceDate: row.serviceDate,
      expectationId: row.expectationId,
    });
  }
  if (row.serviceDate) return `${row.serviceDate}:${row.spaceId}:${cycleKey}:${row.kind}`;
  return `${row.spaceId}:${cycleKey}:${row.kind}`;
}

/**
 * Stable Key Point identity uses place + cycle + kind — not transient status.
 * Owner state / attention still reflect the domain statusKey.
 */
export function jobFlowItemFromMilestone(row: EmployeeRuntimeMilestone): JobFlowItem {
  return {
    ownerKind: "OPERATING_RHYTHM_KEY_POINT",
    ownerId: milestoneOwnerId(row),
    place: {
      unitId: null,
      spaceId: row.spaceId,
      assetId: null,
    },
    time: {
      windowStartsAt: row.effectiveAt ?? null,
      windowEndsAt: null,
      dueAt: row.effectiveAt ?? null,
      windowStartLocal: row.expectedLocal ?? row.adjustedLocal ?? null,
      windowEndLocal: null,
    },
    ownerState: row.statusKey,
    attention: milestoneAttention(row.statusKey),
    label: row.label,
    href: row.href ?? null,
    reviewRequired: keyPointReviewRequired(row.statusKey),
    acceptsCompletion: row.acceptsCompletion,
  };
}

export function jobFlowItemsFromMilestones(
  rows: readonly EmployeeRuntimeMilestone[],
): JobFlowItem[] {
  return rows.map(jobFlowItemFromMilestone);
}

function attentionFromProjected(projected: ProjectedWorkOrder, evaluated: boolean): JobFlowItemAttention {
  const status = projected.entry.ownerStatus;
  if (status === "COMPLETED") return "completed";
  if (status === "CANCELLED") return "not_applicable";
  if (status === "ON_HOLD" || status === "WAITING_ON_VENDOR") return "informational";
  if (!projected.entry.executionOpen) return "informational";
  if (!evaluated || !projected.dueAt) return "upcoming";
  return projected.dueState === "OVERDUE" ? "needs_attention" : "upcoming";
}

export function jobFlowItemFromWorkOrder(
  row: JobFlowWorkOrderSource,
  evaluatedAt: Date | null = null,
  timeZone?: string | null,
): JobFlowItem {
  const projected = projectWorkOrder({
    id: row.id,
    status: row.status,
    dueAt: row.dueAt,
    now: evaluatedAt ?? new Date(0),
    timeZone,
    departmentId: row.responsibleDepartmentId ?? null,
    unitId: row.unitId,
    spaceId: row.spaceId,
    assetId: row.assetId,
    assignedEmployeeId: row.assignedEmployeeId ?? null,
    priority: row.priority,
    responseRequirement: row.responseRequirement,
    pmOccurrenceId: row.pmOccurrenceId,
    label: row.title.trim() || row.repairCode,
    completedAt: row.status === "COMPLETED" ? row.completedAt ?? null : null,
    cancelledAt: row.status === "CANCELLED" ? row.completedAt ?? null : null,
  });
  return {
    ownerKind: "WORK_ORDER",
    ownerId: row.id,
    occurrenceKey: projected.entry.identity.occurrenceKey || workOrderOccurrenceKey(row.id),
    place: {
      unitId: row.unitId,
      spaceId: row.spaceId,
      assetId: row.assetId,
    },
    time: {
      windowStartsAt: null,
      windowEndsAt: null,
      dueAt: projected.dueAt,
      windowStartLocal: null,
      windowEndLocal: null,
    },
    ownerState: row.pmOccurrenceId
      ? `${row.status}:pm:${row.pmOccurrenceId}`
      : row.status,
    attention: attentionFromProjected(projected, evaluatedAt != null),
    label: projected.entry.label,
    href: `/repairs/${row.id}`,
    domainPriorityRank: workOrderPriorityRank(row.priority),
    acceptsCompletion: projected.entry.acceptsCompletion,
  };
}

export function jobFlowItemsFromWorkOrders(
  rows: readonly JobFlowWorkOrderSource[],
  evaluatedAt: Date | null = null,
  timeZone?: string | null,
): JobFlowItem[] {
  return rows.map((row) => jobFlowItemFromWorkOrder(row, evaluatedAt, timeZone));
}

/**
 * PM occurrence items only when no active Work Order owns execution.
 * Loaders currently pass [] — PM-generated WOs appear solely as WORK_ORDER.
 */
export function jobFlowItemFromPreventiveMaintenance(
  row: JobFlowPreventiveMaintenanceSource,
): JobFlowItem | null {
  if (row.activeWorkOrderId) return null;
  return {
    ownerKind: "PREVENTIVE_MAINTENANCE",
    ownerId: row.id,
    place: {
      unitId: row.unitId,
      spaceId: row.spaceId,
      assetId: row.assetId,
    },
    time: {
      windowStartsAt: null,
      windowEndsAt: null,
      dueAt: row.dueAt,
      windowStartLocal: null,
      windowEndLocal: null,
    },
    ownerState: row.status,
    attention: row.status === "COMPLETED" || row.status === "SKIPPED" ? "completed" : "informational",
    label: row.label,
    href: `/preventive-maintenance/${row.id}`,
  };
}

export function jobFlowItemsFromPreventiveMaintenance(
  rows: readonly JobFlowPreventiveMaintenanceSource[],
): JobFlowItem[] {
  const items: JobFlowItem[] = [];
  for (const row of rows) {
    const item = jobFlowItemFromPreventiveMaintenance(row);
    if (item) items.push(item);
  }
  return items;
}

export function jobFlowItemFromAssignmentException(
  row: JobFlowAssignmentExceptionSource,
): JobFlowItem {
  return {
    ownerKind: "ASSIGNMENT_EXCEPTION",
    ownerId: row.id,
    place: {
      unitId: row.unitId,
      spaceId: null,
      assetId: null,
    },
    time: emptyTime(),
    ownerState: row.ownerState,
    attention: row.kind === "CALL_OFF" ? "needs_attention" : "informational",
    label: row.label,
    href: row.href,
  };
}

export function jobFlowItemsFromAssignmentExceptions(
  rows: readonly JobFlowAssignmentExceptionSource[],
): JobFlowItem[] {
  return rows.map(jobFlowItemFromAssignmentException);
}

/** Stable owner identity — first wins; later duplicates are dropped. */
export function dedupeJobFlowItems(items: readonly JobFlowItem[]): JobFlowItem[] {
  const seen = new Set<string>();
  const out: JobFlowItem[] = [];
  for (const item of items) {
    const key = `${item.ownerKind}:${item.ownerId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Drop PREVENTIVE_MAINTENANCE rows whose occurrence already has a WORK_ORDER
 * in the same composition (pmOccurrenceId encoded in WO ownerState).
 */
export function suppressPmDuplicatesAgainstWorkOrders(
  items: readonly JobFlowItem[],
): JobFlowItem[] {
  const pmCoveredByWo = new Set<string>();
  for (const item of items) {
    if (item.ownerKind !== "WORK_ORDER") continue;
    const match = /^[^:]+:pm:(.+)$/.exec(item.ownerState);
    if (match?.[1]) pmCoveredByWo.add(match[1]);
  }
  if (pmCoveredByWo.size === 0) return [...items];
  return items.filter(
    (item) =>
      !(item.ownerKind === "PREVENTIVE_MAINTENANCE" && pmCoveredByWo.has(item.ownerId)),
  );
}

export function sortJobFlowItems(items: readonly JobFlowItem[]): JobFlowItem[] {
  return [...items].sort((a, b) => {
    const band = ATTENTION_ORDER[a.attention] - ATTENTION_ORDER[b.attention];
    if (band !== 0) return band;
    return compareTimelineActionOrder(
      {
        domainPriorityRank: a.domainPriorityRank,
        effectiveInstant: a.time.dueAt ?? a.time.windowStartsAt,
        stableId: `${a.ownerKind}:${a.ownerId}`,
      },
      {
        domainPriorityRank: b.domainPriorityRank,
        effectiveInstant: b.time.dueAt ?? b.time.windowStartsAt,
        stableId: `${b.ownerKind}:${b.ownerId}`,
      },
    );
  });
}

/** Compose the transitional unified list from currently available flow slices. */
export function composeJobFlowItems(input: {
  harborEvidence?: readonly EmployeeRuntimeEvidenceItem[];
  templateEvidence?: readonly EvidenceRequirement[];
  milestones?: readonly EmployeeRuntimeMilestone[];
  workOrders?: readonly JobFlowWorkOrderSource[];
  preventiveMaintenance?: readonly JobFlowPreventiveMaintenanceSource[];
  assignmentExceptions?: readonly JobFlowAssignmentExceptionSource[];
  /** The same instant the rest of the Timeline uses. Absent does not invent an overdue repair. */
  evaluatedAt?: Date | null;
  /** Facility clock for the projected local date. Absent keeps the platform default. */
  timeZone?: string | null;
}): JobFlowItem[] {
  const merged = [
    ...jobFlowItemsFromHarborEvidence(input.harborEvidence ?? []),
    ...jobFlowItemsFromTemplateEvidence(input.templateEvidence ?? []),
    ...jobFlowItemsFromMilestones(input.milestones ?? []),
    ...jobFlowItemsFromWorkOrders(input.workOrders ?? [], input.evaluatedAt ?? null, input.timeZone),
    ...jobFlowItemsFromPreventiveMaintenance(input.preventiveMaintenance ?? []),
    ...jobFlowItemsFromAssignmentExceptions(input.assignmentExceptions ?? []),
  ];
  return sortJobFlowItems(dedupeJobFlowItems(suppressPmDuplicatesAgainstWorkOrders(merged)));
}
