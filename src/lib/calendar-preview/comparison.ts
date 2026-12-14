import { createHash } from "node:crypto";

import {
  isApplicableWeekday,
  isStructurallyOvernight,
  resolveCycleWindowInstants,
} from "@/lib/operational-cycles/cycle-windows";
import { buildCyclesByStableKey, cycleLocationOwner } from "@/lib/operational-cycles/effective-cycle-spaces";
import { cycleAppliesToSpace } from "@/lib/operational-cycles/resolve-operational-cycle";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { getFacilityLocalParts } from "@/lib/operational-time";
import { formatLocalTime } from "@/lib/operational-time/local-window";
import { projectForecastKeyPoint } from "@/lib/timeline";
import {
  matchCoverageItemToLocation,
  resolveCoverageExpectationsForLocation,
} from "@/lib/scheduling/coverage-expectations/match-expectation";
import {
  flattenCoverageTemplateItems,
  type CoverageTemplateVersionRow,
} from "@/lib/scheduling/coverage-expectations/publication";
import { resolveCoverageAssignmentWindow } from "@/lib/scheduling/operational-assignments/responsibility-window";

export type PreviewPlace = { kind: "UNIT" | "SPACE"; id: string; label: string; unitId: string | null };
export function placeKey(place: PreviewPlace): string {
  return place.kind + ":" + place.id;
}

function withForecastIdentity(point: PreviewKeyTimeSource, sources: PreviewSources): PreviewKeyTime {
  const entry = projectForecastKeyPoint({
    serviceDate: sources.serviceDate,
    cycleId: point.id,
    version: point.version,
    label: point.label,
    dueLocal: point.dueLocal,
    spaceId: point.spaceId,
    departmentId: sources.departmentId,
    timeZone: sources.timezone,
  });
  return {
    ...point,
    serviceDate: entry.identity.serviceDate,
    forecastIdentity: entry.identity.occurrenceKey,
    factKind: "forecast",
    acceptsCompletion: false,
  };
}

export type PreviewSelection = {
  placeKey: string;
  ordinaryPeriodId: string;
  alternativePeriodId: string;
  basis: string;
  occurrenceId: string;
  occurrenceRevision: number;
};

export type PreviewPeriod = {
  id: string;
  stableKey: string;
  version: number;
  label: string;
  parentStableKey: string | null;
  startLocal: string | null;
  endLocal: string | null;
  overnight: boolean;
  startsAt: string | null;
  endsAt: string | null;
};
export type PreviewNeed = {
  sourceItemId: string;
  templateId: string;
  templateStableKey: string;
  templateVersion: number;
  roleKey: string;
  roleLabel: string;
  requiredCount: number;
  cycleStableKey: string | null;
  cycleLabel: string | null;
  unitId: string | null;
  spaceId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  startLocal: string | null;
  endLocal: string | null;
};
export type PreviewKeyTimeSource = {
  id: string;
  stableKey: string;
  version: number;
  label: string;
  dueLocal: string;
  spaceId: string | null;
};
export type PreviewKeyTime = PreviewKeyTimeSource & {
  serviceDate: string;
  forecastIdentity: string;
  factKind: "forecast";
  acceptsCompletion: false;
};
export type PreviewSide = { periods: PreviewPeriod[]; coverage: PreviewNeed[]; keyTimes: PreviewKeyTime[] };
export type StaffingChange = {
  sourceKey?: string;
  roleKey: string;
  roleLabel: string;
  unitId: string | null;
  spaceId: string | null;
  ordinaryCount: number | null;
  alternativeCount: number | null;
  delta: number;
};
export type PlaceComparison = {
  place: PreviewPlace;
  key: string;
  basis: string;
  ordinaryChoices: PreviewPeriod[];
  alternativeChoices: PreviewPeriod[];
  ordinary: PreviewSide;
  alternative: PreviewSide | null;
  staffingChanges: StaffingChange[];
};
export type PreviewComparison = {
  status: "ordinary" | "alternative" | "conflict" | "unconfigured" | "unavailable";
  issues: string[];
  notices: string[];
  departmentKeyTimes: PreviewKeyTime[];
  places: PlaceComparison[];
  reason: string | null;
};

