import type {
  CalendarDecisionBoard,
  GoverningActivation,
  GoverningNeed,
  GoverningPeriod,
} from "@/lib/calendar-activation/governing";
import type { PreviewTemplate } from "@/lib/calendar-preview/comparison";
import {
  projectCalendarDay,
  publishedCycleWindow,
  type CalendarDayCycle,
  type CalendarDayProjectionInput,
} from "@/lib/operational-cycles/calendar-day";
import { buildCyclesByStableKey, cycleLocationOwner } from "@/lib/operational-cycles/effective-cycle-spaces";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import {
  facilityLocalDateToServiceDate,
  getFacilityLocalParts,
  isValidIanaTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { formatLocalTime, parseLocalTime } from "@/lib/operational-time/local-window";
import {
  assertValidResponsibilityWindow,
  resolveAssignmentWindow,
  resolveCoverageAssignmentWindow,
  responsibilityWindowsOverlap,
} from "@/lib/scheduling/operational-assignments/responsibility-window";

import { matchCoverageItemToLocation } from "./match-expectation";
import {
  flattenCoverageTemplateItems,
  isCoverageTemplateEffectiveOnDate,
} from "./publication";
import type { CoverageExpectationItemInput } from "./types";

export type CalendarCoverageInput = CalendarDayProjectionInput & {
  timezone: string;
  coverage: {
    board: CalendarDecisionBoard;
    templates: readonly PreviewTemplate[];
  };
};

type ResponsibleSpace = CalendarDayProjectionInput["spaces"][number];
type CalendarUnit = CalendarDayProjectionInput["units"][number];
type LocatedItem = CoverageExpectationItemInput & {
  startsAtLocal: string | null;
  endsAtLocal: string | null;
};
type PlaceTarget = {
  kind: "UNIT" | "SPACE";
  unitId: string | null;
  spaceId: string | null;
};
type WindowPins = {
  startsAt: string | null;
  endsAt: string | null;
  startLocal: string | null;
  endLocal: string | null;
};

function refuse(): never {
  throw new Error("The Calendar Coverage projection needs review.");
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isBoard(value: unknown): value is CalendarDecisionBoard {
  if (!value || typeof value !== "object") return false;
  const board = value as CalendarDecisionBoard;
  return nonempty(board.facilityId) && nonempty(board.departmentId) && nonempty(board.serviceDateKey);
}

function sameBoard(left: CalendarDecisionBoard, right: CalendarDecisionBoard): boolean {
  return (
    isBoard(left) &&
    isBoard(right) &&
    left.facilityId === right.facilityId &&
    left.departmentId === right.departmentId &&
    left.serviceDateKey === right.serviceDateKey
  );
}

function parseCivilDate(serviceDateKey: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDateKey)) refuse();
  try {
    const serviceDate = facilityLocalDateToServiceDate(serviceDateKey);
    if (toServiceDateKey(serviceDate) !== serviceDateKey) refuse();
  } catch {
    refuse();
  }
}

function requireFacilityZone(timezone: unknown): string {
  if (typeof timezone !== "string" || !timezone.trim() || !isValidIanaTimezone(timezone)) {
    refuse();
  }
  return timezone;
}

function asArray<T>(value: unknown): readonly T[] {
  if (!Array.isArray(value)) refuse();
  return value as readonly T[];
}

function positiveCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) refuse();
  return value;
}

function clockOrNull(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !parseLocalTime(value)) refuse();
  return value;
}

