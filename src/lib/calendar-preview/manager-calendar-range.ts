import type { Prisma } from "@prisma/client";

import { loadGoverningActivationsForDates } from "@/lib/calendar-activation/governing";
import { readPublishedDateContextRange } from "@/lib/facility-date-context/service";
import { gridDates, type CalendarDaySummary, type CalendarView } from "@/components/operational-calendar/calendar-model";

import { previewDateGoverned, PreviewAccessError, type PreviewAccess, type PreviewPlace } from "./authority";
import { loadAuthorizedCalendarRhythmForDates } from "./data";
import { placeKey } from "./comparison";
import { compactDaySummary, unavailableSummary } from "./manager-calendar-grid";

function visibleNeighborDates(selected: string, view: CalendarView, minDate: string): string[] {
  if (view === "Day") return [];
  return gridDates(selected, view).filter((date) => date >= minDate && date !== selected);
}

export function unavailableRange(scope: PreviewAccess, placeId: string | null, view: CalendarView) {
  return Object.fromEntries(visibleNeighborDates(scope.serviceDate, view, scope.minDate)
    .map((date) => [date, unavailableSummary(date, placeId)]));
}

export async function loadManagerRangeSummaries(
  tx: Prisma.TransactionClient,
  scope: PreviewAccess,
  selected: PreviewPlace | null,
  view: CalendarView,
): Promise<Record<string, CalendarDaySummary>> {
  const placeId = selected ? placeKey(selected) : null;
  const neighbors = visibleNeighborDates(scope.serviceDate, view, scope.minDate);
  const summaries: Record<string, CalendarDaySummary> = {};
  if (!neighbors.length) return summaries;

  const authorized: string[] = [];
  for (const date of neighbors) {
    if (previewDateGoverned(scope, date)) authorized.push(date);
    else summaries[date] = unavailableSummary(date, placeId);
  }
  if (!authorized.length) return summaries;

  // A failed batch may have aborted the transaction. Leave all further reads to
  // a fresh request. Only local, per-date validation errors can be isolated here.
  const observances = await readPublishedDateContextRange(tx, scope.facilityId, authorized);
  const activations = await loadGoverningActivationsForDates(
    tx,
    {
      facilityId: scope.facilityId,
      departmentId: scope.departmentId,
      facilityOrganizationId: scope.facilityOrganizationId,
      operatorPeriods: scope.operatorPeriods,
      dateKeys: authorized,
    },
    scope.asOf,
  );
  const rhythm = await loadAuthorizedCalendarRhythmForDates(tx, scope, authorized);

  for (const date of authorized) {
    const decision = activations.get(date);
    const context = observances.get(date);
    const definitions = rhythm.get(date);
    if (!context || !definitions || !decision || decision.status !== "ready") {
      summaries[date] = unavailableSummary(date, placeId);
      continue;
    }
    try {
      summaries[date] = compactDaySummary({
        scope,
        selected,
        date,
        observances: context,
        activations: decision.activations,
        definitions,
      });
    } catch (error) {
      if (error instanceof PreviewAccessError) throw error;
      summaries[date] = unavailableSummary(date, placeId);
    }
  }
  return summaries;
}