type TemplateItem = CoverageTemplateVersionRow["items"][number] & {
  startsAtLocal: string | null;
  endsAtLocal: string | null;
};
export type PreviewTemplate = Omit<CoverageTemplateVersionRow, "items"> & { items: TemplateItem[] };
export type PreviewSources = {
  facilityId: string;
  departmentId: string;
  serviceDate: string;
  timezone: string;
  places: readonly PreviewPlace[];
  observances: readonly { id: string; number: number; label: string }[];
  cycles: readonly OperationalCycleDefinition[];
  templates: readonly PreviewTemplate[];
  sourceIssues: readonly string[];
  notices?: readonly string[];
};

function applies(
  cycle: OperationalCycleDefinition,
  place: PreviewPlace,
  tree: ReadonlyMap<string, OperationalCycleDefinition>,
): boolean {
  if (place.kind === "SPACE" && cycleAppliesToSpace(cycle, place.id, tree)) return true;
  const owner = cycleLocationOwner(cycle, tree);
  if (!owner || owner.nodeKind === "KEY_TIME") return false;
  if (owner.locationMode === "ALL_DEPARTMENT_UNITS") return true;
  const unitId = place.kind === "UNIT" ? place.id : place.unitId;
  return owner.locationMode === "EXPLICIT_UNITS" && unitId !== null && owner.unitIds.includes(unitId);
}

function period(cycle: OperationalCycleDefinition, sources: PreviewSources): PreviewPeriod {
  const { startLocal, endLocal } = cycle;
  const window =
    startLocal && endLocal
      ? resolveCycleWindowInstants({
          startLocal,
          endLocal,
          overnight: cycle.overnight,
          facilityTimezone: sources.timezone,
          operationalDateKey: sources.serviceDate,
        })
      : null;
  return {
    id: cycle.id,
    stableKey: cycle.stableKey,
    version: cycle.version,
    label: cycle.label,
    parentStableKey: cycle.parentStableKey,
    startLocal,
    endLocal,
    overnight: !!(startLocal && endLocal && isStructurallyOvernight(startLocal, endLocal, cycle.overnight)),
    startsAt: window?.startsAt.toISOString() ?? null,
    endsAt: window?.endsAt.toISOString() ?? null,
  };
}

function localClock(value: Date | null, timezone: string): string | null {
  if (!value) return null;
  const { hour, minute } = getFacilityLocalParts(value, timezone);
  return formatLocalTime({ hours: hour, minutes: minute });
}

type LocatedItem = ReturnType<typeof flattenCoverageTemplateItems>[number] & {
  startsAtLocal: string | null;
  endsAtLocal: string | null;
};
function projectSide(
  sources: PreviewSources,
  place: PreviewPlace,
  periods: PreviewPeriod[],
  keyTimes: PreviewKeyTime[],
  items: readonly LocatedItem[],
  issues: Set<string>,
): PreviewSide {
  const context = {
    departmentId: sources.departmentId,
    unitId: place.kind === "UNIT" ? place.id : place.unitId,
    spaceId: place.kind === "SPACE" ? place.id : null,
  };
  const windows = new Map(periods.map((row) => [row.stableKey, row]));
  const needs: PreviewNeed[] = [];
  const seen = new Map<string, PreviewNeed>();
  for (const item of items) {
    // Resolve each authored item with its original clocks. The owner's matcher otherwise deduplicates
    // before callers can distinguish two contradictory versions of the same target/role/period slot.
    for (const need of resolveCoverageExpectationsForLocation({ items: [item], cycles: periods, context })) {
      const bound = need.cycleStableKey ? windows.get(need.cycleStableKey) : undefined;
      let startsAt: Date | null = null;
      let endsAt: Date | null = null;
      try {
        ({ startsAt, endsAt } = resolveCoverageAssignmentWindow(
          sources.serviceDate,
          {
            startsAtLocal: item.startsAtLocal,
            endsAtLocal: item.endsAtLocal,
            cycleStableKey: need.cycleStableKey,
            cycleStartsAt: bound?.startsAt,
            cycleEndsAt: bound?.endsAt,
          },
          sources.timezone,
        ));
      } catch {
        issues.add("A published Coverage window cannot be resolved against its operating period.");
      }
      const result: PreviewNeed = {
        sourceItemId: item.id,
        templateId: need.templateId,
        templateStableKey: need.templateStableKey,
        templateVersion: need.templateVersion,
        roleKey: need.roleKey,
        roleLabel: need.roleLabel,
        requiredCount: need.requiredCount,
        cycleStableKey: need.cycleStableKey,
        cycleLabel: need.cycleLabel,
        // Older rows can retain a parent Unit beside an explicit Space. The owner's
        // matcher gives that Space precedence; it does not create a Unit-wide need.
        unitId: need.spaceId ? null : need.unitId,
        spaceId: need.spaceId,
        startsAt: startsAt?.toISOString() ?? null,
        endsAt: endsAt?.toISOString() ?? null,
        startLocal: localClock(startsAt, sources.timezone),
        endLocal: localClock(endsAt, sources.timezone),
      };
      const identity = JSON.stringify([
        result.templateId,
        result.roleKey,
        result.cycleStableKey,
        result.unitId,
        result.spaceId,
      ]);
      const existing = seen.get(identity);
      if (existing) {
        if (
          existing.requiredCount !== result.requiredCount ||
          existing.startsAt !== result.startsAt ||
          existing.endsAt !== result.endsAt
        ) {
          issues.add(
            "Published Coverage gives incompatible counts or hours for the same role, target and period.",
          );
        }
        continue;
      }
      seen.set(identity, result);
      needs.push(result);
    }
  }
  if (periods.some((row) => !row.startsAt || !row.endsAt || row.startsAt >= row.endsAt)) {
    issues.add("A published operating period has an unresolved service-date window.");
  }
  return { periods, coverage: needs, keyTimes };
}

