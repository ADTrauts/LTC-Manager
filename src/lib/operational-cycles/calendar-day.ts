import type {
  CalendarDecisionBoard,
  GoverningActivation,
  GoverningNeed,
  GoverningPeriod,
} from "@/lib/calendar-activation/governing";
import {
  facilityLocalDateToServiceDate,
  formatFacilityLocalDate,
  getFacilityLocalParts,
  isValidIanaTimezone,
  parseFacilityLocalScheduledStartOnDate,
  toServiceDateKey,
} from "@/lib/operational-time";
import { parseLocalTime } from "@/lib/operational-time/local-window";

import { isCanonicalCycleLocationMode } from "./effective-cycle-spaces";
import { isApplicableWeekday, isStructurallyOvernight, resolveCycleWindowInstants } from "./cycle-windows";
import type { OperationalCycleDefinition } from "./types";

type ResponsibleSpace = { id: string; unitId: string | null };
// A verified parent (e.g. a floor) can locate a Space without granting Unit-level work.
// The caller supplies only authorized Units and independently verified parent identities.
type CalendarUnit = { id: string; actionable?: boolean };

export type CalendarApprovalPin = {
  id: string;
  reviewRequired?: boolean;
  serviceDateKey: string;
  timezone: string;
  startsAt: string;
  endsAt: string;
  coverageItemIds: string[];
};

export type CalendarDayCycle = OperationalCycleDefinition & {
  calendarApproval?: CalendarApprovalPin;
};

export type CalendarDayProjectionInput = {
  board: CalendarDecisionBoard;
  source: {
    board: CalendarDecisionBoard;
    activations: readonly GoverningActivation[];
  };
  ordinary: readonly OperationalCycleDefinition[];
  replacement: OperationalCycleDefinition | null;
  spaces: readonly ResponsibleSpace[];
  units: readonly CalendarUnit[];
};

function refuse(message = "The Calendar day projection needs review."): never {
  throw new Error(message);
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isActivationList(value: unknown): value is readonly GoverningActivation[] {
  return Array.isArray(value);
}

function isCycleList(value: unknown): value is readonly OperationalCycleDefinition[] {
  return Array.isArray(value);
}

function isSpaceList(value: unknown): value is readonly ResponsibleSpace[] {
  return Array.isArray(value);
}

function isUnitList(value: unknown): value is readonly CalendarUnit[] {
  return Array.isArray(value);
}

function parseCivilDate(serviceDateKey: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDateKey)) {
    refuse("The Calendar service date is not a valid civil day.");
  }
  let serviceDate: Date;
  try {
    serviceDate = facilityLocalDateToServiceDate(serviceDateKey);
  } catch {
    refuse("The Calendar service date is not a valid civil day.");
  }
  if (toServiceDateKey(serviceDate) !== serviceDateKey) {
    refuse("The Calendar service date is not a valid civil day.");
  }
  return serviceDate;
}

function nextCivilDate(serviceDateKey: string): string {
  const next = parseCivilDate(serviceDateKey);
  next.setUTCDate(next.getUTCDate() + 1);
  return toServiceDateKey(next);
}

function sameBoard(left: CalendarDecisionBoard, right: CalendarDecisionBoard): boolean {
  return (
    nonempty(left.facilityId) &&
    nonempty(left.departmentId) &&
    nonempty(left.serviceDateKey) &&
    left.facilityId === right.facilityId &&
    left.departmentId === right.departmentId &&
    left.serviceDateKey === right.serviceDateKey
  );
}

function cloneCycle(cycle: OperationalCycleDefinition): CalendarDayCycle {
  return {
    ...cycle,
    applicableDaysOfWeek: [...cycle.applicableDaysOfWeek],
    effectiveFrom: new Date(cycle.effectiveFrom),
    effectiveTo: cycle.effectiveTo ? new Date(cycle.effectiveTo) : null,
    unitIds: [...cycle.unitIds],
    spaceIds: [...cycle.spaceIds],
    expectedMilestones: [...cycle.expectedMilestones],
    milestoneTimes: cycle.milestoneTimes.map((row) => ({ ...row })),
    keyTimeGroups: cycle.keyTimeGroups.map((group) => ({
      ...group,
      spaceIds: [...group.spaceIds],
    })),
  };
}

