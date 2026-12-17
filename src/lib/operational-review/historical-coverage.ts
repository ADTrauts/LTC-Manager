/**
 * One historical Coverage calculation for Audit and Reports.
 * Period windows come from the cycles already loaded for Review.
 * Staffing rules are the same pure functions Planning and the owner snapshot use.
 * The projection does not open episodes or accept completion.
 */

import { resolveCycleWindowInstants } from "@/lib/operational-cycles/cycle-windows";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { coverageCyclesForPlace } from "@/lib/scheduling/coverage-expectations/applicable-cycles";
import { assignmentCallOffExclusion, type CalledOffShift } from "@/lib/scheduling/call-off-window";
import {
  consolidateEvaluatedCoverageSlots,
  evaluateCoverageSlots,
  flattenCoverageTemplateItems,
  matchingAssignmentsForSlot,
  planLifecycleFromStatus,
  resolveCoverageExpectationsForLocation,
  selectHistoricalCoverageTemplates,
  type CanonicalCoverageState,
} from "@/lib/scheduling/coverage-expectations";
import { coverageNeedOccurrenceKey } from "@/lib/scheduling/coverage-episodes/decide";
import { projectStaffingResponsibility } from "@/lib/timeline/project-staffing";

import type {
  OperationalReviewDayFacts,
  ReviewAssignmentFact,
  ReviewCallOffFact,
  ReviewCoverageEpisodeFact,
  ReviewCoverageSlot,
  ReviewCoverageState,
  ReviewCycleFact,
  ReviewDomainAvailability,
  ReviewObservedCoverage,
} from "./types";

type Place = {
  spaceId: string | null;
  unitId: string | null;
  unitType: string | null;
  label: string;
};

type CycleWindow = { startsAt: Date | null; endsAt: Date | null };

function evaluated(): ReviewDomainAvailability {
  return { status: "evaluated", reason: null };
}

function unavailable(reason: "coverage_interval_ambiguous" | "coverage_source_unavailable"): ReviewDomainAvailability {
  return { status: "unavailable", reason };
}

function mapCoverageState(state: CanonicalCoverageState): ReviewCoverageState {
  switch (state) {
    case "COVERED":
      return "covered";
    case "AT_RISK":
      return "at_risk";
    case "UNCOVERED":
      return "uncovered";
    case "NOT_CONFIRMED":
      return "not_confirmed";
    case "NOT_YET_ASSIGNED":
      return "not_yet_assigned";
    default:
      return "unavailable";
  }
}

function episodeNote(closeReason: ReviewCoverageEpisodeFact["closeReason"]): string {
  switch (closeReason) {
    case "RESTORED":
      return "An earlier coverage deficiency was restored. This count is reconstructed responsibility, separate from that episode.";
    case "SERVICE_WINDOW_ENDED":
      return "The service window ended while a coverage deficiency was still recorded.";
    case "REQUIREMENT_REMOVED":
      return "The coverage requirement was removed. That episode is separate from the reconstructed count.";
    default:
      return "A coverage deficiency was observed. This count does not prove continuous coverage.";
  }
}

function departmentIdsOf(facts: OperationalReviewDayFacts): string[] {
  if (facts.departmentIds.length > 0) return facts.departmentIds;
  return facts.departmentId ? [facts.departmentId] : [];
}

function belongsToDepartment<T extends { departmentId?: string | null }>(
  row: T,
  departmentId: string,
  departmentCount: number,
): boolean {
  if (row.departmentId) return row.departmentId === departmentId;
  return departmentCount === 1;
}

function departmentOwns(
  ids: readonly string[] | undefined,
  departmentId: string,
): boolean {
  if (!ids) return true;
  return ids.includes(departmentId);
}

