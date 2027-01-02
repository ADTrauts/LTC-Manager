/**
 * Calendar place labels from the authorized Facility tree.
 *
 * Stored room and neighborhood names stay unchanged. Labels add parent context
 * only when the authorized list would otherwise show the same name twice.
 * Missing hierarchy never falls back to an internal id.
 */

import type { UnitHierarchyRole } from "@prisma/client";

import { resolveBuilderNodeDisplayKind } from "@/lib/facility-builder/builder-display";

export type CalendarHierarchyUnit = {
  id: string;
  name: string;
  hierarchyRole: UnitHierarchyRole | null;
  parentUnitId: string | null;
};

export type CalendarPlaceLabelInput = {
  kind: "UNIT" | "SPACE";
  id: string;
  name: string;
  unitId: string | null;
};

export type CalendarHierarchyContext = {
  neighborhoodName: string | null;
  floorName: string | null;
};

function labelKey(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

function cleanName(value: string | null | undefined): string | null {
  const name = value?.trim();
  return name ? name : null;
}

function joinLabel(parts: Array<string | null>, name: string): string {
  const prefix = parts
    .map(cleanName)
    .filter((part): part is string => part !== null && labelKey(part) !== labelKey(name));
  return prefix.length ? `${prefix.join(" · ")} · ${name}` : name;
}

/** Walk Facility parents of an authorized place. Do not add those parents to the filter. */
export function calendarHierarchyContext(
  unitId: string | null,
  units: ReadonlyMap<string, CalendarHierarchyUnit>,
): CalendarHierarchyContext {
  let neighborhoodName: string | null = null;
  let floorName: string | null = null;
  let current = unitId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    const node = units.get(current);
    if (!node) break;
    const kind = resolveBuilderNodeDisplayKind(node);
    if ((kind === "neighborhood" || kind === "legacy_location") && !neighborhoodName) {
      neighborhoodName = cleanName(node.name);
    }
    if (kind === "floor" && !floorName) {
      floorName = cleanName(node.name);
    }
    current = node.parentUnitId;
  }
  return { neighborhoodName, floorName };
}

function collidingKeys(labels: readonly string[]): Set<string> {
  const used = new Set<string>();
  const duplicates = new Set<string>();
  for (const label of labels) {
    const key = labelKey(label);
    if (used.has(key)) duplicates.add(key);
    used.add(key);
  }
  return duplicates;
}

/**
 * Keep unique stored names. When two authorized places share a name, add the
 * parent neighborhood, then the floor if the names are still tied.
 */
export function applyCalendarLocationLabels(
  places: readonly CalendarPlaceLabelInput[],
  units: ReadonlyMap<string, CalendarHierarchyUnit>,
): string[] {
  const contexts = places.map((place) => {
    if (place.kind === "UNIT") {
      const unit = units.get(place.id);
      return calendarHierarchyContext(unit?.parentUnitId ?? null, units);
    }
    return calendarHierarchyContext(place.unitId, units);
  });
  const names = places.map((place) => cleanName(place.name) ?? "Location");
  let labels = [...names];

  const withNeighborhood = collidingKeys(labels);
  labels = labels.map((label, index) => {
    if (!withNeighborhood.has(labelKey(label))) return label;
    const place = places[index]!;
    const context = contexts[index]!;
    if (place.kind === "SPACE" && context.neighborhoodName) {
      return joinLabel([context.neighborhoodName], names[index]!);
    }
    if (context.floorName) return joinLabel([context.floorName], names[index]!);
    return label;
  });

  const withFloor = collidingKeys(labels);
  labels = labels.map((label, index) => {
    if (!withFloor.has(labelKey(label))) return label;
    const context = contexts[index]!;
    if (!context.floorName) return label;
    const place = places[index]!;
    if (place.kind === "SPACE" && context.neighborhoodName) {
      return joinLabel([context.floorName, context.neighborhoodName], names[index]!);
    }
    return joinLabel([context.floorName], names[index]!);
  });

  return labels;
}