function indexUnits(units: readonly CalendarUnit[]): Set<string> {
  const ids = new Set<string>();
  for (const unit of units) {
    if (
      !nonempty(unit?.id) ||
      ids.has(unit.id) ||
      (unit.actionable !== undefined && typeof unit.actionable !== "boolean")
    ) {
      refuse("The Calendar location list is incomplete or ambiguous.");
    }
    ids.add(unit.id);
  }
  return ids;
}

function indexSpaces(spaces: readonly ResponsibleSpace[]): Map<string, string | null> {
  const parents = new Map<string, string | null>();
  for (const space of spaces) {
    if (!nonempty(space?.id) || parents.has(space.id)) {
      refuse("The Calendar location list is incomplete or ambiguous.");
    }
    if (space.unitId !== null && !nonempty(space.unitId)) {
      refuse("The Calendar room has an invalid parent.");
    }
    parents.set(space.id, space.unitId);
  }
  return parents;
}

function roomsOfUnit(
  unitId: string,
  spaces: readonly ResponsibleSpace[],
): string[] {
  return spaces.filter((space) => space.unitId === unitId).map((space) => space.id);
}

function cycleCoversSpace(
  cycle: OperationalCycleDefinition,
  spaceId: string,
  unitId: string | null,
): boolean {
  if (cycle.nodeKind !== "PERIOD") return false;
  if (cycle.locationMode === "ALL_DEPARTMENT_UNITS") return true;
  if (cycle.locationMode !== "EXPLICIT_UNITS") return false;
  if (cycle.spaceIds.includes(spaceId)) return true;
  return Boolean(unitId && cycle.unitIds.includes(unitId));
}

function cycleCoversUnit(
  cycle: OperationalCycleDefinition,
  unitId: string,
): boolean {
  if (cycle.nodeKind !== "PERIOD") return false;
  if (cycle.locationMode === "ALL_DEPARTMENT_UNITS") return true;
  if (cycle.locationMode !== "EXPLICIT_UNITS") return false;
  // CAL-04 treats a Unit selection separately from a list of its individual Spaces.
  return cycle.unitIds.includes(unitId);
}

function uniquePublishedRoot(
  rows: readonly OperationalCycleDefinition[],
  id: string,
  stableKey: string,
  role: string,
): OperationalCycleDefinition {
  const byId = rows.filter((row) => row.id === id);
  const byKey = rows.filter((row) => row.stableKey === stableKey);
  if (byId.length !== 1 || byKey.length !== 1 || byId[0] !== byKey[0]) {
    refuse(`The ${role} Calendar period is missing, duplicated, or no longer the saved version.`);
  }
  const row = byId[0]!;
  if (row.status === "RETIRED") {
    refuse(`The ${role} Calendar period is retired and cannot govern this future date.`);
  }
  if (row.status !== "PUBLISHED" || row.nodeKind !== "PERIOD" || row.parentStableKey) {
    refuse(`The ${role} Calendar period is not a published root.`);
  }
  if (row.locationInheritFromParent || !isCanonicalCycleLocationMode(row.locationMode)) {
    refuse(`The ${role} Calendar period has an unsupported location scope.`);
  }
  if (row.expectedMilestones.length || row.milestoneTimes.length || row.keyTimeGroups.length) {
    refuse(`The ${role} Calendar period carries milestone configuration that cannot follow this swap.`);
  }
  return row;
}

function assertEffective(
  cycle: OperationalCycleDefinition,
  day: Date,
  board: CalendarDecisionBoard,
  timezone: string,
  ordinary: boolean,
): void {
  const from = cycle.effectiveFrom?.getTime();
  const to = cycle.effectiveTo === null ? null : cycle.effectiveTo?.getTime();
  if (
    !Number.isFinite(from) || from > day.getTime() ||
    (to !== null && (!Number.isFinite(to) || to < day.getTime()))
  ) {
    refuse("The selected Calendar period is outside its published dates.");
  }
  const days = cycle.applicableDaysOfWeek;
  if (
    !Array.isArray(days) || !days.length ||
    days.some((n) => !Number.isInteger(n) || n < 0 || n > 6) ||
    isApplicableWeekday(days, board.serviceDateKey, timezone) !== ordinary
  ) {
    refuse("The ordinary and alternative weekdays need review.");
  }
}