/** Rooms the department is responsible for, plus a Unit only when it has none of those rooms. */
function placesForDepartment(
  facts: OperationalReviewDayFacts,
  departmentId: string,
): Place[] {
  const rooms = facts.spaces
    .filter((space) => departmentOwns(space.responsibleDepartmentIds, departmentId))
    .map((space) => ({
      spaceId: space.spaceId,
      unitId: space.parentUnitId,
      unitType: space.unitType ?? null,
      label: space.displayLabel,
    }));
  const units = facts.unitHistoryUnavailable
    ? []
    : (facts.units ?? facts.childlessUnits ?? []).filter((unit) =>
        departmentOwns(unit.responsibleDepartmentIds, departmentId),
      );
  const childless = units
    .filter((unit) => !rooms.some((room) => room.unitId === unit.id))
    .map((unit) => ({
      spaceId: null,
      unitId: unit.id,
      unitType: unit.unitType,
      label: unit.name,
    }));
  return [...rooms, ...childless];
}

function sameTargets(a: readonly string[], b: readonly string[]): boolean {
  const targets = new Set(a);
  return targets.size === new Set(b).size && b.every((id) => targets.has(id));
}

/**
 * One period per department and stable key.
 * Disagreeing versions that are both effective cannot be mixed.
 */
function governPeriods(cycles: readonly ReviewCycleFact[]): {
  cycles: ReviewCycleFact[];
  uncertainKeys: Set<string>;
} {
  const groups = new Map<string, ReviewCycleFact[]>();
  const others: ReviewCycleFact[] = [];
  for (const cycle of cycles) {
    if (cycle.nodeKind !== "PERIOD") {
      others.push(cycle);
      continue;
    }
    const list = groups.get(cycle.stableKey) ?? [];
    list.push(cycle);
    groups.set(cycle.stableKey, list);
  }
  const resolved: ReviewCycleFact[] = [];
  const uncertainKeys = new Set<string>();
  for (const [key, list] of groups) {
    const [first] = list;
    if (!first) continue;
    const agrees = list.every(
      (row) =>
        row.startLocal === first.startLocal &&
        row.endLocal === first.endLocal &&
        row.overnight === first.overnight &&
        row.label === first.label &&
        row.locationMode === first.locationMode &&
        row.parentStableKey === first.parentStableKey &&
        row.locationInheritFromParent === first.locationInheritFromParent &&
        sameTargets(row.spaceIds, first.spaceIds) &&
        sameTargets(row.unitIds, first.unitIds),
    );
    if (!agrees) {
      uncertainKeys.add(key);
      continue;
    }
    resolved.push([...list].sort((left, right) => right.version - left.version)[0] ?? first);
  }
  return { cycles: [...others, ...resolved], uncertainKeys };
}

function coverageWindows(
  cycles: readonly OperationalCycleDefinition[],
  serviceDate: string,
  timezone: string,
): Map<string, CycleWindow> {
  const windows = new Map<string, CycleWindow>();
  for (const cycle of cycles) {
    if (cycle.nodeKind !== "PERIOD") continue;
    if (!cycle.startLocal || !cycle.endLocal) {
      windows.set(cycle.stableKey, { startsAt: null, endsAt: null });
      continue;
    }
    const window = resolveCycleWindowInstants({
      operationalDateKey: serviceDate,
      startLocal: cycle.startLocal,
      endLocal: cycle.endLocal,
      overnight: cycle.overnight,
      facilityTimezone: timezone,
    });
    windows.set(cycle.stableKey, {
      startsAt: window?.startsAt ?? null,
      endsAt: window?.endsAt ?? null,
    });
  }
  return windows;
}

function calledOffShifts(rows: readonly ReviewCallOffFact[]): CalledOffShift[] {
  return rows.map((row) => ({
    id: row.id,
    employeeId: row.employeeId,
    departmentId: row.departmentId,
    serviceDateKey: row.serviceDateKey,
    plannedStart: row.plannedStart,
    plannedEnd: row.plannedEnd,
  }));
}

function exclusionFor(
  assignment: ReviewAssignmentFact,
  departmentId: string,
  serviceDate: string,
  callOffs: readonly CalledOffShift[],
  timeZone: string,
) {
  if (!assignment.employeeId) return { excluded: false, shiftId: null, serviceDateKey: null };
  return assignmentCallOffExclusion({
    employeeId: assignment.employeeId,
    departmentId,
    startsAt: assignment.startsAt,
    endsAt: assignment.endsAt,
    serviceDateKey: serviceDate,
    callOffs,
    timeZone,
  });
}

