/**
 * Pure EmployeeRuntimeFlow composer.
 * Filters / groups / labels / orders. Does not query or resolve domain truth.
 */

import type { JobFlowAssignmentSnapshot } from "@/lib/dietary-job-flow/types";
import { keyPointReason } from "@/lib/explanations/room-status";
import type { EvidenceRequirement } from "@/lib/operational-evidence/types";
import {
  getFacilityServiceDate,
  parseFacilityLocalScheduledStartOnDate,
  toServiceDateKey,
} from "@/lib/operational-time";
import type {
  RuntimeLocationSpaceRef,
  RuntimeLocationState,
} from "@/lib/runtime-location-state";
import type { ResolvedAssignmentLocation } from "@/lib/scheduling/operational-assignments/location-scope";

import { assignmentScopeKind, assignedSpaceIdSet } from "./assigned-spaces";
import {
  collectHarborEvidence,
  filterTemplateEvidenceToAssignedSpaces,
} from "./evidence";
import {
  composeJobFlowItems,
  type JobFlowAssignmentExceptionSource,
  type JobFlowPreventiveMaintenanceSource,
  type JobFlowWorkOrderSource,
} from "./job-flow-item";
import { checkJobFlowCopies } from "./job-flow-copies";
import { resolveEmployeeNextAction } from "./next-action";
import { aggregateAssignedOperation } from "./operation";
import type {
  EmployeeRuntimeEvidenceMode,
  EmployeeRuntimeFlow,
  EmployeeRuntimeIssue,
  EmployeeRuntimeLocation,
  EmployeeRuntimeLocationNext,
  EmployeeRuntimeMilestone,
} from "./types";

export type ComposeEmployeeRuntimeFlowInput = {
  operationalAssignmentsEnabled: boolean;
  canonicalLogsEnabled: boolean;
  currentAssignment: JobFlowAssignmentSnapshot | null;
  upcomingAssignment: JobFlowAssignmentSnapshot | null;
  previousAssignment?: JobFlowAssignmentSnapshot | null;
  dayAssignments?: readonly JobFlowAssignmentSnapshot[];
  assignmentLocations: readonly ResolvedAssignmentLocation[];
  spaceRefs: readonly RuntimeLocationSpaceRef[];
  states: readonly RuntimeLocationState[];
  templateEvidence: readonly EvidenceRequirement[];
  /** Fail-closed assigned Work Orders for this employee (Plant). */
  workOrders?: readonly JobFlowWorkOrderSource[];
  /** Pre-WO PM rows; omit when WO owns execution. */
  preventiveMaintenance?: readonly JobFlowPreventiveMaintenanceSource[];
  assignmentExceptions?: readonly JobFlowAssignmentExceptionSource[];
  /** Shared evaluation instant. Work Order bands use this clock and no other. */
  evaluatedAt?: Date | null;
  /** Facility timezone for the projected local clock. */
  timeZone?: string | null;
  deviceBoundUnitId?: string | null;
  offline?: {
    bundleRevision?: string | null;
    lastSyncedAt?: string | null;
    stale?: boolean;
  };
};

const IMPACTING = new Set(["SERVICE_AT_RISK", "EQUIPMENT_UNAVAILABLE", "WORKAROUND_AVAILABLE"]);

function emptyFlow(
  input: ComposeEmployeeRuntimeFlowInput,
  availability: EmployeeRuntimeFlow["assignmentAvailability"],
  mismatch: boolean,
): EmployeeRuntimeFlow {
  const assignment = input.currentAssignment ?? input.upcomingAssignment;
  return {
    assignmentAvailability: availability,
    currentAssignment: availability === "evaluated" ? input.currentAssignment : null,
    upcomingAssignment: availability === "evaluated" ? input.upcomingAssignment : null,
    previousAssignment: availability === "evaluated" ? (input.previousAssignment ?? null) : null,
    dayAssignments: availability === "evaluated" ? [...(input.dayAssignments ?? [])] : [],
    responsibility: {
      roleKey: availability === "evaluated" ? (assignment?.roleKey ?? null) : null,
      roleLabel: availability === "evaluated" ? (assignment?.roleLabel ?? null) : null,
      unitId: availability === "evaluated" ? (assignment?.unitId ?? null) : null,
      unitName: availability === "evaluated" ? (assignment?.unitName ?? null) : null,
      scopeKind: "NONE",
      assignedSpaceIds: [],
    },
    locations: [],
    operation: { kind: "none" },
    evidenceMode: "none",
    evidence: [],
    templateEvidence: [],
    items: [],
    milestones: [],
    issues: [],
    next: { kind: "none", label: "", spaceId: null, sourceId: "" },
    evaluatedAt: input.evaluatedAt ?? null,
    locationNext: null,
    device: {
      boundUnitId: input.deviceBoundUnitId ?? null,
      assignmentUnitId: assignment?.unitId ?? null,
      mismatch,
    },
    offline: {
      bundleRevision: input.offline?.bundleRevision ?? null,
      lastSyncedAt: input.offline?.lastSyncedAt ?? null,
      stale: input.offline?.stale ?? false,
    },
  };
}

