import { coverageGrainKey } from "@/lib/scheduling/coverage-episodes/decide";

import type { TimelineEntry, TimelineMode } from "./types";

const COVERAGE_STATUS_LABEL: Record<string, string> = {
  COVERED: "Covered",
  UNCOVERED: "Uncovered",
  AT_RISK: "At risk",
  NOT_YET_ASSIGNED: "Not yet assigned",
  NOT_CONFIRMED: "Not confirmed",
  NOT_APPLICABLE: "Not applicable",
};

/**
 * The episode grain when a cycle and room are known.
 * A need without a cycle keeps a separate key and does not invent an episode.
 */
export function coverageNeedOccurrenceKey(input: {
  facilityId: string;
  serviceDate: string;
  departmentId: string;
  spaceId: string | null;
  unitId: string | null;
  roleKey: string;
  cycleStableKey: string | null;
}): { occurrenceKey: string; episode: boolean } {
  if (input.cycleStableKey && input.spaceId) {
    return {
      episode: true,
      occurrenceKey: coverageGrainKey({
        facilityId: input.facilityId,
        serviceDate: input.serviceDate,
        departmentId: input.departmentId,
        spaceId: input.spaceId,
        responsibility: input.roleKey,
        cycleStableKey: input.cycleStableKey,
      }),
    };
  }
  const place = input.spaceId
    ? `space:${input.spaceId}`
    : input.unitId
      ? `unit:${input.unitId}`
      : "unplaced";
  return {
    episode: false,
    occurrenceKey: `coverage-need:${input.serviceDate}:${input.departmentId}:${place}:${input.roleKey}:no-cycle`,
  };
}

export function assignmentOccurrenceKey(serviceDate: string, assignmentId: string): string {
  return `assignment:${serviceDate}:${assignmentId}`;
}

export function shiftOccurrenceKey(serviceDate: string, shiftId: string): string {
  return `shift:${serviceDate}:${shiftId}`;
}

export type StaffingTimeline = {
  need: TimelineEntry;
  assignments: TimelineEntry[];
  absences: TimelineEntry[];
};

/**
 * One evaluated Coverage need. It does not accept completion and is not an employee task.
 * Filling Assignments and recorded absences keep their own identities.
 */
export function projectStaffingResponsibility(input: {
  facilityId: string;
  serviceDate: string;
  departmentId: string;
  spaceId: string | null;
  unitId: string | null;
  roleKey: string;
  roleLabel: string;
  cycleStableKey: string | null;
  state: string;
  templateId: string | null;
  templateVersion: number | null;
  plannedLocal: string | null;
  effectiveLocal: string | null;
  effectiveInstant: Date | null;
  mode?: TimelineMode;
  fillingAssignments: readonly {
    id: string;
    employeeId: string | null;
    label: string;
    status: string;
  }[];
  absences: readonly {
    shiftId: string | null;
    /** Service date of the Shift. The need keeps its own date. */
    serviceDate: string | null;
    employeeId: string;
    label: string;
  }[];
}): StaffingTimeline {
  const mode = input.mode ?? "operational";
  const identity = coverageNeedOccurrenceKey({
    facilityId: input.facilityId,
    serviceDate: input.serviceDate,
    departmentId: input.departmentId,
    spaceId: input.spaceId,
    unitId: input.unitId,
    roleKey: input.roleKey,
    cycleStableKey: input.cycleStableKey,
  });
  const timed = identity.episode && input.cycleStableKey != null;
  const need: TimelineEntry = {
    identity: {
      ownerKind: "COVERAGE_NEED",
      occurrenceKey: identity.occurrenceKey,
      occurrenceId: null,
      serviceDate: input.serviceDate,
      sourceRevision: input.templateVersion == null ? null : String(input.templateVersion),
      departmentId: input.departmentId,
      placeId: input.spaceId,
      parentRef: input.templateId,
    },
    timing: {
      plannedLocal: timed ? input.plannedLocal : null,
      adjustedLocal: null,
      effectiveLocal: timed ? input.effectiveLocal : null,
      actualLocal: null,
      recordedAt: null,
      effectiveInstant: timed ? input.effectiveInstant : null,
    },
    ownerStatus: input.state,
    ownerStatusLabel: COVERAGE_STATUS_LABEL[input.state] ?? input.state,
    factKind: mode === "forecast" ? "forecast" : "established",
    mode,
    executionOpen: false,
    reviewRequired: false,
    acceptsCompletion: false,
    label: input.roleLabel,
  };
  const assignments = input.fillingAssignments.map((assignment) =>
    projectAssignment({
      serviceDate: input.serviceDate,
      departmentId: input.departmentId,
      placeId: input.spaceId,
      assignmentId: assignment.id,
      employeeId: assignment.employeeId,
      label: assignment.label,
      status: assignment.status,
      mode,
      parentRef: identity.occurrenceKey,
    }),
  );
  const absences = input.absences.flatMap((absence) => {
    if (!absence.shiftId || !absence.serviceDate) return [];
    return [
      projectShiftAbsence({
        serviceDate: absence.serviceDate,
        departmentId: input.departmentId,
        placeId: input.spaceId,
        shiftId: absence.shiftId,
        label: absence.label,
        mode,
        parentRef: identity.occurrenceKey,
      }),
    ];
  });
  return { need, assignments, absences };
}

export function projectAssignment(input: {
  serviceDate: string;
  departmentId: string;
  placeId: string | null;
  assignmentId: string;
  employeeId: string | null;
  label: string;
  status: string;
  mode?: TimelineMode;
  parentRef: string | null;
}): TimelineEntry {
  const mode = input.mode ?? "operational";
  return {
    identity: {
      ownerKind: "ASSIGNMENT",
      occurrenceKey: assignmentOccurrenceKey(input.serviceDate, input.assignmentId),
      occurrenceId: input.assignmentId,
      serviceDate: input.serviceDate,
      sourceRevision: null,
      departmentId: input.departmentId,
      placeId: input.placeId,
      parentRef: input.parentRef,
    },
    timing: {
      plannedLocal: null,
      adjustedLocal: null,
      effectiveLocal: null,
      actualLocal: null,
      recordedAt: null,
      effectiveInstant: null,
    },
    ownerStatus: input.status,
    ownerStatusLabel: input.status === "ACTIVE" ? "Assigned" : input.status === "PLANNED" ? "Planned" : input.status,
    factKind: mode === "forecast" ? "forecast" : "established",
    mode,
    executionOpen: false,
    reviewRequired: false,
    acceptsCompletion: false,
    label: input.label,
  };
}

export function projectShiftAbsence(input: {
  serviceDate: string;
  departmentId: string | null;
  placeId: string | null;
  shiftId: string;
  label: string;
  mode?: TimelineMode;
  parentRef: string | null;
}): TimelineEntry {
  const mode = input.mode ?? "operational";
  return {
    identity: {
      ownerKind: "SHIFT",
      occurrenceKey: shiftOccurrenceKey(input.serviceDate, input.shiftId),
      occurrenceId: input.shiftId,
      serviceDate: input.serviceDate,
      sourceRevision: null,
      departmentId: input.departmentId,
      placeId: input.placeId,
      parentRef: input.parentRef,
    },
    timing: {
      plannedLocal: null,
      adjustedLocal: null,
      effectiveLocal: null,
      actualLocal: null,
      recordedAt: null,
      effectiveInstant: null,
    },
    ownerStatus: "CALLED_OFF",
    ownerStatusLabel: "Called off",
    factKind: "established",
    mode,
    executionOpen: false,
    reviewRequired: false,
    acceptsCompletion: false,
    label: input.label,
  };
}