function localClock(value: Date | null, timezone: string): string | null {
  if (!value) return null;
  const { hour, minute } = getFacilityLocalParts(value, timezone);
  return formatLocalTime({ hours: hour, minutes: minute });
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function normalizeTarget(item: { unitId?: string | null; spaceId?: string | null }): PlaceTarget {
  for (const id of [item.unitId, item.spaceId]) {
    if (id != null && (!nonempty(id) || id !== id.trim())) refuse();
  }
  const { spaceId, unitId } = item;
  if (spaceId) return { kind: "SPACE", unitId: null, spaceId };
  if (unitId) return { kind: "UNIT", unitId, spaceId: null };
  refuse();
}

function cycleKeys(item: { applicableOperationalCycleStableKeys?: readonly string[] }): string[] {
  if (!Array.isArray(item.applicableOperationalCycleStableKeys)) refuse();
  return item.applicableOperationalCycleStableKeys.map((key) => {
    if (!nonempty(key)) refuse();
    return key.trim();
  });
}

function indexUnits(units: readonly CalendarUnit[]): {
  known: Set<string>;
  actionable: Set<string>;
} {
  const known = new Set<string>();
  const actionable = new Set<string>();
  for (const unit of units) {
    if (!nonempty(unit?.id) || known.has(unit.id)) refuse();
    if (unit.actionable !== undefined && typeof unit.actionable !== "boolean") refuse();
    known.add(unit.id);
    if (unit.actionable !== false) actionable.add(unit.id);
  }
  return { known, actionable };
}

function indexSpaces(spaces: readonly ResponsibleSpace[]): Map<string, string | null> {
  const parents = new Map<string, string | null>();
  for (const space of spaces) {
    if (!nonempty(space?.id) || parents.has(space.id)) refuse();
    if (space.unitId !== null && !nonempty(space.unitId)) refuse();
    parents.set(space.id, space.unitId);
  }
  return parents;
}

function periodAppliesToSpace(
  cycle: OperationalCycleDefinition,
  spaceId: string,
  parentUnitId: string | null,
  actionable: ReadonlySet<string>,
): boolean {
  if (cycle.nodeKind !== "PERIOD") return false;
  if (cycle.locationMode === "ALL_DEPARTMENT_UNITS") return true;
  if (cycle.locationMode !== "EXPLICIT_UNITS") return false;
  if (cycle.spaceIds.includes(spaceId)) return true;
  return Boolean(parentUnitId && actionable.has(parentUnitId) && cycle.unitIds.includes(parentUnitId));
}

function periodAppliesToUnit(
  cycle: OperationalCycleDefinition,
  unitId: string,
  actionable: ReadonlySet<string>,
): boolean {
  if (!actionable.has(unitId) || cycle.nodeKind !== "PERIOD") return false;
  if (cycle.locationMode === "ALL_DEPARTMENT_UNITS") return true;
  if (cycle.locationMode !== "EXPLICIT_UNITS") return false;
  return cycle.unitIds.includes(unitId);
}

/** The publication owner compares day keys. Validate them before its string comparisons. */
function publicationDay(value: PreviewTemplate["effectiveFrom"]): string | null {
  if (value === null) return null;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) refuse();
    return toServiceDateKey(value);
  }
  if (!nonempty(value)) refuse();
  const day = value.slice(0, 10);
  parseCivilDate(day);
  if (value !== day && !/^T00:00:00(?:\.000)?Z$/.test(value.slice(10))) refuse();
  return day;
}

function eligibleTemplates(
  templates: readonly PreviewTemplate[],
  serviceDateKey: string,
): PreviewTemplate[] {
  const selected: PreviewTemplate[] = [];
  const keys = new Set<string>();
  const ids = new Set<string>();
  for (const template of templates) {
    if (!template || typeof template !== "object") refuse();
    if (!nonempty(template.id) || !nonempty(template.stableKey)) refuse();
    if (!Number.isSafeInteger(template.version) || template.version <= 0) refuse();
    if (!Array.isArray(template.items) || typeof template.isActive !== "boolean") refuse();
    if (!["PUBLISHED", "DRAFT", "RETIRED"].includes(template.status)) refuse();
    const from = publicationDay(template.effectiveFrom);
    const to = publicationDay(template.effectiveTo);
    if (from && to && from > to) refuse();
    if (ids.has(template.id)) refuse();
    ids.add(template.id);
    if (!isCoverageTemplateEffectiveOnDate(template, serviceDateKey)) continue;
    if (keys.has(template.stableKey)) refuse();
    keys.add(template.stableKey);
    selected.push(template);
  }
  return selected;
}