function observedEpisodes(facts: OperationalReviewDayFacts): ReviewObservedCoverage[] {
  return (facts.coverageEpisodes ?? []).map((episode) => ({
    id: episode.id,
    departmentId: episode.departmentId,
    spaceId: episode.spaceId,
    closeReason: episode.closeReason,
    note: episodeNote(episode.closeReason),
  }));
}

function slotFromExpectation(input: {
  departmentId: string;
  place: Place;
  expectation: {
    roleKey: string;
    roleLabel: string;
    requiredCount: number;
    templateId: string;
    templateStableKey: string;
    templateVersion: number;
    cycleStableKey: string | null;
    cycleLabel: string | null;
  };
  state: ReviewCoverageState;
  filledCount: number;
  fillingAssignmentIds: string[];
  sourceItemIds?: string[];
  occurrenceKey: string;
}): ReviewCoverageSlot {
  return {
    spaceId: input.place.spaceId,
    departmentId: input.departmentId,
    roleKey: input.expectation.roleKey,
    roleLabel: input.expectation.roleLabel,
    requiredCount: input.expectation.requiredCount,
    filledCount: input.filledCount,
    state: input.state,
    templateId: input.expectation.templateId,
    templateStableKey: input.expectation.templateStableKey,
    templateVersion: input.expectation.templateVersion,
    cycleStableKey: input.expectation.cycleStableKey,
    cycleLabel: input.expectation.cycleLabel,
    fillingAssignmentIds: input.fillingAssignmentIds,
    sourceItemIds: input.sourceItemIds,
    occurrenceKey: input.occurrenceKey,
    placeLabel: input.place.spaceId ? null : input.place.label,
  };
}