function snapshotPeriod(
  activation: GoverningActivation,
  side: "ordinary" | "alternative",
): GoverningPeriod {
  const id = side === "ordinary" ? activation.ordinaryPeriodId : activation.alternativePeriodId;
  const key = side === "ordinary" ? activation.ordinaryStableKey : activation.alternativeStableKey;
  const periods = activation[side].periods.filter(
    (period) => period.id === id && period.stableKey === key,
  );
  if (periods.length !== 1) {
    refuse("The saved Calendar period identity is incomplete.");
  }
  const period = periods[0]!;
  if (period.parentStableKey !== null || !period.startsAt || !period.endsAt) {
    refuse("The saved Calendar period is not a complete root window.");
  }
  return period;
}

function assertPin(
  pin: string,
  clock: string | null,
  dateKey: string,
  timezone: string,
): void {
  const wall = parseLocalTime(clock);
  const instant = new Date(pin);
  if (
    !wall || !Number.isFinite(instant.getTime()) || instant.toISOString() !== pin ||
    instant.getUTCSeconds() !== 0 || instant.getUTCMilliseconds() !== 0
  ) {
    refuse("The saved Calendar window cannot be placed on this date.");
  }
  const parts = getFacilityLocalParts(instant, timezone);
  if (formatFacilityLocalDate(parts) !== dateKey) {
    refuse("The saved Calendar window cannot be placed on this date.");
  }
  if (parts.hour === wall.hours && parts.minute === wall.minutes) return;
  const mapped = parseFacilityLocalScheduledStartOnDate(clock, dateKey, timezone);
  if (mapped?.toISOString() !== instant.toISOString()) {
    refuse("The saved Calendar window cannot be placed on this date.");
  }
}

function assertSavedWindow(
  cycle: OperationalCycleDefinition,
  period: GoverningPeriod,
  serviceDateKey: string,
  timezone: string,
): void {
  if (
    cycle.id !== period.id ||
    cycle.stableKey !== period.stableKey ||
    cycle.version !== period.version ||
    cycle.startLocal !== period.startLocal ||
    cycle.endLocal !== period.endLocal ||
    cycle.overnight !== period.overnight
  ) {
    refuse("The published Calendar period no longer matches the saved version.");
  }
  if (!cycle.startLocal || !cycle.endLocal || !period.startsAt || !period.endsAt) {
    refuse("The published Calendar period is missing its local hours.");
  }
  if (isStructurallyOvernight(cycle.startLocal, cycle.endLocal, false) && !cycle.overnight) {
    refuse("The published Calendar period overnight facts do not match the saved window.");
  }
  // Both occurrences of a repeated wall minute are valid. Preserve the reader's
  // absolute pins and check their civil placement, including the spring gap.
  if (Date.parse(period.endsAt) <= Date.parse(period.startsAt)) {
    refuse("The published Calendar window must have positive duration.");
  }
  const nextDay = nextCivilDate(serviceDateKey);
  assertPin(period.startsAt, cycle.startLocal, serviceDateKey, timezone);
  assertPin(period.endsAt, cycle.endLocal, cycle.overnight ? nextDay : serviceDateKey, timezone);
}

function assertNoDependents(
  ordinary: readonly OperationalCycleDefinition[],
  ordinaryKey: string,
  replacementKey: string,
): void {
  for (const cycle of ordinary) {
    if (cycle.parentStableKey === ordinaryKey || cycle.parentStableKey === replacementKey) {
      refuse("A dependent Phase or Key Point cannot follow this Calendar swap.");
    }
  }
}