function locateItems(templates: readonly PreviewTemplate[]): LocatedItem[] {
  const clocks = new Map<string, { startsAtLocal: string | null; endsAtLocal: string | null }>();
  const sourceIds = new Set<string>();
  for (const template of templates) {
    for (const item of template.items) {
      if (!item || typeof item !== "object" || !nonempty(item.id) || sourceIds.has(item.id)) refuse();
      sourceIds.add(item.id);
      if (!nonempty(item.roleKey) || !nonempty(item.roleLabel)) refuse();
      positiveCount(item.requiredCount);
      cycleKeys(item);
      clocks.set(item.id, {
        startsAtLocal: clockOrNull(item.startsAtLocal),
        endsAtLocal: clockOrNull(item.endsAtLocal),
      });
    }
  }
  return flattenCoverageTemplateItems(templates).map((item) => {
    const source = clocks.get(item.id);
    if (!source) refuse();
    return { ...item, startsAtLocal: source.startsAtLocal, endsAtLocal: source.endsAtLocal };
  });
}

/** Index the complete day first. A Phase inherits location only. */
function locationIndex(cycles: readonly OperationalCycleDefinition[]) {
  const index = buildCyclesByStableKey(cycles);
  if (index.size !== cycles.length) refuse();
  for (const cycle of cycles) {
    if (!nonempty(cycle.stableKey) || !nonempty(cycle.label)) refuse();
    if (cycle.nodeKind === "PERIOD" && !cycleLocationOwner(cycle, index)) refuse();
  }
  return index;
}

function periodsForTarget(
  cycles: readonly CalendarDayCycle[],
  index: ReadonlyMap<string, OperationalCycleDefinition>,
  target: PlaceTarget,
  parents: Map<string, string | null>,
  actionable: ReadonlySet<string>,
): CalendarDayCycle[] {
  return cycles.filter((cycle) => {
    if (cycle.nodeKind !== "PERIOD") return false;
    const owner = cycleLocationOwner(cycle, index);
    if (!owner) refuse();
    if (target.kind === "SPACE" && target.spaceId) {
      return periodAppliesToSpace(owner, target.spaceId, parents.get(target.spaceId) ?? null, actionable);
    }
    return Boolean(target.unitId && periodAppliesToUnit(owner, target.unitId, actionable));
  });
}

/** Both offsets of a repeated local minute are possible. A saved offset can
 * disambiguate that minute, never change the date, clock or precision. */
function retainedBound(current: Date | null, saved: string | null, timezone: string): Date | null {
  if (!current || !saved || current.toISOString() === saved) return current;
  const pinned = new Date(saved);
  if (pinned.toISOString() !== saved || current.getUTCMilliseconds() !== pinned.getUTCMilliseconds()) refuse();
  const a = getFacilityLocalParts(current, timezone);
  const b = getFacilityLocalParts(pinned, timezone);
  if (a.year !== b.year || a.month !== b.month || a.day !== b.day ||
      a.hour !== b.hour || a.minute !== b.minute || a.second !== b.second) refuse();
  return pinned;
}