export function composeHistoricalCoverage(facts: OperationalReviewDayFacts): {
  availability: ReviewDomainAvailability;
  slots: ReviewCoverageSlot[];
  observedEpisodes: ReviewObservedCoverage[];
  partialIntervalAmbiguity: boolean;
} {
  const episodes = observedEpisodes(facts);
  if (facts.coverageSourcesUnavailable) {
    return {
      availability: unavailable("coverage_source_unavailable"),
      slots: [],
      observedEpisodes: episodes,
      partialIntervalAmbiguity: false,
    };
  }

  const departmentIds = departmentIdsOf(facts);
  if (departmentIds.length === 0) {
    return { availability: evaluated(), slots: [], observedEpisodes: episodes, partialIntervalAmbiguity: false };
  }

  const slots: ReviewCoverageSlot[] = [];
  let evaluatedDepartments = 0;
  let ambiguousDepartments = 0;

  for (const departmentId of departmentIds) {
    const templates = facts.coverageTemplates.filter((template) =>
      belongsToDepartment(template, departmentId, departmentIds.length),
    );
    const selection = selectHistoricalCoverageTemplates(templates, facts.serviceDate);
    if (selection.status === "unavailable") {
      ambiguousDepartments += 1;
      continue;
    }
    evaluatedDepartments += 1;
    const items = flattenCoverageTemplateItems(selection.templates);
    const loadedCycles = facts.cycles.filter((cycle) =>
      belongsToDepartment(cycle, departmentId, departmentIds.length),
    );
    const governed = governPeriods(loadedCycles);
    const cycles = governed.cycles;
    const windows = coverageWindows(cycles, facts.serviceDate, facts.timezone);
    const places = placesForDepartment(facts, departmentId);
    const plan = facts.plans.find((row) => row.departmentId === departmentId);
    const lifecycle = planLifecycleFromStatus(plan?.status);
    const assignments = facts.assignments.filter((row) => row.departmentId === departmentId);
    const callOffs = calledOffShifts(
      (facts.coverageCallOffs ?? []).filter((row) => belongsToDepartment(row, departmentId, departmentIds.length)),
    );
    const counting = assignments.filter(
      (row) => !exclusionFor(row, departmentId, facts.serviceDate, callOffs, facts.timezone).excluded,
    );

    for (const place of places) {
      const target = {
        id: place.spaceId,
        unitId: place.unitId,
        unit: place.unitId && place.unitType ? { unitType: place.unitType as never } : null,
      };
      const applicable = coverageCyclesForPlace(cycles, target);
      // A conflict makes a period uncertain only in places at least one version can reach.
      const uncertain = governed.uncertainKeys.size
        ? new Set(coverageCyclesForPlace(loadedCycles, target)
            .map((cycle) => cycle.stableKey)
            .filter((key) => governed.uncertainKeys.has(key)))
        : new Set<string>();
      const expectations = resolveCoverageExpectationsForLocation({
        items,
        context: { departmentId, spaceId: place.spaceId, unitId: place.unitId },
        cycles: [
          ...applicable.map((cycle) => ({ stableKey: cycle.stableKey, label: cycle.label })),
          ...[...uncertain].map((stableKey) => ({ stableKey, label: "Unresolved period" })),
        ],
      });
      const resolvable = [];
      const unresolvable = [];
      for (const expectation of expectations) {
        if (!expectation.cycleStableKey) {
          resolvable.push(expectation);
          continue;
        }
        if (uncertain.has(expectation.cycleStableKey)) {
          unresolvable.push({ ...expectation, cycleLabel: expectation.cycleLabel || "Unresolved period" });
          continue;
        }
        const window = windows.get(expectation.cycleStableKey);
        if (!window?.startsAt || !window.endsAt) unresolvable.push(expectation);
        else resolvable.push(expectation);
      }

      const rawSlots = evaluateCoverageSlots({
        expectations: resolvable,
        assignments: counting,
        spaceId: place.spaceId,
        unitId: place.unitId,
        plan: lifecycle,
        cycleWindows: windows,
      });
      const sourceIdsByKey = new Map<string, string[]>();
      for (const row of rawSlots) {
        const key = coverageNeedOccurrenceKey({
          facilityId: facts.facilityId,
          serviceDate: facts.serviceDate,
          departmentId,
          spaceId: place.spaceId,
          unitId: place.unitId,
          roleKey: row.expectation.roleKey,
          cycleStableKey: row.expectation.cycleStableKey,
        }).occurrenceKey;
        const sourceId = row.expectation.sourceItemId ?? row.expectation.id;
        const current = sourceIdsByKey.get(key) ?? [];
        if (!current.includes(sourceId)) current.push(sourceId);
        sourceIdsByKey.set(key, current);
      }
      const evaluated = consolidateEvaluatedCoverageSlots(rawSlots, {
          facilityId: facts.facilityId,
          serviceDate: facts.serviceDate,
          departmentId,
          spaceId: place.spaceId,
          unitId: place.unitId,
        },
      );

      for (const slot of evaluated) {
        const cycle = slot.expectation.cycleStableKey
          ? cycles.find((row) => row.stableKey === slot.expectation.cycleStableKey && row.nodeKind === "PERIOD")
          : null;
        const window = slot.expectation.cycleStableKey ? windows.get(slot.expectation.cycleStableKey) : null;
        const timed = Boolean(slot.expectation.cycleStableKey && window?.startsAt && window.endsAt);
        const fillingAssignments = slot.fillingAssignmentIds.map((id) => {
          const assignment = assignments.find((row) => row.id === id);
          return {
            id,
            employeeId: assignment?.employeeId ?? null,
            label: assignment?.employeeDisplayName ?? id,
            status: assignment?.status ?? "ACTIVE",
          };
        });
        const absentMatches = matchingAssignmentsForSlot({
          expectation: slot.expectation,
          assignments,
          spaceId: place.spaceId,
          unitId: place.unitId,
          cycleStartsAt: timed ? window?.startsAt ?? null : null,
          cycleEndsAt: timed ? window?.endsAt ?? null : null,
        });
        const absences = [];
        const seenShifts = new Set<string>();
        for (const assignment of absentMatches) {
          if (!assignment.employeeId) continue;
          const exclusion = exclusionFor(assignment, departmentId, facts.serviceDate, callOffs, facts.timezone);
          if (!exclusion.excluded || !exclusion.shiftId || !exclusion.serviceDateKey) continue;
          const key = `${exclusion.serviceDateKey}:${exclusion.shiftId}`;
          if (seenShifts.has(key)) continue;
          seenShifts.add(key);
          absences.push({
            shiftId: exclusion.shiftId,
            serviceDate: exclusion.serviceDateKey,
            employeeId: assignment.employeeId,
            label: "Called off",
          });
        }
        const projected = projectStaffingResponsibility({
          facilityId: facts.facilityId,
          serviceDate: facts.serviceDate,
          departmentId,
          spaceId: place.spaceId,
          unitId: place.unitId,
          roleKey: slot.expectation.roleKey,
          roleLabel: slot.expectation.roleLabel,
          cycleStableKey: slot.expectation.cycleStableKey,
          state: slot.state,
          templateId: slot.expectation.templateId,
          templateVersion: slot.expectation.templateVersion,
          plannedLocal: timed ? cycle?.startLocal ?? null : null,
          effectiveLocal: timed ? cycle?.endLocal ?? null : null,
          effectiveInstant: timed ? window?.endsAt ?? null : null,
          mode: "historical",
          fillingAssignments,
          absences,
        });
        slots.push(
          slotFromExpectation({
            departmentId,
            place,
            expectation: slot.expectation,
            state: mapCoverageState(slot.state),
            filledCount: slot.filledCount,
            fillingAssignmentIds: slot.fillingAssignmentIds,
            sourceItemIds: sourceIdsByKey.get(projected.need.identity.occurrenceKey),
            occurrenceKey: projected.need.identity.occurrenceKey,
          }),
        );
      }

      for (const expectation of unresolvable) {
        const identity = coverageNeedOccurrenceKey({
          facilityId: facts.facilityId,
          serviceDate: facts.serviceDate,
          departmentId,
          spaceId: place.spaceId,
          unitId: place.unitId,
          roleKey: expectation.roleKey,
          cycleStableKey: expectation.cycleStableKey,
        });
        const unresolvedSlot = slotFromExpectation({
          departmentId,
          place,
          expectation,
          state: "unavailable",
          filledCount: 0,
          fillingAssignmentIds: [],
          sourceItemIds: [expectation.sourceItemId ?? expectation.id],
          occurrenceKey: identity.occurrenceKey,
        });
        const index = slots.findIndex((row) => row.occurrenceKey === identity.occurrenceKey);
        if (index < 0) {
          slots.push(unresolvedSlot);
          continue;
        }
        const current = slots[index]!;
        const sourceItemIds = [
          ...new Set([...(current.sourceItemIds ?? []), ...(unresolvedSlot.sourceItemIds ?? [])]),
        ];
        slots[index] =
          expectation.requiredCount > current.requiredCount
            ? { ...unresolvedSlot, sourceItemIds }
            : { ...current, state: "unavailable", filledCount: 0, fillingAssignmentIds: [], sourceItemIds };
      }
    }
  }

  if (evaluatedDepartments === 0 && ambiguousDepartments > 0) {
    return {
      availability: unavailable("coverage_interval_ambiguous"),
      slots: [],
      observedEpisodes: episodes,
      partialIntervalAmbiguity: false,
    };
  }

  slots.sort((left, right) =>
    (left.departmentId ?? "").localeCompare(right.departmentId ?? "") ||
    (left.spaceId ?? "").localeCompare(right.spaceId ?? "") ||
    left.roleKey.localeCompare(right.roleKey) ||
    (left.cycleStableKey ?? "").localeCompare(right.cycleStableKey ?? ""),
  );
  return {
    availability: evaluated(),
    slots,
    observedEpisodes: episodes,
    partialIntervalAmbiguity: ambiguousDepartments > 0 && evaluatedDepartments > 0,
  };
}
