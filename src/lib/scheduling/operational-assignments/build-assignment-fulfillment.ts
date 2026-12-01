import { distinctCoveragePeople, matchingAssignmentsForSlot } from "../coverage-expectations/evaluate-coverage";
import type { CoverageAssignmentActual } from "../coverage-expectations/types";
import type { TemplateItemView, TemplateView } from "./template-types";
import type { AssignmentBoardEntry } from "./types";
import { isCoverageTemplateEffectiveOnDate } from "../coverage-expectations/publication";

export type FulfillmentPosition = {
  itemId: string;
  roleKey: string;
  roleLabel: string;
  unitId: string | null;
  unitName: string | null;
  spaceId: string | null;
  spaceName: string | null;
  positionIndex: number;
  isFilled: boolean;
  filledByAssignmentId: string | null;
  filledByEmployeeId: string | null;
};

export type AssignmentFulfillmentSummary = {
  available: true;
  requiredPositions: number;
  filledPositions: number;
  unfilledPositions: number;
  conflicts: number;
  scheduledOnlyEmployees: number;
  activeCoverageAssignments: number;
  positions: FulfillmentPosition[];
} | {
  available: false;
};

/**
 * Build a deterministic fulfillment summary from active templates and current assignments.
 * Pure function — no database calls.
 */
export function buildAssignmentFulfillmentSummary(input: {
  templates: TemplateView[];
  assignments: AssignmentBoardEntry[];
  scheduledEmployeeCount: number;
  serviceDate: string;
}): AssignmentFulfillmentSummary {
  const { templates, assignments } = input;

  const activeTemplates = templates.filter((template) => template.status != null &&
    isCoverageTemplateEffectiveOnDate({ ...template, status: template.status,
      effectiveFrom: template.effectiveFrom ?? null, effectiveTo: template.effectiveTo ?? null }, input.serviceDate));
  if (activeTemplates.length === 0) {
    return { available: false };
  }

  const activeAssignments = assignments.filter(
    (a) => a.status === "PLANNED" || a.status === "ACTIVE",
  );

  const actuals = activeAssignments.map(coverageActualFromBoard);
  const positions: FulfillmentPosition[] = [];

  for (const template of activeTemplates) {
    for (const item of template.items) {
      const fill = coverageItemFulfillment(item, actuals);
      for (let i = 0; i < item.requiredCount; i++) {
        const match = fill.commonAssignments[i];
        positions.push({
          itemId: item.id,
          roleKey: item.roleKey,
          roleLabel: item.roleLabel,
          unitId: item.unitId,
          unitName: item.unitName,
          spaceId: item.spaceId ?? null,
          spaceName: item.spaceName ?? null,
          positionIndex: i,
          isFilled: i < fill.filledCount,
          filledByAssignmentId: match?.id ?? null,
          filledByEmployeeId: match?.employeeId ?? null,
        });
      }
    }
  }

  const filledPositions = positions.filter((p) => p.isFilled).length;
  const unfilledPositions = positions.length - filledPositions;

  const assignedEmployeeIds = new Set(
    activeAssignments.map((a) => a.employeeId),
  );
  const scheduledOnlyEmployees = input.scheduledEmployeeCount - assignedEmployeeIds.size;

  const activeCoverageAssignments = activeAssignments.filter(
    (a) => a.source === "COVERAGE" || a.source === "REASSIGNMENT",
  ).length;

  const employeeRoleCount = new Map<string, number>();
  for (const a of activeAssignments) {
    employeeRoleCount.set(a.employeeId, (employeeRoleCount.get(a.employeeId) ?? 0) + 1);
  }
  const conflicts = [...employeeRoleCount.values()].filter((c) => c > 1).length;

  return {
    available: true,
    requiredPositions: positions.length,
    filledPositions,
    unfilledPositions,
    conflicts,
    scheduledOnlyEmployees: Math.max(0, scheduledOnlyEmployees),
    activeCoverageAssignments,
    positions,
  };
}

type EmployeePlacement = CoverageAssignmentActual & { employeeId: string };

export function coverageActualFromBoard(row: AssignmentBoardEntry): EmployeePlacement {
  return {
    id: row.id, employeeId: row.employeeId, roleKey: row.roleKey, status: row.status,
    unitId: row.scopeKind === "SPACES" && !row.spaceIds?.length ? null : row.unitId,
    coveredSpaceIds: row.spaceIds ?? [],
    startsAt: row.startsAt ? new Date(row.startsAt) : null,
    endsAt: row.endsAt ? new Date(row.endsAt) : null,
  };
}

/** Unit headcount must be available in every applicable room, once per person in each room. */
export function coverageItemFulfillment(item: TemplateItemView, assignments: readonly EmployeePlacement[]) {
  const matchingEmployees = new Set<string>();
  let commonAssignments: EmployeePlacement[] = [];
  if (Boolean(item.spaceId) === Boolean(item.unitId)) return { filledCount: 0, commonAssignments, matchingEmployees };

  const places = item.spaceId ? [item.spaceId] : item.applicableSpaceIds?.length ? item.applicableSpaceIds : [null];
  const cycleStartsAt = item.cycleStartsAt ? new Date(item.cycleStartsAt) : null;
  const cycleEndsAt = item.cycleEndsAt ? new Date(item.cycleEndsAt) : null;

  let filledCount = item.requiredCount;
  for (const [index, spaceId] of places.entries()) {
    const matches = matchingAssignmentsForSlot({
      expectation: item, assignments, spaceId, unitId: item.unitId ?? item.spaceUnitId ?? null,
      cycleStartsAt, cycleEndsAt,
    });
    const people = distinctCoveragePeople(matches);
    filledCount = Math.min(filledCount, people.length);
    for (const row of people) matchingEmployees.add(row.employeeId);
    if (index === 0) {
      commonAssignments = matches;
    } else {
      const ids = new Set(matches.map(row => row.id));
      commonAssignments = commonAssignments.filter(row => ids.has(row.id));
    }
  }
  // Separate room Assignments may jointly cover a position. Only attribute an Assignment that covers every place.
  commonAssignments.sort((a, b) => a.id.localeCompare(b.id));
  return { filledCount, commonAssignments: distinctCoveragePeople(commonAssignments), matchingEmployees };
}