function resolveNeedWindow(
  serviceDateKey: string,
  item: LocatedItem,
  cycle: OperationalCycleDefinition | null,
  timezone: string,
  cycleWindow: { startsAt: Date; endsAt: Date } | null,
  saved?: GoverningNeed,
): WindowPins {
  let bounds: { startsAt: Date | null; endsAt: Date | null };
  if (saved && cycleWindow && (item.startsAtLocal || item.endsAtLocal)) {
    // Resolve the authored window before testing overlap. The default first
    // occurrence may not overlap a Cycle saved in the second occurrence.
    const raw = resolveAssignmentWindow(serviceDateKey, item.startsAtLocal, item.endsAtLocal, timezone);
    const startsAt = retainedBound(raw.startsAt, saved.startsAt, timezone);
    const endsAt = retainedBound(raw.endsAt, saved.endsAt, timezone);
    assertValidResponsibilityWindow(startsAt, endsAt);
    if (!responsibilityWindowsOverlap(startsAt, endsAt, cycleWindow.startsAt, cycleWindow.endsAt)) refuse();
    bounds = { startsAt, endsAt };
  } else {
    bounds = resolveCoverageAssignmentWindow(
      serviceDateKey,
      {
        startsAtLocal: item.startsAtLocal,
        endsAtLocal: item.endsAtLocal,
        cycleStableKey: cycle?.stableKey ?? null,
        cycleStartsAt: cycleWindow?.startsAt.toISOString() ?? null,
        cycleEndsAt: cycleWindow?.endsAt.toISOString() ?? null,
      },
      timezone,
    );
  }
  return {
    startsAt: iso(bounds.startsAt),
    endsAt: iso(bounds.endsAt),
    startLocal: localClock(bounds.startsAt, timezone),
    endLocal: localClock(bounds.endsAt, timezone),
  };
}

function cycleWindowOf(
  cycle: CalendarDayCycle | OperationalCycleDefinition,
  serviceDateKey: string,
  timezone: string,
): { startsAt: Date; endsAt: Date } {
  const window = publishedCycleWindow(cycle as CalendarDayCycle, serviceDateKey, timezone);
  if (!window) refuse();
  return window;
}

function savedPeriod(
  activation: GoverningActivation,
  side: "ordinary" | "alternative",
): GoverningPeriod {
  const id = side === "ordinary" ? activation.ordinaryPeriodId : activation.alternativePeriodId;
  const key = side === "ordinary" ? activation.ordinaryStableKey : activation.alternativeStableKey;
  const periods = activation[side].periods.filter((period) => period.id === id && period.stableKey === key);
  if (periods.length !== 1 || !periods[0]?.startsAt || !periods[0]?.endsAt) refuse();
  return periods[0]!;
}

function needIdentity(need: GoverningNeed): string {
  return JSON.stringify([
    need.sourceItemId,
    need.templateId,
    need.templateStableKey,
    need.templateVersion,
    need.roleKey,
    need.requiredCount,
    need.cycleStableKey,
    need.unitId,
    need.spaceId,
    need.startsAt,
    need.endsAt,
    need.startLocal,
    need.endLocal,
  ]);
}

function slotIdentity(need: GoverningNeed): string {
  return JSON.stringify([
    need.templateId,
    need.roleKey,
    need.cycleStableKey,
    need.unitId,
    need.spaceId,
  ]);
}

function assertNeedSet(needs: readonly GoverningNeed[], uniqueSlots = false): void {
  const identities = new Set<string>();
  const slots = new Set<string>();
  const sources = new Set<string>();
  for (const need of needs) {
    positiveCount(need.requiredCount);
    const identity = needIdentity(need);
    const slot = slotIdentity(need);
    const source = JSON.stringify([need.sourceItemId, need.cycleStableKey]);
    if (identities.has(identity) || sources.has(source) || (uniqueSlots && slots.has(slot))) refuse();
    identities.add(identity);
    slots.add(slot);
    sources.add(source);
  }
}

function sameNeedSet(left: readonly GoverningNeed[], right: readonly GoverningNeed[]): void {
  assertNeedSet(left, true);
  assertNeedSet(right, true);
  const a = left.map(needIdentity).sort();
  const b = right.map(needIdentity).sort();
  if (a.length !== b.length || a.some((value, index) => value !== b[index])) refuse();
}