function assertPlace(
  activation: GoverningActivation,
  ordinary: OperationalCycleDefinition,
  replacement: OperationalCycleDefinition,
  spaces: readonly ResponsibleSpace[],
  parents: Map<string, string | null>,
  knownUnits: Set<string>,
  actionableUnits: Set<string>,
): string[] {
  const place = activation.place;
  if (place.kind !== "UNIT" && place.kind !== "SPACE") {
    refuse("The approved Calendar place is unavailable.");
  }
  if (activation.placeKey !== `${place.kind}:${place.id}`) {
    refuse("The approved Calendar place is unavailable.");
  }
  const responsible = [...activation.responsibleSpaceIds];
  if (new Set(responsible).size !== responsible.length) {
    refuse("The approved Calendar rooms are ambiguous.");
  }

  if (place.kind === "SPACE") {
    if (responsible.length !== 1 || responsible[0] !== place.id) {
      refuse("The approved Calendar location is unavailable.");
    }
    if (!parents.has(place.id)) {
      refuse("The selected room is missing and needs review.");
    }
    const liveParent = parents.get(place.id) ?? null;
    if (liveParent !== place.unitId) {
      refuse("The selected room moved and needs review.");
    }
    if (liveParent !== null && !knownUnits.has(liveParent)) {
      refuse("The selected room is missing its parent Unit.");
    }
    const targetUnit = liveParent !== null && actionableUnits.has(liveParent) ? liveParent : null;
    if (!cycleCoversSpace(ordinary, place.id, targetUnit)) {
      refuse("The ordinary period does not include the selected room.");
    }
    if (!cycleCoversSpace(replacement, place.id, targetUnit)) {
      refuse("The replacement period does not include the selected room.");
    }
    return [place.id];
  }

  if (place.unitId !== place.id || !actionableUnits.has(place.id)) {
    refuse("The selected Unit is missing and needs review.");
  }
  const liveRooms = roomsOfUnit(place.id, spaces);
  if (liveRooms.some((id) => !parents.has(id))) {
    refuse("The selected Unit membership is ambiguous.");
  }
  const captured = [...responsible].sort();
  const current = [...liveRooms].sort();
  if (captured.length !== current.length || captured.some((id, index) => id !== current[index])) {
    refuse("The selected Unit membership changed and needs review.");
  }
  for (const roomId of responsible) {
    if (parents.get(roomId) !== place.id) {
      refuse("A captured Unit room moved and needs review.");
    }
  }
  if (!cycleCoversUnit(ordinary, place.id)) {
    refuse("The ordinary period does not include the selected Unit.");
  }
  if (!cycleCoversUnit(replacement, place.id)) {
    refuse("The replacement period does not include the selected Unit.");
  }
  return responsible;
}

function survivingOrdinary(
  cycle: OperationalCycleDefinition,
  excluded: ReadonlySet<string>,
  affectedParents: ReadonlySet<string | null>,
  spaces: readonly ResponsibleSpace[],
  actionableUnits: ReadonlySet<string>,
): CalendarDayCycle | null {
  const all = cycle.locationMode === "ALL_DEPARTMENT_UNITS";
  const survivingUnits = (all ? [...actionableUnits] : cycle.unitIds).filter(
    (id) => !affectedParents.has(id) && actionableUnits.has(id),
  );
  const survivingSpaces = new Set(all ? spaces.map((space) => space.id) : cycle.spaceIds);
  for (const space of spaces) {
    if (space.unitId && actionableUnits.has(space.unitId) && cycle.unitIds.includes(space.unitId)) {
      survivingSpaces.add(space.id);
    }
  }
  for (const spaceId of excluded) survivingSpaces.delete(spaceId);
  if (!survivingUnits.length && !survivingSpaces.size) return null;
  return {
    ...cloneCycle(cycle),
    locationMode: "EXPLICIT_UNITS",
    unitIds: survivingUnits,
    spaceIds: [...survivingSpaces],
  };
}

/**
 * Preserve saved replacement instants on the approved date, even if the facility
 * later uses another zone. Ordinary Cycles keep the normal window resolver.
 */