function staffingChange(
  original: PreviewNeed | undefined,
  replacement: PreviewNeed | undefined,
): StaffingChange {
  const row = original ?? replacement!;
  return {
    sourceKey: JSON.stringify([original?.sourceItemId ?? null, replacement?.sourceItemId ?? null]),
    roleKey: row.roleKey,
    roleLabel: row.roleLabel,
    unitId: row.unitId,
    spaceId: row.spaceId,
    ordinaryCount: original?.requiredCount ?? null,
    alternativeCount: replacement?.requiredCount ?? null,
    delta: (replacement?.requiredCount ?? 0) - (original?.requiredCount ?? 0),
  };
}

function changedStaffing(before: PreviewNeed[], after: PreviewNeed[]): StaffingChange[] {
  const groups = new Map<string, { before: PreviewNeed[]; after: PreviewNeed[] }>();
  for (const [side, rows] of [
    ["before", before],
    ["after", after],
  ] as const) {
    for (const row of rows) {
      const key = JSON.stringify([row.roleKey, row.unitId, row.spaceId]);
      const group = groups.get(key) ?? { before: [], after: [] };
      group[side].push(row);
      groups.set(key, group);
    }
  }
  const changes: StaffingChange[] = [];
  for (const group of groups.values()) {
    if (group.before.length <= 1 && group.after.length <= 1) {
      changes.push(staffingChange(group.before[0], group.after[0]));
      continue;
    }
    // Keep coexisting slots distinct. Within a role/target/period each owner template
    // contributes one requirement. Unmatched sources stay additions or removals.
    const replacements = new Map(group.after.map((need) => [need.templateStableKey, need]));
    for (const original of group.before) {
      changes.push(staffingChange(original, replacements.get(original.templateStableKey)));
      replacements.delete(original.templateStableKey);
    }
    for (const replacement of replacements.values()) changes.push(staffingChange(undefined, replacement));
  }
  return changes;
}