function projectNeed(
  item: LocatedItem,
  cycle: OperationalCycleDefinition | null,
  target: PlaceTarget,
  window: WindowPins,
): GoverningNeed {
  return {
    sourceItemId: item.id,
    templateId: item.templateId,
    templateStableKey: item.templateStableKey,
    templateVersion: item.templateVersion,
    roleKey: item.roleKey,
    roleLabel: item.roleLabel,
    requiredCount: item.requiredCount,
    cycleStableKey: cycle?.stableKey ?? null,
    cycleLabel: cycle?.label ?? null,
    unitId: target.unitId,
    spaceId: target.spaceId,
    startsAt: window.startsAt,
    endsAt: window.endsAt,
    startLocal: window.startLocal,
    endLocal: window.endLocal,
  };
}

function reconcileSelectedNeeds(input: {
  activation: GoverningActivation;
  side: "ordinary" | "alternative";
  items: readonly LocatedItem[];
  cycle: OperationalCycleDefinition;
  cycleWindow: { startsAt: Date; endsAt: Date };
  departmentId: string;
  serviceDateKey: string;
  parents: Map<string, string | null>;
}): GoverningNeed[] {
  const { activation, side, cycle, parents } = input;
  const { place } = activation;
  const saved = activation[side].coverage
    .filter((need) => need.cycleStableKey === cycle.stableKey)
    .map((need) => {
      const target = normalizeTarget(need);
      if (need.spaceId && need.unitId && parents.get(need.spaceId) !== need.unitId) refuse();
      return { ...need, unitId: target.unitId, spaceId: target.spaceId };
    });
  const pins = new Map(saved.map((n) => [n.sourceItemId, n]));
  const fresh: GoverningNeed[] = [];
  // projectCalendarDay already established that both roots cover the selected
  // place and that a selected Unit's entire responsible room list is current.
  for (const item of input.items) {
    if (!cycleKeys(item).includes(cycle.stableKey)) continue;
    const target = normalizeTarget(item);
    const child = place.kind === "UNIT" && target.spaceId && parents.get(target.spaceId) === place.id;
    const matches = matchCoverageItemToLocation(item, {
      departmentId: input.departmentId,
      unitId: place.unitId,
      spaceId: place.kind === "SPACE" ? place.id : null,
    });
    if (!child && !matches) continue;
    if (place.kind === "SPACE" && target.kind === "UNIT") refuse();
    const window = resolveNeedWindow(
      input.serviceDateKey, item, cycle, activation.timezone, input.cycleWindow, pins.get(item.id),
    );
    fresh.push(projectNeed(item, cycle, target, window));
  }
  sameNeedSet(saved, fresh);
  return fresh;
}

function projectDayNeeds(input: {
  items: readonly LocatedItem[];
  cycles: readonly CalendarDayCycle[];
  parents: Map<string, string | null>;
  units: ReturnType<typeof indexUnits>;
  serviceDateKey: string;
  facilityTimezone: string;
  incoming: readonly GoverningNeed[];
}): GoverningNeed[] {
  const index = locationIndex(input.cycles);
  const needs: GoverningNeed[] = [];
  const seenSources = new Set<string>();

  const emit = (need: GoverningNeed) => {
    const source = JSON.stringify([need.sourceItemId, need.cycleStableKey]);
    if (seenSources.has(source)) refuse();
    seenSources.add(source);
    needs.push(need);
  };

  for (const item of input.items) {
    const target = normalizeTarget(item);
    if (target.kind === "SPACE") {
      if (!target.spaceId || !input.parents.has(target.spaceId)) continue;
    } else if (!target.unitId || !input.units.actionable.has(target.unitId)) {
      continue;
    }

    const keys = cycleKeys(item);
    if (keys.length === 0) {
      emit(
        projectNeed(
          item,
          null,
          target,
          resolveNeedWindow(input.serviceDateKey, item, null, input.facilityTimezone, null),
        ),
      );
      continue;
    }

    const applicable = periodsForTarget(input.cycles, index, target, input.parents, input.units.actionable).filter(
      (cycle) => keys.includes(cycle.stableKey),
    );
    for (const cycle of applicable) {
      // The incoming facts were already reconciled, including both DST offsets.
      if (cycle.calendarApproval) continue;
      const window = cycleWindowOf(cycle, input.serviceDateKey, input.facilityTimezone);
      emit(
        projectNeed(
          item,
          cycle,
          target,
          resolveNeedWindow(input.serviceDateKey, item, cycle, input.facilityTimezone, window),
        ),
      );
    }
  }
  for (const need of input.incoming) emit(need);
  return needs;
}

