/**
 * EmployeeRuntimeFlow → Neighborhood / SPACE employee presentation.
 * Phase 2C-2C: primary normalized source is flow.items. Parallel collections
 * enrich href/actions only — they must not create duplicate visible rows.
 * Labels and grouping only. A room's next action is chosen once from that room.
 */

import { formatClock12 } from "@/lib/operational-cycles/day-expectation";
import type { EvidenceRequirement } from "@/lib/operational-evidence/types";
import { getFacilityLocalTodayWindow, getFacilityServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { formatClock } from "@/lib/unit-workspace/space";

import { jobFlowItemFromHarborEvidence, jobFlowItemFromMilestone } from "./job-flow-item";
import type { JobFlowItem, JobFlowItemAttention, JobFlowOwnerKind } from "./job-flow-item";
import { resolveFollowingEmployeeAction, resolveRoomNextAction } from "./next-action";
import { operationSummaryLabel } from "./operation";
import type {
  EmployeeEvidenceCategory,
  EmployeeRuntimeEvidenceItem,
  EmployeeRuntimeFlow,
  EmployeeRuntimeIssue,
  EmployeeRuntimeLocation,
  EmployeeRuntimeMilestone,
  EmployeeRuntimeNextAction,
} from "./types";
import {
  EMPLOYEE_ASSIGNMENT_UNAVAILABLE_LABEL,
  EMPLOYEE_NO_ACTIVE_OPERATION_LABEL,
} from "./types";

export const EMPLOYEE_NO_CONFIRMED_ASSIGNMENT_LABEL = "No confirmed assignment";
export const EMPLOYEE_DEVICE_MISMATCH_LABEL = "Your assignment is in another location";
export const EMPLOYEE_STALE_BUNDLE_LABEL = "This tablet has stale data.";
export const EMPLOYEE_SPACE_NOT_ASSIGNED_LABEL = "This space is not part of your assignment";

export type EmployeeRuntimeGrain = "neighborhood" | "space";

export type EmployeeRuntimeEvidenceGroupId =
  | "needs_attention"
  | "due_now"
  | "upcoming"
  | "completed";

export type EmployeeRuntimePresentedItem = {
  id: string;
  kind: "evidence" | "work_order";
  label: string;
  stateLabel: string;
  spaceId: string | null;
  spaceName: string | null;
  href: string | null;
  actionLabel: string | null;
  /** Present when sourced from canonical JobFlowItem. */
  ownerKind?: JobFlowOwnerKind;
};

export type EmployeeRuntimePresentedSpace = {
  spaceId: string;
  name: string;
  href: string;
  operationLabel: string | null;
  attentionLabel: string | null;
};

export type EmployeeRuntimePresentedMilestone = {
  spaceId: string;
  spaceName: string;
  kind: EmployeeRuntimeMilestone["kind"];
  label: string;
  statusKey: string;
};

export type EmployeeRuntimePresentedIssue = {
  spaceId: string;
  spaceName: string;
  issueId: string;
  summary: string;
  impactLabel: string;
  href: string | null;
};

export type EmployeeRuntimePresentedException = {
  id: string;
  label: string;
  stateLabel: string;
  href: string | null;
};

export type EmployeeRuntimeExperienceView = {
  grain: EmployeeRuntimeGrain;
  landingUnitId: string;
  spaceId: string | null;
  spaceAssigned: boolean;
  assignmentAvailability: EmployeeRuntimeFlow["assignmentAvailability"];
  assignmentTitle: string;
  assignmentId: string | null;
  roleLabel: string | null;
  locationSummary: string | null;
  clockUnavailable: boolean;
  hasConflictingItems: boolean;
  snapshot: { observedMs: number; expiresMs: number } | null;
  operationLabel: string | null;
  currentAssignment: { roleLabel: string; locationSummary: string | null } | null;
  upcomingAssignment: { roleLabel: string; locationSummary: string | null; startsAtLabel: string | null } | null;
  next: {
    label: string;
    href: string | null;
    actionLabel: "Open" | "Start" | "Confirm service start" | null;
    sourceId: string;
    ownerKind: JobFlowOwnerKind | null;
    spaceId: string | null;
    spaceName: string | null;
    timeLabel: string | null;
    plannedTimeLabel?: string | null;
    revisedTimeLabel?: string | null;
    statusLabel: string | null;
    upcoming: boolean;
    controlId: string | null;
    expectationId: string | null;
    explanation?: { reason: string; asOf: string; observedMs: number };
  } | null;
  upNext: {
    label: string;
    href: string | null;
    sourceId: string;
    ownerKind: JobFlowOwnerKind | null;
    spaceId: string | null;
    spaceName: string | null;
    timeLabel: string | null;
    statusLabel: string | null;
    controlId: string | null;
    expectationId: string | null;
  } | null;
  shiftWindowLabel: string | null;
  nowLabel: string | null;
  fullShift: Array<{
    sourceId: string;
    ownerKind: JobFlowOwnerKind;
    label: string;
    spaceId: string | null;
    spaceName: string | null;
    timeLabel: string | null;
    statusLabel: string;
    href: string | null;
  }>;
  locationNext: { label: string; timeLabel: string } | null;
  deviceMismatch: boolean;
  mismatchLabel: string | null;
  stale: boolean;
  showExecution: boolean;
  assignedSpaces: EmployeeRuntimePresentedSpace[];
  /** Assigned Plant Work Orders — sourced from WORK_ORDER items. */
  workOrders: EmployeeRuntimePresentedItem[];
  evidenceGroups: Array<{
    id: EmployeeRuntimeEvidenceGroupId;
    title: string;
    items: EmployeeRuntimePresentedItem[];
  }>;
  evidenceMode: EmployeeRuntimeFlow["evidenceMode"];
  milestones: EmployeeRuntimePresentedMilestone[];
  /** Asset impact issues — compatibility path (not yet JobFlowItem owners). */
  issues: EmployeeRuntimePresentedIssue[];
  /** Informational Assignment exceptions (call-off / revision). */
  exceptions: EmployeeRuntimePresentedException[];
  plantMessages: string[];
  spaceNotAssignedLabel: string | null;
};

const IMPACT_LABEL = {
  SERVICE_AT_RISK: "Service at risk",
  EQUIPMENT_UNAVAILABLE: "Equipment unavailable",
  WORKAROUND_AVAILABLE: "Workaround available",
} as const;

const TEMPLATE_STATE_CATEGORY: Partial<Record<EvidenceRequirement["state"], EmployeeEvidenceCategory>> = {
  NOT_CONFIRMED: "needs_attention",
  NEEDS_REVIEW: "needs_attention",
  COMPLETED_WITH_CORRECTIVE_ACTION: "completed",
  DUE: "due_now",
  UPCOMING: "upcoming",
  COMPLETED: "completed",
};

const CATEGORY_TITLE: Record<EmployeeRuntimeEvidenceGroupId, string> = {
  needs_attention: "Needs Attention",
  due_now: "Due Now",
  upcoming: "Upcoming",
  completed: "Completed",
};

const RECORDABLE_MILESTONES = new Set(["SERVERY_READY", "MEAL_SERVICE_STARTED", "KEY_TIME"]);

function locationNames(locations: readonly EmployeeRuntimeLocation[]): string | null {
  const names = locations.map((row) => row.displayName).filter(Boolean);
  if (names.length === 0) return null;
  return names.join(", ");
}

function assignmentLocationSummary(
  assignment: EmployeeRuntimeFlow["currentAssignment"],
  locations: readonly EmployeeRuntimeLocation[],
): string | null {
  if (assignment?.locationLabels && assignment.locationLabels.length > 0) {
    return assignment.locationLabels.join(", ");
  }
  return locationNames(locations) ?? assignment?.unitName ?? null;
}

function spaceHref(unitId: string, spaceId: string): string {
  return `/unit/${unitId}?space=${encodeURIComponent(spaceId)}`;
}

function harborHref(item: EmployeeRuntimeEvidenceItem): string {
  const params = new URLSearchParams({
    attachmentId: item.attachmentId,
    requirementKey: item.requirementKey,
  });
  if (item.spaceId) params.set("spaceId", item.spaceId);
  return `/staffing/logs/open?${params.toString()}`;
}

function templateHref(landingUnitId: string, item: Pick<EvidenceRequirement, "requirementKey" | "spaceId">): string {
  const unitId = landingUnitId;
  if (item.spaceId) {
    return `/unit/${unitId}?space=${encodeURIComponent(item.spaceId)}&evidence=${encodeURIComponent(item.requirementKey)}`;
  }
  return `/unit/${unitId}?evidence=${encodeURIComponent(item.requirementKey)}`;
}

function evidenceAction(category: EmployeeEvidenceCategory, completedHref: boolean): string | null {
  if (category === "completed") return completedHref ? "View" : null;
  if (category === "upcoming") return "Open";
  return "Start";
}

function spaceNameFor(
  spaceId: string | null,
  locations: readonly EmployeeRuntimeLocation[],
): string | null {
  if (!spaceId) return null;
  return locations.find((row) => row.spaceId === spaceId)?.displayName ?? null;
}

function attentionStateLabel(attention: JobFlowItemAttention, ownerState: string): string {
  switch (attention) {
    case "needs_attention":
      return ownerState === "OVERDUE" || ownerState === "PAST_DUE_NOT_CONFIRMED"
        ? "Overdue"
        : "Needs attention";
    case "due_now":
      return "Due now";
    case "upcoming":
      return "Upcoming";
    case "completed":
      return "Completed";
    case "not_applicable":
      return "Not applicable";
    case "informational":
    default:
      return "Info";
  }
}

function itemMatchesSpace(item: JobFlowItem, spaceFilter: string | null): boolean {
  if (spaceFilter == null) return true;
  if (spaceFilter === "__none__") return false;
  return item.place.spaceId === spaceFilter;
}

function presentRecordItem(
  item: JobFlowItem,
  flow: EmployeeRuntimeFlow,
  landingUnitId: string,
): EmployeeRuntimePresentedItem | null {
  if (item.attention === "not_applicable" || item.attention === "informational") return null;

  const harbor = flow.evidence.find((row) => row.requirementKey === item.ownerId);
  if (harbor) {
    const saved =
      item.acceptsCompletion === false &&
      (item.ownerState === "COMPLETED" || item.ownerState === "COMPLETED_WITH_EXCEPTION");
    const recordHref = harbor.recordId
      ? `/staffing/logs/records/${harbor.recordId}`
      : harbor.href;
    const href = saved && recordHref
      ? recordHref
      : harbor.category === "completed" && harbor.href
        ? harbor.href
        : harborHref(harbor);
    return {
      id: harbor.requirementKey,
      kind: "evidence",
      label: harbor.displayName,
      stateLabel:
        item.ownerState === "COMPLETED_WITH_EXCEPTION"
          ? "Completed with exception"
          : attentionStateLabel(item.attention, item.ownerState),
      spaceId: harbor.spaceId,
      spaceName: spaceNameFor(harbor.spaceId, flow.locations),
      href,
      actionLabel: saved
        ? recordHref
          ? "View"
          : null
        : !flow.currentAssignment
          ? null
          : item.acceptsCompletion === false
            ? null
            : evidenceAction(harbor.category, Boolean(harbor.href || harbor.recordId)),
      ownerKind: "RECORD_REQUIREMENT",
    };
  }

  const template = flow.templateEvidence.find((row) => row.requirementKey === item.ownerId);
  if (template) {
    const category = TEMPLATE_STATE_CATEGORY[template.state];
    if (!category) return null;
    return {
      id: template.requirementKey,
      kind: "evidence",
      label: template.templateName,
      stateLabel: attentionStateLabel(item.attention, item.ownerState),
      spaceId: template.spaceId,
      spaceName: spaceNameFor(template.spaceId, flow.locations),
      href: templateHref(landingUnitId, template),
      actionLabel:
        !flow.currentAssignment || item.acceptsCompletion === false
          ? null
          : evidenceAction(category, false),
      ownerKind: "RECORD_REQUIREMENT",
    };
  }

  return {
    id: item.ownerId,
    kind: "evidence",
    label: item.label,
    stateLabel: attentionStateLabel(item.attention, item.ownerState),
    spaceId: item.place.spaceId,
    spaceName: spaceNameFor(item.place.spaceId, flow.locations),
    href: item.href,
    actionLabel:
      item.attention === "completed"
        ? item.href
          ? "View"
          : null
        : item.attention === "upcoming"
          ? "Open"
          : "Start",
    ownerKind: "RECORD_REQUIREMENT",
  };
}

function presentWorkOrderItem(
  item: JobFlowItem,
  flow: EmployeeRuntimeFlow,
): EmployeeRuntimePresentedItem {
  const status = item.ownerState.split(":")[0] ?? item.ownerState;
  const closed = status === "COMPLETED" || status === "CANCELLED" || item.attention === "completed" || item.attention === "not_applicable";
  const stateLabel =
    status === "CANCELLED"
      ? "Cancelled"
      : status === "COMPLETED"
        ? "Completed"
        : item.attention === "needs_attention"
          ? "Overdue"
          : item.attention === "upcoming" && item.time.dueAt == null
            ? "Assigned"
            : attentionStateLabel(item.attention, status);
  return {
    id: item.ownerId,
    kind: "work_order",
    label: item.label,
    stateLabel,
    spaceId: item.place.spaceId,
    spaceName: spaceNameFor(item.place.spaceId, flow.locations),
    href: item.href,
    actionLabel: closed ? "View" : "Open",
    ownerKind: "WORK_ORDER",
  };
}

function presentItemsFromCanonical(
  flow: EmployeeRuntimeFlow,
  landingUnitId: string,
  spaceFilter: string | null,
): {
  workOrders: EmployeeRuntimePresentedItem[];
  evidence: EmployeeRuntimePresentedItem[];
  milestones: EmployeeRuntimePresentedMilestone[];
  exceptions: EmployeeRuntimePresentedException[];
} {
  const scoped = flow.items.filter((item) => itemMatchesSpace(item, spaceFilter));
  const workOrders: EmployeeRuntimePresentedItem[] = [];
  const evidence: EmployeeRuntimePresentedItem[] = [];
  const milestones: EmployeeRuntimePresentedMilestone[] = [];
  const exceptions: EmployeeRuntimePresentedException[] = [];

  for (const item of scoped) {
    if (item.ownerKind === "RECORD_REQUIREMENT") {
      const presented = presentRecordItem(item, flow, landingUnitId);
      if (presented) evidence.push(presented);
      continue;
    }
    if (item.ownerKind === "WORK_ORDER") {
      workOrders.push(presentWorkOrderItem(item, flow));
      continue;
    }
    if (item.ownerKind === "OPERATING_RHYTHM_KEY_POINT") {
      const statusKey = item.ownerState;
      const kindPart = item.ownerId.split(":").pop();
      const kind = (
        kindPart === "SERVERY_READY" || kindPart === "MEAL_SERVICE_STARTED" || kindPart === "KEY_TIME"
          ? kindPart
          : "KEY_TIME"
      ) as EmployeeRuntimeMilestone["kind"];
      if (!RECORDABLE_MILESTONES.has(kind)) continue;
      if (statusKey !== "not_recorded" && statusKey !== "overdue" && statusKey !== "due") {
        continue;
      }
      milestones.push({
        spaceId: item.place.spaceId ?? "",
        spaceName: spaceNameFor(item.place.spaceId, flow.locations) ?? item.label,
        kind,
        label: item.label,
        statusKey,
      });
      continue;
    }
    if (item.ownerKind === "ASSIGNMENT_EXCEPTION") {
      exceptions.push({
        id: item.ownerId,
        label: item.label,
        stateLabel: attentionStateLabel(item.attention, item.ownerState),
        href: item.href,
      });
    }
  }

  return { workOrders, evidence, milestones, exceptions };
}

function groupEvidence(items: EmployeeRuntimePresentedItem[]): EmployeeRuntimeExperienceView["evidenceGroups"] {
  const order: EmployeeRuntimeEvidenceGroupId[] = [
    "needs_attention",
    "due_now",
    "upcoming",
    "completed",
  ];
  const byCategory = new Map<EmployeeRuntimeEvidenceGroupId, EmployeeRuntimePresentedItem[]>();
  for (const item of items) {
    const id: EmployeeRuntimeEvidenceGroupId =
      item.stateLabel === "Overdue" || item.stateLabel === "Needs attention"
        ? "needs_attention"
        : item.stateLabel === "Due now"
          ? "due_now"
          : item.stateLabel === "Upcoming"
            ? "upcoming"
            : "completed";
    const list = byCategory.get(id) ?? [];
    list.push(item);
    byCategory.set(id, list);
  }
  return order
    .filter((id) => (byCategory.get(id) ?? []).length > 0)
    .map((id) => ({
      id,
      title: CATEGORY_TITLE[id],
      items: byCategory.get(id) ?? [],
    }));
}

function presentIssues(
  rows: readonly EmployeeRuntimeIssue[],
  spaceFilter: string | null,
): EmployeeRuntimePresentedIssue[] {
  return rows
    .filter((row) => (spaceFilter ? row.spaceId === spaceFilter : true))
    .map((row) => ({
      spaceId: row.spaceId,
      spaceName: row.spaceName,
      issueId: row.issueId,
      summary: row.summary,
      impactLabel: IMPACT_LABEL[row.impact as keyof typeof IMPACT_LABEL] ?? row.impact,
      href: row.href,
    }));
}

function spaceAttention(
  flow: EmployeeRuntimeFlow,
  spaceId: string,
): string | null {
  const items = flow.items.filter((row) => row.place.spaceId === spaceId);
  const overdue = items.find(
    (row) =>
      row.attention === "needs_attention" &&
      (row.ownerKind === "RECORD_REQUIREMENT" ||
        row.ownerKind === "WORK_ORDER" ||
        (row.ownerKind === "OPERATING_RHYTHM_KEY_POINT" && row.acceptsCompletion !== false)),
  );
  if (overdue) {
    return overdue.ownerState === "OVERDUE" ||
      overdue.ownerState === "PAST_DUE_NOT_CONFIRMED" ||
      overdue.ownerState === "overdue"
      ? `${overdue.label} overdue`
      : `${overdue.label} needs attention`;
  }
  const due = items.find(
    (row) =>
      row.attention === "due_now" &&
      (row.ownerKind === "RECORD_REQUIREMENT" ||
        row.ownerKind === "WORK_ORDER" ||
        (row.ownerKind === "OPERATING_RHYTHM_KEY_POINT" && row.acceptsCompletion !== false)),
  );
  if (due) return `${due.label} due now`;
  if (flow.conflictingSpaceIds?.includes(spaceId)) return "Some work could not be verified";
  return "No work currently due";
}

function selectedNext(
  flow: EmployeeRuntimeFlow,
  grain: "neighborhood" | "space",
  spaceId: string | null,
  showExecution: boolean,
): EmployeeRuntimeNextAction {
  if (grain === "space" && spaceId && showExecution) {
    return resolveRoomNextAction({
      items: flow.items,
      spaceId,
      currentAssignment: flow.currentAssignment,
      upcomingAssignment: flow.upcomingAssignment,
      locationNext: flow.locations.find((row) => row.spaceId === spaceId)?.locationNext ?? null,
      evaluatedAt: flow.evaluatedAt ?? null,
    });
  }
  return flow.next;
}

function scopedItems(flow: EmployeeRuntimeFlow, spaceFilter: string | null): JobFlowItem[] {
  return flow.items.filter((item) => itemMatchesSpace(item, spaceFilter));
}

function itemTimeLabel(item: JobFlowItem | undefined, timezone: string): string | null {
  const instant = item?.time.dueAt ?? item?.time.windowStartsAt ?? null;
  return instant ? formatClock(instant, timezone) : null;
}

function presentAction(
  next: EmployeeRuntimeNextAction,
  flow: EmployeeRuntimeFlow,
  landingUnitId: string,
  evidence: EmployeeRuntimePresentedItem[],
  timezone: string,
  grain: "neighborhood" | "space",
  currentSpaceId: string | null,
): EmployeeRuntimeExperienceView["next"] {
  if (next.kind === "none") return null;
  const selected = itemForNext(flow, next);
  const upcomingAssignment = next.kind === "assignment_transition" ? flow.upcomingAssignment : null;
  const locationNext =
    next.kind === "location_next"
      ? (currentSpaceId
          ? flow.locations.find((row) => row.spaceId === currentSpaceId)?.locationNext
          : flow.locationNext)
      : null;
  const timeLabel =
    itemTimeLabel(selected, timezone) ??
    (upcomingAssignment?.startsAt ? formatClock(upcomingAssignment.startsAt, timezone) : null) ??
    (locationNext ? formatClock(locationNext.at, timezone) : null);
  const milestone = next.kind === "milestone"
    ? flow.milestones.find((row) => row.occurrenceKey === next.sourceId && row.spaceId === next.spaceId)
    : undefined;
  const planned = formatClock12(milestone?.configuredLocal);
  const revised = formatClock12(milestone?.adjustedLocal);
  const href = destinationForNext(next, landingUnitId, evidence, flow, grain, currentSpaceId);
  const actionable =
    next.kind !== "assignment_transition" &&
    next.kind !== "location_next" &&
    Boolean(href);
  const startLabel =
    next.kind === "milestone" && /service start/i.test(next.label)
      ? "Confirm service start"
      : next.kind === "due_work_order" || next.kind === "upcoming_work_order"
        ? "Open"
        : "Start";
  return {
    label: next.label,
    href,
    actionLabel: actionable ? startLabel : null,
    sourceId: next.sourceId,
    ownerKind: ownerKindForNext(next.kind),
    spaceId: next.spaceId,
    spaceName: spaceNameFor(next.spaceId, flow.locations),
    timeLabel,
    plannedTimeLabel: planned ?? (revised ? null : timeLabel),
    revisedTimeLabel: revised !== planned ? revised : null,
    statusLabel: selected
      ? attentionStateLabel(selected.attention, selected.ownerState)
      : next.kind === "assignment_transition"
        ? "Upcoming"
        : null,
    upcoming:
      selected?.attention === "upcoming" ||
      next.kind === "upcoming_evidence" ||
      next.kind === "upcoming_work_order" ||
      next.kind === "assignment_transition",
    controlId:
      next.kind === "milestone" && expectationIdFor(flow, next.sourceId)
        ? employeeKeyTimeControlId(expectationIdFor(flow, next.sourceId)!)
        : next.kind === "milestone"
          ? "canonical-space-offline"
          : null,
    expectationId: next.kind === "milestone" ? expectationIdFor(flow, next.sourceId) : null,
  };
}

function ownerKindForNext(kind: EmployeeRuntimeNextAction["kind"]): JobFlowOwnerKind | null {
  if (kind === "due_work_order" || kind === "upcoming_work_order") return "WORK_ORDER";
  if (kind.endsWith("_evidence")) return "RECORD_REQUIREMENT";
  if (kind === "milestone") return "OPERATING_RHYTHM_KEY_POINT";
  return null;
}

function itemForNext(flow: EmployeeRuntimeFlow, next: EmployeeRuntimeNextAction): JobFlowItem | undefined {
  const ownerKind = ownerKindForNext(next.kind);
  return flow.items.find(
    (row) => row.ownerId === next.sourceId && (ownerKind == null || row.ownerKind === ownerKind),
  );
}

export function employeeKeyTimeControlId(expectationId: string): string {
  return `employee-key-time-${encodeURIComponent(expectationId)}`;
}

function expectationIdFor(flow: EmployeeRuntimeFlow, sourceId: string): string | null {
  return flow.milestones.find((row) => row.occurrenceKey === sourceId)?.expectationId ?? null;
}

function destinationForNext(
  next: EmployeeRuntimeNextAction,
  landingUnitId: string,
  evidence: EmployeeRuntimePresentedItem[],
  flow: EmployeeRuntimeFlow,
  grain: "neighborhood" | "space",
  currentSpaceId: string | null,
): string | null {
  if (next.kind === "none" || next.kind === "assignment_transition" || next.kind === "location_next") {
    return null;
  }
  const selected = itemForNext(flow, next);
  if (next.kind === "due_work_order" || next.kind === "upcoming_work_order") {
    return selected?.href ?? null;
  }
  if (next.kind.endsWith("_evidence")) {
    const href = selected?.href ?? evidence.find((row) => row.id === next.sourceId)?.href ?? null;
    if (!href || grain !== "neighborhood" || !next.spaceId) return href;
    const url = new URL(href, "https://example.invalid");
    if (!url.searchParams.get("space")) url.searchParams.set("space", next.spaceId);
    return `${url.pathname}${url.search}`;
  }
  if (next.kind === "milestone" && next.spaceId) {
    if (selected?.acceptsCompletion === false) return null;
    if (grain === "space" && currentSpaceId === next.spaceId) {
      const expectationId = expectationIdFor(flow, next.sourceId);
      return expectationId ? `#${employeeKeyTimeControlId(expectationId)}` : "#canonical-space-offline";
    }
    return selected?.href ?? spaceHref(landingUnitId, next.spaceId);
  }
  if (next.spaceId) return spaceHref(landingUnitId, next.spaceId);
  return selected?.href ?? null;
}

// Explain the existing room selection. Never rank a second list or infer state from copy.
function explainRoomNext(
  flow: EmployeeRuntimeFlow,
  action: NonNullable<EmployeeRuntimeExperienceView["next"]>,
  spaceId: string,
  timezone: string,
): typeof action.explanation {
  const { currentAssignment: shift, evaluatedAt: at } = flow;
  if (!shift || !at || !Number.isFinite(at.getTime()) || flow.offline.stale ||
      (shift.startsAt && at < shift.startsAt) || (shift.endsAt && at >= shift.endsAt) ||
      !action.actionLabel || !action.sourceId || action.spaceId !== spaceId) return;

  const matches = flow.items.filter(item => item.ownerKind === action.ownerKind && item.ownerId === action.sourceId);
  const item = matches[0];
  if (matches.length !== 1 || item.place.spaceId !== spaceId || item.acceptsCompletion !== true ||
      item.label !== action.label || !item.time.dueAt || !Number.isFinite(item.time.dueAt.getTime())) return;

  const day = toServiceDateKey(getFacilityServiceDate(timezone, at));
  let owner: JobFlowItem;
  let subject: string;
  if (item.ownerKind === "OPERATING_RHYTHM_KEY_POINT") {
    const rows = flow.milestones.filter(row => row.occurrenceKey === item.ownerId);
    const row = rows[0];
    if (rows.length !== 1 || row.spaceId !== spaceId || row.serviceDate !== day ||
        !row.expectationId || row.expectationId !== action.expectationId ||
        row.explanationSnapshot?.observedMs !== at.getTime() || row.explanationSnapshot.timezone !== timezone ||
        row.actualLocal || row.recordedAt || row.acceptsCompletion !== true) return;
    owner = jobFlowItemFromMilestone(row);
    subject = "This Key Point";
  } else if (item.ownerKind === "RECORD_REQUIREMENT" && flow.evidenceMode === "harbor") {
    const rows = flow.evidence.filter(row => row.requirementKey === item.ownerId);
    const row = rows[0];
    if (rows.length !== 1 || row.spaceId !== spaceId || row.serviceDate !== day ||
        row.timelineMode !== "operational" || row.recordId != null || row.reviewRequired ||
        !row.attachmentId || row.acceptsCompletion !== true || action.href !== harborHref(row)) return;
    owner = jobFlowItemFromHarborEvidence(row);
    subject = "This Record check";
  } else return;

  if (owner.ownerId !== item.ownerId || owner.ownerState !== item.ownerState || owner.label !== item.label ||
      owner.attention !== item.attention || owner.time.dueAt?.getTime() !== item.time.dueAt.getTime()) return;

  const snapshot = { asOf: `${day} · ${formatClock(at, timezone)}`, observedMs: at.getTime() };
  switch (item.attention) {
    case "needs_attention":
      if (item.ownerState !== "overdue" && item.ownerState !== "OVERDUE") return;
      return { ...snapshot, reason: `${subject} is overdue in your assigned room. Job Flow puts it ahead of work due now or later.` };
    case "due_now":
      return { ...snapshot, reason: `${subject} is due in your assigned room. Job Flow puts it ahead of upcoming work.` };
    case "upcoming":
      return { ...snapshot, reason: `${subject} is coming up in your assigned room. Job Flow uses priority first, then scheduled time, to order upcoming work.` };
  }
}

/** A room can have a Record and an Assignment without a published clock. */
function jobFlowSnapshot(flow: EmployeeRuntimeFlow, timezone: string) {
  const at = flow.evaluatedAt;
  if (!at || !Number.isFinite(at.getTime())) return null;
  const observedMs = at.getTime();
  const nextMinute = observedMs - (observedMs % 60_000) + 60_000;
  const endsMs = flow.currentAssignment?.endsAt?.getTime();
  const startsMs = flow.upcomingAssignment?.startsAt?.getTime();
  const expiresMs = Math.min(
    nextMinute,
    getFacilityLocalTodayWindow(timezone, at).end.getTime(),
    endsMs != null && endsMs > observedMs ? endsMs : nextMinute,
    startsMs != null && startsMs > observedMs ? startsMs : nextMinute,
  );
  return { observedMs, expiresMs };
}

export function presentEmployeeRuntimeExperience(input: {
  flow: EmployeeRuntimeFlow;
  grain: EmployeeRuntimeGrain;
  landingUnitId: string;
  spaceId?: string | null;
  timezone: string;
  plantMessages?: readonly string[];
  clockUnavailable?: boolean;
}): EmployeeRuntimeExperienceView {
  const { flow, grain, landingUnitId, timezone } = input;
  const spaceId = input.spaceId ?? null;
  const spaceAssigned = spaceId ? flow.responsibility.assignedSpaceIds.includes(spaceId) : true;
  const showExecution =
    flow.assignmentAvailability === "evaluated" && !flow.device.mismatch && spaceAssigned;
  const hasConflictingItems = showExecution && Boolean(flow.conflictingSpaceIds?.some(id => grain !== "space" || id === spaceId));
  const showPersonalWorkOrders = !showExecution && !flow.device.mismatch && grain !== "space";
  const effectiveFilter = showExecution ? (grain === "space" ? spaceId : null) : "__none__";

  const presented = showExecution
    ? presentItemsFromCanonical(flow, landingUnitId, effectiveFilter)
    : showPersonalWorkOrders
      ? {
          workOrders: flow.items
            .filter((item) => item.ownerKind === "WORK_ORDER")
            .map((item) => presentWorkOrderItem(item, flow)),
          evidence: [] as EmployeeRuntimePresentedItem[],
          milestones: [] as EmployeeRuntimePresentedMilestone[],
          exceptions: [] as EmployeeRuntimePresentedException[],
        }
      : {
          workOrders: [] as EmployeeRuntimePresentedItem[],
          evidence: [] as EmployeeRuntimePresentedItem[],
          milestones: [] as EmployeeRuntimePresentedMilestone[],
          exceptions: [] as EmployeeRuntimePresentedException[],
        };
  const workOrders = presented.workOrders;
  const evidenceItems = presented.evidence;

  const current = flow.currentAssignment;
  const upcoming = flow.upcomingAssignment;
  const selectedRoom =
    grain === "space" && spaceId ? flow.locations.find((row) => row.spaceId === spaceId) ?? null : null;
  const locationSummary =
    grain === "space" && selectedRoom
      ? selectedRoom.displayName
      : assignmentLocationSummary(current ?? upcoming, flow.locations);
  const upcomingSummary = assignmentLocationSummary(upcoming, flow.locations);
  const scopedLocationNext =
    grain === "space" ? (selectedRoom?.locationNext ?? null) : flow.locationNext;
  const scopedOperationLabel =
    grain === "space" && selectedRoom
      ? (selectedRoom.operationLabel ?? EMPLOYEE_NO_ACTIVE_OPERATION_LABEL)
      : flow.operation.kind === "none"
        ? EMPLOYEE_NO_ACTIVE_OPERATION_LABEL
        : operationSummaryLabel(flow.operation);

  let assignmentTitle = "Your responsibility";
  if (flow.assignmentAvailability === "unavailable") {
    assignmentTitle = EMPLOYEE_ASSIGNMENT_UNAVAILABLE_LABEL;
  } else if (flow.assignmentAvailability === "no_confirmed_assignment") {
    assignmentTitle = EMPLOYEE_NO_CONFIRMED_ASSIGNMENT_LABEL;
  } else if (!current && upcoming) {
    assignmentTitle = "Upcoming assignment";
  }

  const assignedSpaces = showExecution
    ? flow.locations.map((row) => ({
        spaceId: row.spaceId,
        name: row.displayName,
        href: spaceHref(row.unitId ?? landingUnitId, row.spaceId),
        operationLabel: row.operationLabel,
        attentionLabel: spaceAttention(flow, row.spaceId),
      }))
    : [];

  return {
    grain,
    landingUnitId,
    spaceId,
    spaceAssigned,
    assignmentAvailability: flow.assignmentAvailability,
    assignmentTitle,
    assignmentId: current?.id ?? upcoming?.id ?? null,
    roleLabel: flow.responsibility.roleLabel,
    locationSummary,
    clockUnavailable: Boolean(input.clockUnavailable),
    hasConflictingItems,
    snapshot: showExecution ? jobFlowSnapshot(flow, timezone) : null,
    operationLabel: scopedOperationLabel,
    currentAssignment: current
      ? {
          roleLabel: current.roleLabel,
          locationSummary: assignmentLocationSummary(current, flow.locations),
        }
      : null,
    upcomingAssignment: upcoming
      ? {
          roleLabel: upcoming.roleLabel,
          locationSummary: upcomingSummary,
          startsAtLabel: upcoming.startsAt ? formatClock(upcoming.startsAt, timezone) : null,
        }
      : null,
    next: (() => {
      const next = selectedNext(flow, grain, spaceId, showExecution);
      if (next.kind === "none" || (!showExecution && !showPersonalWorkOrders)) return null;
      const action = presentAction(next, flow, landingUnitId, evidenceItems, timezone, grain, spaceId);
      if (action && showExecution && selectedRoom && !hasConflictingItems && !input.clockUnavailable) {
        const explanation = explainRoomNext(flow, action, selectedRoom.spaceId, timezone);
        if (explanation) action.explanation = explanation;
      }
      return action;
    })(),
    upNext: (() => {
      if (!showExecution) return null;
      const next = selectedNext(flow, grain, spaceId, showExecution);
      const following = resolveFollowingEmployeeAction({
        items: scopedItems(flow, effectiveFilter),
        current: next,
        currentAssignment: flow.currentAssignment,
        upcomingAssignment: flow.upcomingAssignment,
        evaluatedAt: flow.evaluatedAt ?? null,
      });
      if (following.kind === "none") return null;
      const presented = presentAction(following, flow, landingUnitId, evidenceItems, timezone, grain, spaceId);
      if (!presented) return null;
      if (
        presented.sourceId === next.sourceId &&
        presented.ownerKind === ownerKindForNext(next.kind) &&
        presented.label === next.label
      ) {
        return null;
      }
      return {
        label: presented.label,
        href: presented.href,
        sourceId: presented.sourceId,
        ownerKind: presented.ownerKind,
        spaceId: presented.spaceId,
        spaceName: presented.spaceName,
        timeLabel: presented.timeLabel,
        statusLabel: presented.statusLabel,
        controlId: presented.controlId,
        expectationId: presented.expectationId,
      };
    })(),
    shiftWindowLabel: (() => {
      const assignment = current ?? upcoming;
      if (!assignment?.startsAt || !assignment.endsAt) return null;
      return `${formatClock(assignment.startsAt, timezone)} – ${formatClock(assignment.endsAt, timezone)}`;
    })(),
    nowLabel: flow.evaluatedAt ? formatClock(flow.evaluatedAt, timezone) : null,
    fullShift: showExecution
      ? scopedItems(flow, effectiveFilter)
          .filter(
            (item) =>
              item.ownerKind !== "PREVENTIVE_MAINTENANCE" &&
              item.attention !== "not_applicable" &&
              item.attention !== "informational",
          )
          .slice()
          .sort((a, b) => {
            const aAt = a.time.dueAt ?? a.time.windowStartsAt;
            const bAt = b.time.dueAt ?? b.time.windowStartsAt;
            if (aAt && bAt) return aAt.getTime() - bAt.getTime();
            if (aAt) return -1;
            if (bAt) return 1;
            return `${a.ownerKind}:${a.ownerId}`.localeCompare(`${b.ownerKind}:${b.ownerId}`);
          })
          .map((item) => ({
            sourceId: item.ownerId,
            ownerKind: item.ownerKind,
            label: item.label,
            spaceId: item.place.spaceId,
            spaceName: spaceNameFor(item.place.spaceId, flow.locations),
            timeLabel: itemTimeLabel(item, timezone),
            statusLabel: (() => {
              const due = item.time.dueAt ?? item.time.windowStartsAt;
              if (
                item.ownerKind === "OPERATING_RHYTHM_KEY_POINT" &&
                item.attention === "upcoming" &&
                due &&
                flow.evaluatedAt &&
                due.getTime() < flow.evaluatedAt.getTime()
              ) {
                return "Informational";
              }
              return attentionStateLabel(item.attention, item.ownerState);
            })(),
            href: item.href,
          }))
      : [],
    locationNext:
      showExecution && scopedLocationNext
        ? {
            label: scopedLocationNext.label,
            timeLabel: formatClock(scopedLocationNext.at, timezone),
          }
        : null,
    deviceMismatch: flow.device.mismatch,
    mismatchLabel: flow.device.mismatch ? EMPLOYEE_DEVICE_MISMATCH_LABEL : null,
    stale: flow.offline.stale,
    showExecution,
    assignedSpaces,
    workOrders,
    evidenceGroups: groupEvidence(evidenceItems),
    evidenceMode: flow.evidenceMode,
    milestones: presented.milestones,
    issues: showExecution ? presentIssues(flow.issues, effectiveFilter) : [],
    exceptions: presented.exceptions,
    plantMessages: showExecution ? [...(input.plantMessages ?? [])] : [],
    spaceNotAssignedLabel:
      grain === "space" && spaceId && !spaceAssigned ? EMPLOYEE_SPACE_NOT_ASSIGNED_LABEL : null,
  };
}