/** Scope and civil time are fixed for the entire projection. Resolve shared configuration once per request. */
function prepareDay(sources: PreviewSources) {
  const ordinary: OperationalCycleDefinition[] = [];
  const offDay: OperationalCycleDefinition[] = [];
  for (const cycle of sources.cycles) {
    if (isApplicableWeekday(cycle.applicableDaysOfWeek, sources.serviceDate, sources.timezone)) {
      ordinary.push(cycle);
    } else if (
      cycle.status === "PUBLISHED" &&
      cycle.applicableDaysOfWeek.some((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    ) {
      offDay.push(cycle);
    }
  }
  const windows = new Map<string, PreviewPeriod>();
  const getWindow = (cycle: OperationalCycleDefinition) => {
    let value = windows.get(cycle.id);
    if (!value) {
      value = period(cycle, sources);
      windows.set(cycle.id, value);
    }
    return value;
  };
  const clocks = new Map(
    sources.templates.flatMap((template) => template.items.map((item) => [item.id, item] as const)),
  );
  const items: LocatedItem[] = flattenCoverageTemplateItems(sources.templates).map((item) => {
    const source = clocks.get(item.id)!;
    return { ...item, startsAtLocal: source.startsAtLocal, endsAtLocal: source.endsAtLocal };
  });
  const rooms = new Map(
    sources.places.filter((place) => place.kind === "SPACE").map((place) => [place.id, place]),
  );
  const keyPoints = [...ordinary, ...offDay]
    .filter((cycle) => cycle.nodeKind === "KEY_TIME")
    .flatMap((cycle) =>
      cycle.keyTimeGroups.flatMap((group) => {
        const targets =
          cycle.keyPointGrain === "DEPARTMENT" ? [null] : group.spaceIds.filter((id) => rooms.has(id));
        return targets.map((spaceId) => ({
          point: {
            id: cycle.id,
            stableKey: cycle.stableKey,
            version: cycle.version,
            label: cycle.label,
            spaceId,
            dueLocal: group.dueLocal,
          },
          unitId: spaceId ? rooms.get(spaceId)!.unitId : null,
          parent: cycle.parentStableKey,
          weekdays: cycle.applicableDaysOfWeek,
          ordinary: isApplicableWeekday(cycle.applicableDaysOfWeek, sources.serviceDate, sources.timezone),
        }));
      }),
    );
  return {
    ordinary,
    offDay,
    getWindow,
    keyPoints,
    items,
    ordinaryTree: buildCyclesByStableKey(ordinary),
    candidateTree: buildCyclesByStableKey(sources.cycles),
  };
}

function comparePlace(
  sources: PreviewSources,
  day: ReturnType<typeof prepareDay>,
  place: PreviewPlace,
  selection: PreviewSelection | null,
  issues: Set<string>,
): PlaceComparison {
  const key = placeKey(place);
  const ordinaryHere = day.ordinary.filter((cycle) => applies(cycle, place, day.ordinaryTree));
  const offDayHere = day.offDay.filter((cycle) => applies(cycle, place, day.candidateTree));
  const periods = ordinaryHere.filter((cycle) => cycle.nodeKind === "PERIOD").map(day.getWindow);
  const ordinaryChoices = periods.filter(
    (row) =>
      !row.parentStableKey && ordinaryHere.some((cycle) => cycle.id === row.id && cycle.status === "PUBLISHED"),
  );
  const alternativeChoices = offDayHere
    .filter((cycle) => cycle.nodeKind === "PERIOD" && !cycle.parentStableKey)
    .map(day.getWindow);
  // Department checkpoints are shown once. A Unit replacement must also account for
  // checkpoints on its authorized child rooms, while a Space never borrows a sibling's.
  const scopedPoints = day.keyPoints.filter(
    ({ point, unitId }) =>
      point.spaceId === null || (place.kind === "UNIT" ? unitId === place.id : point.spaceId === place.id),
  );
  const keyTimes = scopedPoints
    .filter(({ point, ordinary }) => ordinary && place.kind === "SPACE" && point.spaceId === place.id)
    .map(({ point }) => withForecastIdentity(point, sources));
  const context = {
    departmentId: sources.departmentId,
    unitId: place.kind === "UNIT" ? place.id : place.unitId,
    spaceId: place.kind === "SPACE" ? place.id : null,
  };
  const items = day.items.filter((item) => matchCoverageItemToLocation(item, context));
  const basis = createHash("sha256")
    .update(
      JSON.stringify([
        sources.facilityId,
        sources.departmentId,
        sources.serviceDate,
        sources.timezone,
        key,
        place.unitId,
        sources.observances.map((row) => [row.id, row.number]).sort(),
        ordinaryHere.map((row) => [row.id, row.parentStableKey]),
        offDayHere.map((row) => [row.id, row.parentStableKey]),
        periods,
        alternativeChoices,
        scopedPoints,
        items,
      ]),
    )
    .digest("hex");
  if (new Set(ordinaryHere.map((c) => c.stableKey)).size !== ordinaryHere.length) {
    issues.add("Overlapping published Rhythm versions prevent a unique ordinary comparison.");
  }
  const ordinary = projectSide(sources, place, periods, keyTimes, items, issues);
  const result: PlaceComparison = {
    place,
    key,
    basis,
    ordinaryChoices,
    alternativeChoices,
    ordinary,
    alternative: null,
    staffingChanges: [],
  };
  if (!selection || selection.placeKey !== key) return result;
  const from = ordinaryChoices.find((row) => row.id === selection.ordinaryPeriodId);
  const to = alternativeChoices.find((row) => row.id === selection.alternativePeriodId);
  if (selection.basis !== basis || !from || !to) {
    issues.add(
      "The selected comparison is stale or its published versions are unavailable at this location. Reload and select again.",
    );
    return result;
  }
  if (
    from.stableKey === to.stableKey ||
    periods.some((row) => row.stableKey === to.stableKey) ||
    offDayHere.filter((row) => row.stableKey === to.stableKey).length !== 1
  ) {
    issues.add("The selected versions have overlapping Rhythm identities.");
    return result;
  }
  if (
    [...ordinaryHere, ...offDayHere].some(
      (row) =>
        row.nodeKind === "PERIOD" &&
        (row.parentStableKey === from.stableKey || row.parentStableKey === to.stableKey),
    )
  ) {
    issues.add(
      "This replacement has dependent operating phases. Rhythm must resolve their windows before comparison.",
    );
    return result;
  }
  const incomingWeekdays = offDayHere.find((cycle) => cycle.id === to.id)!.applicableDaysOfWeek;
  for (const entry of scopedPoints) {
    if (entry.parent === from.stableKey && entry.ordinary) {
      issues.add(
        "The Key Time “" +
          entry.point.label +
          "” belongs to the outgoing period and remains with Rhythm for review.",
      );
    } else if (
      entry.parent === to.stableKey &&
      (entry.ordinary || entry.weekdays.some((day) => incomingWeekdays.includes(day)))
    ) {
      issues.add(
        "The alternative period has a linked Key Time, “" +
          entry.point.label +
          "”. Rhythm must review the checkpoint before it can be included.",
      );
    }
  }
  const alternate = projectSide(
    sources,
    place,
    periods.map((row) => (row.id === from.id ? to : row)),
    keyTimes,
    items,
    issues,
  );
  const previousNeeds = ordinary.coverage.filter((need) => need.cycleStableKey === from.stableKey);
  const replacementNeeds = alternate.coverage.filter((need) => need.cycleStableKey === to.stableKey);
  if (place.kind === "SPACE" && [...previousNeeds, ...replacementNeeds].some((need) => need.unitId !== null)) {
    issues.add(
      "A Unit-wide Coverage need crosses the selected Space. Its wider staffing requirement remains with Coverage.",
    );
  }
  result.alternative = alternate;
  result.staffingChanges = changedStaffing(previousNeeds, replacementNeeds);
  return result;
}

/** Build a disposable forecast. Source records already passed the facility, operator and date checks. */
export function comparePublishedConfiguration(
  sources: PreviewSources,
  selection: PreviewSelection | null = null,
): PreviewComparison {
  const issues = new Set(sources.sourceIssues);
  let applicable = sources.sourceIssues.length ? null : selection;
  let reason: string | null = null;
  if (selection) {
    const occurrence = sources.observances.find(row => row.id === selection.occurrenceId && row.number === selection.occurrenceRevision);
    if (!occurrence || !sources.places.some(place => placeKey(place) === selection.placeKey)) {
      issues.add("Choose a current published facility observance and an authorized location.");
      applicable = null;
    } else {
      reason = occurrence.label;
    }
  }
  const day = prepareDay(sources);
  const places = sources.places.map((place) => comparePlace(sources, day, place, applicable, issues));
  const departmentKeyTimes = day.keyPoints
    .filter(({ point, ordinary }) => ordinary && point.spaceId === null)
    .map(({ point }) => withForecastIdentity(point, sources));
  const configured =
    departmentKeyTimes.length > 0 ||
    places.some(
      (row) => row.ordinary.periods.length || row.ordinary.coverage.length || row.ordinary.keyTimes.length,
    );
  let status: PreviewComparison["status"];
  if (sources.sourceIssues.length) status = "unavailable";
  else if (issues.size) status = "conflict";
  else if (places.some((row) => row.alternative)) status = "alternative";
  else status = configured ? "ordinary" : "unconfigured";
  return {
    status,
    issues: [...issues],
    notices: [...(sources.notices ?? [])],
    departmentKeyTimes,
    places,
    reason,
  };
}