function project(input: CalendarCoverageInput): { needs: GoverningNeed[]; reviewRequired: boolean } {
  if (!input || typeof input !== "object") refuse();
  if (!isBoard(input.board) || !input.source || !isBoard(input.source.board)) refuse();
  if (!input.coverage || !isBoard(input.coverage.board)) refuse();
  if (!sameBoard(input.board, input.source.board) || !sameBoard(input.board, input.coverage.board)) {
    refuse();
  }
  parseCivilDate(input.board.serviceDateKey);
  const facilityTimezone = requireFacilityZone(input.timezone);
  asArray(input.source.activations);
  asArray(input.ordinary);
  asArray(input.spaces);
  asArray(input.units);
  asArray(input.coverage.templates);

  let projected: CalendarDayCycle[];
  try {
    projected = projectCalendarDay(input);
  } catch {
    refuse();
  }

  const units = indexUnits(input.units);
  const parents = indexSpaces(input.spaces);
  for (const parent of parents.values()) {
    if (parent !== null && !units.known.has(parent)) refuse();
  }
  const templates = eligibleTemplates(input.coverage.templates, input.board.serviceDateKey);
  const items = locateItems(templates);
  for (const item of items) {
    normalizeTarget(item);
    if (item.spaceId && item.unitId && parents.has(item.spaceId) && parents.get(item.spaceId) !== item.unitId) refuse();
  }
  const activations = input.source.activations;
  const activation = activations.length === 1 ? activations[0]! : null;
  if (activations.length > 1) refuse();

  let incoming: GoverningNeed[] = [];
  if (activation) {
    if (!isValidIanaTimezone(activation.timezone) || !input.replacement) refuse();
    const ordinary = input.ordinary.find(
      (cycle) =>
        cycle.id === activation.ordinaryPeriodId && cycle.stableKey === activation.ordinaryStableKey,
    );
    if (!ordinary) refuse();
    const ordinaryPeriod = savedPeriod(activation, "ordinary");
    savedPeriod(activation, "alternative");
    const replacement = projected.find((cycle) => cycle.calendarApproval);
    if (!replacement) refuse();

    const shared = {
      activation,
      items,
      departmentId: input.board.departmentId,
      serviceDateKey: input.board.serviceDateKey,
      parents,
    };
    reconcileSelectedNeeds({
      ...shared,
      side: "ordinary",
      cycle: ordinary,
      cycleWindow: {
        startsAt: new Date(ordinaryPeriod.startsAt!),
        endsAt: new Date(ordinaryPeriod.endsAt!),
      },
    });
    incoming = reconcileSelectedNeeds({
      ...shared,
      side: "alternative",
      cycle: replacement,
      cycleWindow: cycleWindowOf(replacement, input.board.serviceDateKey, activation.timezone),
    });
  }

  const needs = projectDayNeeds({
    items,
    cycles: projected,
    parents,
    units,
    serviceDateKey: input.board.serviceDateKey,
    facilityTimezone,
    incoming,
  });
  assertNeedSet(needs);
  return {
    needs,
    reviewRequired: activation?.reviewRequired === true,
  };
}

/**
 * Project Coverage needs for one already-authorized Calendar day.
 * The caller must already have discharged permissions, lineage and source reads.
 */
export function projectCalendarCoverage(
  input: CalendarCoverageInput,
): { needs: GoverningNeed[]; reviewRequired: boolean } {
  try {
    return project(input);
  } catch (error) {
    if (error instanceof Error && error.message === "The Calendar Coverage projection needs review.") {
      throw error;
    }
    refuse();
  }
}