function presentLocations(
  states: readonly RuntimeLocationState[],
  refs: readonly RuntimeLocationSpaceRef[],
): EmployeeRuntimeLocation[] {
  const byId = new Map(states.map((state) => [state.identity.location.spaceId, state]));
  const seen = new Set<string>();
  const rows: EmployeeRuntimeLocation[] = [];
  for (const ref of refs) {
    if (seen.has(ref.spaceId)) continue;
    seen.add(ref.spaceId);
    const state = byId.get(ref.spaceId);
    rows.push({
      spaceId: ref.spaceId,
      displayName: state?.identity.displayName ?? ref.displayName ?? ref.spaceId,
      unitId: state?.identity.location.unitId ?? ref.unitId ?? null,
      unitName: state?.identity.hierarchy.unitName ?? null,
      floorName: state?.identity.hierarchy.floorName ?? ref.floorName ?? null,
      neighborhoodName: state?.identity.hierarchy.neighborhoodName ?? ref.neighborhoodName ?? null,
      operationLabel:
        state?.operation.state === "ACTIVE"
          ? (state.operation.current?.hierarchyLabel ?? state.operation.current?.label ?? null)
          : null,
      operationState: state?.operation.state ?? "NONE",
      locationNext: state ? locationNextFromState(state) : null,
    });
  }
  return rows;
}

function requestServiceDate(input: ComposeEmployeeRuntimeFlowInput): string | null {
  if (!input.evaluatedAt || !input.timeZone) return null;
  return toServiceDateKey(getFacilityServiceDate(input.timeZone, input.evaluatedAt));
}

function keyPointSnapshot(
  state: RuntimeLocationState,
  item: RuntimeLocationState["milestones"]["items"][number],
): EmployeeRuntimeMilestone["explanationSnapshot"] {
  const id = item.occurrence;
  const observedMs = state.asOf?.now?.getTime();
  if (!item.canonical || item.kind !== "KEY_TIME" || !item.acceptsCompletion ||
      !id?.expectationId || !id.cycleId || !id.keyTimeGroupId || !(id.cycleVersion > 0) ||
      id.departmentId !== state.identity.location.departmentId || id.serviceDate !== state.asOf?.operationalDateKey ||
      !Number.isFinite(observedMs) || id.definitionMatchedAtMs !== observedMs ||
      item.statusKey === "not_recorded" || !keyPointReason(item.statusKey, item.timing, observedMs)) return;
  return { observedMs, timezone: state.asOf.timezone };
}

