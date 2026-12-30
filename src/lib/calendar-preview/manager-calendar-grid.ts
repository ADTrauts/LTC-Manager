import type { CalendarDaySummary } from "@/components/operational-calendar/calendar-model";
import { projectCalendarDay } from "@/lib/operational-cycles/calendar-day";
import { isApplicableWeekday } from "@/lib/operational-cycles/cycle-windows";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import type { GoverningActivation } from "@/lib/calendar-activation/governing";

import type { PreviewAccess, PreviewPlace } from "./authority";
import { previewRhythmPeriodIds } from "./authority";
import { placeKey } from "./comparison";
import { projectManagerDay } from "./manager-calendar-model";

const SERVICE_KINDS = new Set(["breakfast", "lunch", "dinner", "period"]);

function uniqueAuthorizedRoot(
  rows: readonly OperationalCycleDefinition[],
  id: string,
  stableKey: string,
): OperationalCycleDefinition {
  const byId = rows.filter((row) => row.id === id);
  const byKey = rows.filter((row) => row.stableKey === stableKey);
  if (byId.length !== 1 || byKey.length !== 1 || byId[0] !== byKey[0]) {
    throw new Error("The Calendar period is missing, duplicated, or no longer the saved version.");
  }
  return byId[0]!;
}

function placesFromScope(scope: PreviewAccess) {
  const spaces = scope.places
    .filter((place) => place.kind === "SPACE")
    .map((place) => ({ id: place.id, unitId: place.unitId }));
  const units: { id: string; actionable?: boolean }[] = [];
  const seen = new Set<string>();
  for (const place of scope.places) {
    if (place.kind !== "UNIT" || seen.has(place.id)) continue;
    units.push({ id: place.id });
    seen.add(place.id);
  }
  for (const space of spaces) {
    if (!space.unitId || seen.has(space.unitId)) continue;
    units.push({ id: space.unitId, actionable: false });
    seen.add(space.unitId);
  }
  return { spaces, units };
}

export function unavailableSummary(date: string, placeId: string | null): CalendarDaySummary {
  return { date, placeId, status: "unavailable" };
}

export function compactDaySummary(input: {
  scope: PreviewAccess;
  selected: PreviewPlace | null;
  date: string;
  observances: PreviewAccess["observances"];
  activations: readonly GoverningActivation[];
  definitions: readonly OperationalCycleDefinition[];
}): CalendarDaySummary {
  const placeId = input.selected ? placeKey(input.selected) : null;
  const scope: PreviewAccess = {
    ...input.scope,
    serviceDate: input.date,
    rhythmPeriodIds: previewRhythmPeriodIds(input.scope, input.date),
    observances: input.observances,
  };
  const board = {
    facilityId: scope.facilityId,
    departmentId: scope.departmentId,
    serviceDateKey: input.date,
  };
  let replacement: OperationalCycleDefinition | null = null;
  if (input.activations.length !== 0) {
    if (input.activations.length !== 1) throw new Error("The Calendar day is unavailable for this date and scope.");
    const activation = input.activations[0]!;
    uniqueAuthorizedRoot(input.definitions, activation.ordinaryPeriodId, activation.ordinaryStableKey);
    replacement = uniqueAuthorizedRoot(
      input.definitions,
      activation.alternativePeriodId,
      activation.alternativeStableKey,
    );
    if (
      input.definitions.some(
        (row) => row.parentStableKey === activation.ordinaryStableKey || row.parentStableKey === activation.alternativeStableKey,
      )
    ) {
      throw new Error("The Calendar day is unavailable for this date and scope.");
    }
  }
  const { spaces, units } = placesFromScope(scope);
  const cycles = projectCalendarDay({
    board,
    source: { board, activations: input.activations },
    ordinary: input.definitions.filter((row) =>
      isApplicableWeekday(row.applicableDaysOfWeek, input.date, scope.timezone),
    ),
    replacement,
    spaces,
    units,
  });
  const day = projectManagerDay({
    scope,
    selected: input.selected,
    cycles,
    needs: [],
    reviewRequired: false,
    coverage: "available",
  });
  const services = day.rows
    .filter((row) => SERVICE_KINDS.has(row.kind))
    .map((row) => ({
      title: row.title,
      clock: row.clock,
      kind: row.kind as "breakfast" | "lunch" | "dinner" | "period",
      ...(row.state ? { state: row.state } : {}),
    }));
  const points = day.rows
    .filter((row) => row.kind === "point")
    .map((row) => ({ title: row.title, clock: row.clock }));
  return {
    date: input.date,
    placeId,
    status: "ready",
    observances: day.observances,
    services,
    points,
  };
}
