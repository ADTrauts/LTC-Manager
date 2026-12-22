/**
 * One shared employee next-action resolver.
 * Prefers canonical JobFlowItem attention/ownerKind when items are present.
 * Priority is owner-derived attention, then explicit domain priority, then earliest effective instant.
 */


import type { JobFlowAssignmentSnapshot } from "@/lib/dietary-job-flow/types";
import { compareTimelineActionOrder } from "@/lib/timeline";

import type { JobFlowItem } from "./job-flow-item";
import type {
  EmployeeRuntimeLocationNext,
  EmployeeRuntimeNextAction,
  EmployeeRuntimeNextKind,
} from "./types";

function none(): EmployeeRuntimeNextAction {
  return { kind: "none", label: "", spaceId: null, sourceId: "" };
}

/** Kinds that may become the employee's next required action. */
const ACTIONABLE_OWNER_KINDS = new Set([
  "RECORD_REQUIREMENT",
  "WORK_ORDER",
  "OPERATING_RHYTHM_KEY_POINT",
]);

function isElapsedUpcomingKeyPoint(item: JobFlowItem, evaluatedAt: Date | null): boolean {
  if (item.ownerKind !== "OPERATING_RHYTHM_KEY_POINT" || item.attention !== "upcoming") return false;
  if (!evaluatedAt) return false;
  const instant = item.time.dueAt ?? item.time.windowStartsAt;
  if (!instant) return false;
  return instant.getTime() < evaluatedAt.getTime();
}

function isActionableItem(item: JobFlowItem, evaluatedAt: Date | null): boolean {
  if (!ACTIONABLE_OWNER_KINDS.has(item.ownerKind)) return false;
  if (item.attention === "completed" || item.attention === "not_applicable") return false;
  if (item.attention === "informational") return false;
  if (item.ownerKind === "OPERATING_RHYTHM_KEY_POINT" && item.acceptsCompletion === false) return false;
  if (item.ownerKind === "RECORD_REQUIREMENT" && item.acceptsCompletion === false) return false;
  if (isElapsedUpcomingKeyPoint(item, evaluatedAt)) return false;
  if (item.ownerKind === "OPERATING_RHYTHM_KEY_POINT") {
    // An ordinary upcoming Key Point is eligible on the same terms as an adjusted one.
    // An elapsed NONE or OPTIONAL marker is not overdue and does not take the next slot.
    return (
      item.attention === "needs_attention" ||
      item.attention === "due_now" ||
      (item.attention === "upcoming" &&
        (item.ownerState === "upcoming" ||
          item.ownerState === "adjusted" ||
          item.ownerState === "not_recorded" ||
          item.ownerState === "due"))
    );
  }
  return true;
}

function itemToNextKind(item: JobFlowItem, band: "overdue" | "due" | "upcoming"): EmployeeRuntimeNextKind {
  switch (item.ownerKind) {
    case "RECORD_REQUIREMENT":
      return band === "overdue"
        ? "overdue_evidence"
        : band === "due"
          ? "due_evidence"
          : "upcoming_evidence";
    case "WORK_ORDER":
      return band === "upcoming" ? "upcoming_work_order" : "due_work_order";
    case "OPERATING_RHYTHM_KEY_POINT":
      return "milestone";
    default:
      return "none";
  }
}

/** The owner id is already the occurrence key. Do not split it. */
function itemSourceId(item: JobFlowItem): string {
  return item.ownerId;
}

function itemAction(item: JobFlowItem, band: "overdue" | "due" | "upcoming"): EmployeeRuntimeNextAction {
  return {
    kind: itemToNextKind(item, band),
    label: item.label,
    spaceId: item.place.spaceId,
    sourceId: itemSourceId(item),
  };
}

function pickItem(
  items: readonly JobFlowItem[],
  attentions: readonly JobFlowItem["attention"][],
  evaluatedAt: Date | null,
): JobFlowItem | null {
  const matches = items.filter(
    (row) => isActionableItem(row, evaluatedAt) && attentions.includes(row.attention),
  );
  if (matches.length === 0) return null;
  return [...matches].sort((a, b) =>
    compareTimelineActionOrder(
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
    ),
  )[0]!;
}