function collectMilestones(
  states: readonly RuntimeLocationState[],
  requestDay: string | null,
): EmployeeRuntimeMilestone[] {
  const rows = new Map<string, EmployeeRuntimeMilestone>();
  for (const state of states) {
    const spaceId = state.identity.location.spaceId;
    const serviceDate = state.asOf?.operationalDateKey ?? null;
    const timeZone = state.asOf?.timezone ?? null;
    if (requestDay && serviceDate && serviceDate !== requestDay) continue;
    for (const item of state.milestones.items) {
      if (item.occurrence?.serviceDate && requestDay && item.occurrence.serviceDate !== requestDay) continue;
      if (item.occurrence?.serviceDate && serviceDate && item.occurrence.serviceDate !== serviceDate) continue;
      if (
        item.occurrence?.departmentId &&
        item.occurrence.departmentId !== state.identity.location.departmentId
      ) {
        continue;
      }
      const cycleKey = item.cycleStableKey?.trim() || "legacy";
      const occurrenceKey = item.occurrence?.occurrenceKey ?? null;
      const dedupeKey = occurrenceKey ?? `${serviceDate ?? ""}:${spaceId}:${cycleKey}:${item.kind}`;
      const explanationSnapshot = keyPointSnapshot(state, item);
      const prior = rows.get(dedupeKey);
      if (prior) {
        // Matching work stays available. Every copy must support the same explanation.
        if (prior.explanationSnapshot?.observedMs !== explanationSnapshot?.observedMs ||
            prior.explanationSnapshot?.timezone !== explanationSnapshot?.timezone) delete prior.explanationSnapshot;
        continue;
      }
      const local = item.timing.expectedToday ?? item.timing.adjusted ?? item.timing.configured;
      const occurrenceDate = item.occurrence?.serviceDate ?? serviceDate;
      const effectiveAt =
        local && occurrenceDate && timeZone
          ? parseFacilityLocalScheduledStartOnDate(local, occurrenceDate, timeZone)
          : null;
      rows.set(dedupeKey, {
        ...(explanationSnapshot && { explanationSnapshot }),
        spaceId,
        spaceName: state.identity.displayName,
        kind: item.kind,
        label: item.label,
        statusKey: item.statusKey,
        cycleStableKey: item.cycleStableKey,
        configuredLocal: item.timing.configured,
        expectedLocal: item.timing.expectedToday,
        adjustedLocal: item.timing.adjusted,
        actualLocal: item.timing.actual,
        recordedAt: item.timing.recordedAt ?? null,
        href: null,
        serviceDate: item.occurrence?.serviceDate ?? serviceDate,
        expectationId: item.occurrence?.expectationId ?? null,
        occurrenceKey,
        effectiveAt,
        acceptsCompletion: item.acceptsCompletion,
      });
    }
  }
  return [...rows.values()];
}

function collectIssues(states: readonly RuntimeLocationState[]): EmployeeRuntimeIssue[] {
  const rows: EmployeeRuntimeIssue[] = [];
  for (const state of states) {
    for (const issue of state.assets.issuesAffectingOperation) {
      if (!IMPACTING.has(issue.impact)) continue;
      rows.push({
        spaceId: state.identity.location.spaceId,
        spaceName: state.identity.displayName,
        assetId: issue.assetId,
        issueId: issue.issueId,
        summary: issue.summary,
        impact: issue.impact,
        href: issue.href,
      });
    }
  }
  return rows;
}

function locationNextFromState(state: RuntimeLocationState): EmployeeRuntimeLocationNext | null {
  if (!state.next) return null;
  const owner =
    state.next.kind === "key_time"
      ? {
          ownerKind: "OPERATING_RHYTHM_KEY_POINT" as const,
          sourceId: state.next.sourceId,
          keyPointSourceId: state.next.sourceId,
        }
      : state.next.kind === "evidence_window"
        ? { ownerKind: "RECORD_REQUIREMENT" as const, sourceId: state.next.sourceId }
        : {};
  return {
    spaceId: state.identity.location.spaceId,
    label: state.next.label,
    at: state.next.at,
    ...owner,
  };
}

function earliestLocationNext(
  states: readonly RuntimeLocationState[],
): EmployeeRuntimeLocationNext | null {
  let best: EmployeeRuntimeLocationNext | null = null;
  for (const state of states) {
    const next = locationNextFromState(state);
    if (!next) continue;
    if (!best || next.at.getTime() < best.at.getTime()) best = next;
  }
  return best;
}

function usableStates(
  states: readonly RuntimeLocationState[],
  assignedSpaceIds: ReadonlySet<string>,
  assignmentUnitId: string | null,
  mismatch: boolean,
  requestDay: string | null,
  departmentId: string | null,
): RuntimeLocationState[] {
  return states.filter((state) => {
    if (!assignedSpaceIds.has(state.identity.location.spaceId)) return false;
    if (mismatch && assignmentUnitId && state.identity.location.unitId !== assignmentUnitId) {
      return false;
    }
    if (requestDay && state.asOf?.operationalDateKey && state.asOf.operationalDateKey !== requestDay) {
      return false;
    }
    if (departmentId && state.identity.location.departmentId !== departmentId) {
      return false;
    }
    return true;
  });
}