export function publishedCycleWindow(
  cycle: CalendarDayCycle,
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
 * Project which published Cycles govern one already-authorized facility date.
 * The caller supplies a trusted reader scope; this function does not load or
 * authorize tenant data.
 */
export function projectCalendarDay(input: CalendarDayProjectionInput): CalendarDayCycle[] {
  if (!input?.board || !input.source?.board || !isActivationList(input.source.activations)) {
    refuse("The Calendar day source is missing.");
  }
  if (!sameBoard(input.board, input.source.board)) {
    refuse("The Calendar day scope does not match the trusted reader.");
  }
  const serviceDate = parseCivilDate(input.board.serviceDateKey);
  if (!isCycleList(input.ordinary) || !isSpaceList(input.spaces) || !isUnitList(input.units)) {
    refuse("The Calendar day inputs are incomplete.");
  }

  // An earlier projection has already removed part of the ordinary scope.
  // On withdrawal, only a fresh set of published definitions can restore it.
  if (
    input.ordinary.some((row) => !row || "calendarApproval" in row) ||
    (input.replacement && "calendarApproval" in input.replacement)
  ) {
    refuse("Calendar needs fresh published Cycles for this date.");
  }
  const activations = input.source.activations;
  if (activations.length === 0) {
    return input.ordinary.map((cycle) => cloneCycle(cycle));
  }
  if (activations.length !== 1) {
    refuse("More than one Calendar decision cannot govern the same date.");
  }

  const activation = activations[0];
  if (!activation) refuse("The governing Calendar decision is missing.");
  if (!input.replacement) {
    refuse("The approved replacement period is missing.");
  }
  if (!isValidIanaTimezone(activation.timezone)) {
    refuse("The saved Calendar timezone is unavailable.");
  }

  const units = indexUnits(input.units);
  const actionableUnits = new Set(input.units.filter((u) => u.actionable !== false).map((u) => u.id));
  const parents = indexSpaces(input.spaces);
  const ordinaryPeriod = snapshotPeriod(activation, "ordinary");
  const alternativePeriod = snapshotPeriod(activation, "alternative");
  if (activation.ordinaryPeriodId === activation.alternativePeriodId) {
    refuse("The ordinary and replacement Calendar periods must be distinct.");
  }
  if (activation.ordinaryStableKey === activation.alternativeStableKey) {
    refuse("The ordinary and replacement Calendar periods must be distinct.");
  }

  const ordinaryRoot = uniquePublishedRoot(
    input.ordinary,
    activation.ordinaryPeriodId,
    activation.ordinaryStableKey,
    "ordinary",
  );
  if (input.ordinary.some((cycle) =>
    cycle.stableKey === activation.alternativeStableKey || cycle.id === activation.alternativePeriodId
  )) {
    refuse("Another period now uses the approved Calendar identity.");
  }
  const replacementRoot = uniquePublishedRoot(
    [input.replacement],
    activation.alternativePeriodId,
    activation.alternativeStableKey,
    "replacement",
  );

  assertEffective(ordinaryRoot, serviceDate, input.board, activation.timezone, true);
  assertEffective(replacementRoot, serviceDate, input.board, activation.timezone, false);
  assertSavedWindow(ordinaryRoot, ordinaryPeriod, input.board.serviceDateKey, activation.timezone);
  assertSavedWindow(
    replacementRoot,
    alternativePeriod,
    input.board.serviceDateKey,
    activation.timezone,
  );
  assertNoDependents(input.ordinary, activation.ordinaryStableKey, activation.alternativeStableKey);

  const selectedRooms = assertPlace(
    activation,
    ordinaryRoot,
    replacementRoot,
    input.spaces,
    parents,
    units,
    actionableUnits,
  );
  const excluded = new Set(selectedRooms);
  const affectedParents = new Set<string | null>([
    activation.place.unitId,
    ...selectedRooms.map((id) => parents.get(id) ?? null),
  ]);

  const output: CalendarDayCycle[] = [];
  for (const cycle of input.ordinary) {
    if (cycle.stableKey !== activation.ordinaryStableKey) {
      output.push(cloneCycle(cycle));
      continue;
    }
    const surviving = survivingOrdinary(
      cycle,
      excluded,
      affectedParents,
      input.spaces,
      actionableUnits,
    );
    if (surviving) output.push(surviving);
  }

  const coverageItemIds = activation.alternative.coverage
    .filter((need: GoverningNeed) => need.cycleStableKey === activation.alternativeStableKey)
    .map((need: GoverningNeed) => need.sourceItemId);

  output.push({
    ...cloneCycle(replacementRoot),
    locationMode: "EXPLICIT_UNITS",
    unitIds: activation.place.kind === "UNIT" ? [activation.place.id] : [],
    spaceIds: [...selectedRooms],
    applicableDaysOfWeek: [serviceDate.getUTCDay()],
    effectiveFrom: serviceDate,
    effectiveTo: new Date(serviceDate),
    calendarApproval: {
      id: activation.id,
      reviewRequired: activation.reviewRequired === true,
      serviceDateKey: input.board.serviceDateKey,
      timezone: activation.timezone,
      startsAt: alternativePeriod.startsAt!,
      endsAt: alternativePeriod.endsAt!,
      coverageItemIds,
    },
  });
  return output;
}