function resolveFromItems(input: {
  items: readonly JobFlowItem[];
  currentAssignment: JobFlowAssignmentSnapshot | null;
  upcomingAssignment: JobFlowAssignmentSnapshot | null;
  locationNext: EmployeeRuntimeLocationNext | null;
  evaluatedAt?: Date | null;
}): EmployeeRuntimeNextAction {
  const evaluatedAt = input.evaluatedAt ?? null;
  if (!input.currentAssignment && input.upcomingAssignment) {
    const dueRepair = pickItem(
      input.items.filter((item) => item.ownerKind === "WORK_ORDER"),
      ["needs_attention", "due_now"],
      evaluatedAt,
    );
    if (dueRepair) {
      return itemAction(dueRepair, dueRepair.attention === "needs_attention" ? "due" : "due");
    }
    return {
      kind: "assignment_transition",
      label: `Next assignment: ${input.upcomingAssignment.roleLabel}`,
      spaceId: null,
      sourceId: input.upcomingAssignment.id,
    };
  }

  const needsAttention = pickItem(input.items, ["needs_attention"], evaluatedAt);
  if (needsAttention) {
    const band = needsAttention.ownerKind === "RECORD_REQUIREMENT" ? "overdue" : "due";
    return itemAction(needsAttention, band);
  }

  const dueNow = pickItem(input.items, ["due_now"], evaluatedAt);
  if (dueNow) return itemAction(dueNow, "due");

  const upcoming = pickItem(input.items, ["upcoming"], evaluatedAt);
  if (upcoming) return itemAction(upcoming, "upcoming");

  if (input.locationNext) {
    // A room event can supply context even when the employee has nothing to do.
    const ownerKind =
      input.locationNext.ownerKind ??
      (input.locationNext.keyPointSourceId ? "OPERATING_RHYTHM_KEY_POINT" : undefined);
    const sourceId = input.locationNext.sourceId ?? input.locationNext.keyPointSourceId;
    if (ownerKind && sourceId) {
      const match = input.items.find((item) => item.ownerKind === ownerKind && item.ownerId === sourceId);
      if (match && !isActionableItem(match, evaluatedAt)) return none();
    }
    return {
      kind: "location_next",
      label: input.locationNext.label,
      spaceId: input.locationNext.spaceId,
      sourceId: input.locationNext.spaceId,
    };
  }

  return none();
}

export function resolveEmployeeNextAction(input: {
  items: readonly JobFlowItem[];
  currentAssignment: JobFlowAssignmentSnapshot | null;
  upcomingAssignment: JobFlowAssignmentSnapshot | null;
  locationNext: EmployeeRuntimeLocationNext | null;
  /** The same instant Runtime Location State uses for the next event. */
  evaluatedAt?: Date | null;
}): EmployeeRuntimeNextAction {
  return resolveFromItems(input);
}

/**
 * One next action for the room on screen. The facility-wide winner stays on the
 * neighborhood. A room does not borrow that winner's name or another repair's link.
 */
export function resolveRoomNextAction(input: {
  items: readonly JobFlowItem[];
  spaceId: string;
  currentAssignment: JobFlowAssignmentSnapshot | null;
  upcomingAssignment: JobFlowAssignmentSnapshot | null;
  locationNext: EmployeeRuntimeLocationNext | null;
  evaluatedAt?: Date | null;
}): EmployeeRuntimeNextAction {
  const items = input.items.filter((item) => item.place.spaceId === input.spaceId);
  const locationNext = input.locationNext?.spaceId === input.spaceId ? input.locationNext : null;
  return resolveEmployeeNextAction({
    items,
    currentAssignment: input.currentAssignment,
    upcomingAssignment: input.upcomingAssignment,
    locationNext,
    evaluatedAt: input.evaluatedAt ?? null,
  });
}

/** The next distinct eligible item after the current winner. */
export function resolveFollowingEmployeeAction(input: {
  items: readonly JobFlowItem[];
  current: EmployeeRuntimeNextAction;
  currentAssignment: JobFlowAssignmentSnapshot | null;
  upcomingAssignment: JobFlowAssignmentSnapshot | null;
  evaluatedAt?: Date | null;
}): EmployeeRuntimeNextAction {
  if (input.current.kind === "none") return none();
  const remaining = input.items.filter((item) => {
    if (item.ownerId !== input.current.sourceId) return true;
    if (input.current.kind === "milestone") return item.ownerKind !== "OPERATING_RHYTHM_KEY_POINT";
    if (input.current.kind.endsWith("_evidence")) return item.ownerKind !== "RECORD_REQUIREMENT";
    if (input.current.kind === "due_work_order" || input.current.kind === "upcoming_work_order") {
      return item.ownerKind !== "WORK_ORDER";
    }
    return false;
  });
  const following = resolveEmployeeNextAction({
    items: remaining,
    currentAssignment: input.currentAssignment,
    upcomingAssignment: input.upcomingAssignment,
    locationNext: null,
    evaluatedAt: input.evaluatedAt ?? null,
  });
  if (following.kind === "none") return none();
  if (
    following.sourceId === input.current.sourceId &&
    following.kind === input.current.kind
  ) {
    return none();
  }
  return following;
}