export function composeEmployeeRuntimeFlow(
  input: ComposeEmployeeRuntimeFlowInput,
): EmployeeRuntimeFlow {
  const assignment = input.currentAssignment ?? input.upcomingAssignment;
  const assignmentUnitId = assignment?.unitId ?? null;
  const deviceBoundUnitId = input.deviceBoundUnitId ?? null;
  const mismatch = Boolean(
    deviceBoundUnitId && assignmentUnitId && deviceBoundUnitId !== assignmentUnitId,
  );

  if (!input.operationalAssignmentsEnabled) {
    return emptyFlow(input, "unavailable", mismatch);
  }

  if (!input.currentAssignment && !input.upcomingAssignment) {
    const signedIn = emptyFlow(input, "no_confirmed_assignment", mismatch);
    const items = composeJobFlowItems({
      workOrders: input.workOrders,
      preventiveMaintenance: input.preventiveMaintenance,
      assignmentExceptions: input.assignmentExceptions,
      evaluatedAt: input.evaluatedAt ?? null,
      timeZone: input.timeZone,
    });
    return {
      ...signedIn,
      responsibility: {
        ...signedIn.responsibility,
        unitId: input.deviceBoundUnitId ?? null,
      },
      items,
      next: resolveEmployeeNextAction({
        items,
        currentAssignment: null,
        upcomingAssignment: null,
        locationNext: null,
        evaluatedAt: input.evaluatedAt ?? null,
      }),
      evaluatedAt: input.evaluatedAt ?? null,
    };
  }

  const scopeKind = assignmentScopeKind(assignment, input.assignmentLocations.length);
  const assignedSpaceIds = assignedSpaceIdSet(input.spaceRefs);
  const spaceFilter = scopeKind === "SPACES" ? assignedSpaceIds : assignedSpaceIds.size > 0 ? assignedSpaceIds : null;
  const requestDay = requestServiceDate(input);
  const departmentId = input.spaceRefs[0]?.departmentId ?? null;
  const assigned = usableStates(
    input.states,
    assignedSpaceIds,
    assignmentUnitId,
    mismatch,
    requestDay,
    departmentId,
  );

  const evidenceMode: EmployeeRuntimeEvidenceMode = input.canonicalLogsEnabled
    ? "harbor"
    : input.templateEvidence.length > 0 || !input.canonicalLogsEnabled
      ? "template"
      : "none";

  const { states, rooms } = checkJobFlowCopies(assigned, requestDay, evidenceMode === "harbor");
  const harborEvidence = evidenceMode === "harbor" ? collectHarborEvidence(states) : [];
  const templateEvidence =
    evidenceMode === "template"
      ? filterTemplateEvidenceToAssignedSpaces(input.templateEvidence, spaceFilter)
      : [];
  const milestones = collectMilestones(states, requestDay);
  const issues = collectIssues(states);
  const locationNext = earliestLocationNext(states);
  const evaluatedAt = input.evaluatedAt ?? states.find((state) => state.asOf?.now)?.asOf.now ?? null;
  const items = composeJobFlowItems({
      harborEvidence,
      templateEvidence,
      milestones,
      workOrders: input.workOrders,
      preventiveMaintenance: input.preventiveMaintenance,
      assignmentExceptions: input.assignmentExceptions,
      evaluatedAt,
      timeZone: input.timeZone,
    });
  const next = resolveEmployeeNextAction({
    items,
    currentAssignment: input.currentAssignment,
    upcomingAssignment: input.upcomingAssignment,
    locationNext,
    evaluatedAt,
  });

  return {
    assignmentAvailability: "evaluated",
    currentAssignment: input.currentAssignment,
    upcomingAssignment: input.upcomingAssignment,
    previousAssignment: input.previousAssignment ?? null,
    dayAssignments: [...(input.dayAssignments ?? [])],
    responsibility: {
      roleKey: assignment?.roleKey ?? null,
      roleLabel: assignment?.roleLabel ?? null,
      unitId: assignmentUnitId,
      unitName: assignment?.unitName ?? null,
      scopeKind,
      assignedSpaceIds: [...assignedSpaceIds],
    },
    locations: presentLocations(states, input.spaceRefs),
    operation: aggregateAssignedOperation(states),
    evidenceMode,
    conflictingSpaceIds: [...rooms],
    evidence: harborEvidence,
    templateEvidence,
    items,
    milestones,
    issues,
    next,
    evaluatedAt,
    locationNext,
    device: {
      boundUnitId: deviceBoundUnitId,
      assignmentUnitId,
      mismatch,
    },
    offline: {
      bundleRevision: input.offline?.bundleRevision ?? null,
      lastSyncedAt: input.offline?.lastSyncedAt ?? null,
      stale: input.offline?.stale ?? false,
    },
  };
}
