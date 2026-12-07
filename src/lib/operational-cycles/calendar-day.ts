import type { GoverningActivation } from "@/lib/calendar-activation/governing";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import type { OperationalCycleDefinition } from "./types";
import { resolveCycleWindowInstants } from "./cycle-windows";

type ResponsibleSpace = { id: string; unitId: string | null };

/** Preserve the original instants on an established date even if the facility later changes zone. */
export function publishedCycleWindow(
  cycle: OperationalCycleDefinition,
  operationalDateKey: string,
  facilityTimezone?: string | null,
) {
  if (cycle.calendarApproval) {
    if (cycle.calendarApproval.serviceDateKey !== operationalDateKey) return null;
    return {
      startsAt: new Date(cycle.calendarApproval.startsAt),
      endsAt: new Date(cycle.calendarApproval.endsAt),
    };
  }
  if (!cycle.startLocal || !cycle.endLocal) return null;
  return resolveCycleWindowInstants({
    operationalDateKey,
    facilityTimezone,
    startLocal: cycle.startLocal,
    endLocal: cycle.endLocal,
    overnight: cycle.overnight,
  });
}

/**
 * Materialize just the two affected root scopes, without changing the approved source versions.
 * A room exception splits an all-places or parent Unit period into explicit surviving locations.
 * Keeping that parent Unit on the original would add its selected room back during planning.
 */
export function projectCalendarDay(input: {
  serviceDateKey: string;
  approval: Pick<
    GoverningActivation,
    | "id"
    | "place"
    | "ordinaryStableKey"
    | "alternativeStableKey"
    | "alternativePeriodId"
    | "alternative"
    | "timezone"
    | "reviewRequired"
    | "responsibleSpaceIds"
  >;
  ordinary: readonly OperationalCycleDefinition[];
  replacement: OperationalCycleDefinition;
  spaces: readonly ResponsibleSpace[];
  units: readonly { id: string }[];
  historical?: boolean;
}): OperationalCycleDefinition[] {
  const { approval, replacement, serviceDateKey, spaces, units } = input;
  const target = approval.place;
  const window = approval.alternative.periods.find((row) => row.id === approval.alternativePeriodId);
  if (
    !window?.startsAt ||
    !window.endsAt ||
    replacement.id !== approval.alternativePeriodId ||
    replacement.stableKey !== approval.alternativeStableKey ||
    replacement.status === "DRAFT" ||
    replacement.nodeKind !== "PERIOD" ||
    replacement.parentStableKey
  ) {
    throw new Error("The approved Calendar period is unavailable. Review the saved decision.");
  }
  // Only the rooms in the approved comparison participate. A moved room cannot carry an
  // approval to a different Unit or receive both periods from its new parent.
  const excluded = new Set(approval.responsibleSpaceIds);
  if (target.kind === "SPACE" && (excluded.size !== 1 || !excluded.has(target.id))) {
    throw new Error("The approved Calendar location is unavailable. Review the saved decision.");
  }
  const liveParents = new Map(spaces.map((space) => [space.id, space.unitId]));
  const unitEligible =
    target.kind === "UNIT" && (input.historical || units.some((unit) => unit.id === target.id));
  const includedSpaces = approval.responsibleSpaceIds.filter(
    (id) =>
      input.historical ||
      (liveParents.get(id) === target.unitId && (target.kind === "SPACE" || unitEligible)),
  );
  const affectedParents = new Set([
    target.unitId,
    ...approval.responsibleSpaceIds.map((id) => liveParents.get(id)),
  ]);
  const output: OperationalCycleDefinition[] = [];
  for (const cycle of input.ordinary) {
    if (cycle.stableKey === approval.alternativeStableKey) {
      // A later weekly publication cannot silently displace another room's version.
      throw new Error(
        "Another period now uses the approved Calendar identity. Review the competing versions.",
      );
    }
    if (cycle.stableKey !== approval.ordinaryStableKey) {
      output.push(cycle);
      continue;
    }
    const all = cycle.locationMode === "ALL_DEPARTMENT_UNITS";
    const survivingUnits = (all ? units.map((unit) => unit.id) : cycle.unitIds).filter(
      (id) => !affectedParents.has(id),
    );
    const survivingSpaces = new Set(all ? spaces.map((space) => space.id) : cycle.spaceIds);
    for (const space of spaces) {
      if (space.unitId && cycle.unitIds.includes(space.unitId)) survivingSpaces.add(space.id);
    }
    for (const spaceId of excluded) survivingSpaces.delete(spaceId);
    if (survivingUnits.length || survivingSpaces.size) {
      output.push({
        ...cycle,
        calendarScopeAdjusted: true,
        locationMode: "EXPLICIT_UNITS",
        unitIds: survivingUnits,
        spaceIds: [...survivingSpaces],
      });
    }
  }
  if (!unitEligible && !includedSpaces.length) return output;
  const date = facilityLocalDateToServiceDate(serviceDateKey);
  output.push({
    ...replacement,
    locationMode: "EXPLICIT_UNITS",
    unitIds: unitEligible ? [target.id] : [],
    spaceIds: includedSpaces,
    applicableDaysOfWeek: [date.getUTCDay()],
    effectiveFrom: date,
    effectiveTo: date,
    calendarApproval: {
      id: approval.id,
      reviewRequired: approval.reviewRequired,
      serviceDateKey,
      timezone: approval.timezone,
      startsAt: window.startsAt,
      endsAt: window.endsAt,
      coverageItemIds: approval.alternative.coverage
        .filter((need) => need.cycleStableKey === approval.alternativeStableKey)
        .map((need) => need.sourceItemId),
    },
  });
  return output.sort(
    (a, b) =>
      a.displaySequence - b.displaySequence ||
      a.stableKey.localeCompare(b.stableKey) ||
      a.id.localeCompare(b.id),
  );
}
