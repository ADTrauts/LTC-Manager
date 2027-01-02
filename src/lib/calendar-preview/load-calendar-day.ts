import type { Prisma } from "@prisma/client";

import {
  loadGoverningActivations,
  type CalendarDecisionBoard,
} from "@/lib/calendar-activation/governing";
import {
  projectCalendarDay,
  type CalendarDayCycle,
  type CalendarDayProjectionInput,
} from "@/lib/operational-cycles/calendar-day";
import { isApplicableWeekday } from "@/lib/operational-cycles/cycle-windows";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { facilityLocalDateToServiceDate, toServiceDateKey } from "@/lib/operational-time/service-date";
import { projectCalendarCoverage } from "@/lib/scheduling/coverage-expectations/calendar-coverage";

import {
  authorizeRunCalendar,
  loadPreviewAccess,
  PreviewAccessError,
  type PreviewAccess,
  type PreviewSession,
} from "./authority";
import { loadAuthorizedCalendarCoverage, loadAuthorizedCalendarRhythm } from "./data";

const REFUSAL = "The Calendar day is unavailable for this date and scope.";

function refuse(): never {
  throw new Error(REFUSAL);
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function captureDate(serviceDateKey: string): string {
  if (typeof serviceDateKey !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(serviceDateKey)) refuse();
  try {
    const date = facilityLocalDateToServiceDate(serviceDateKey);
    if (toServiceDateKey(date) !== serviceDateKey) refuse();
  } catch {
    refuse();
  }
  return serviceDateKey;
}

function captureInstant(asOf: Date): Date {
  if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) refuse();
  return new Date(asOf.getTime());
}

function uniqueAuthorizedRoot(
  rows: readonly OperationalCycleDefinition[],
  id: string,
  stableKey: string,
): OperationalCycleDefinition {
  const byId = rows.filter((row) => row.id === id);
  const byKey = rows.filter((row) => row.stableKey === stableKey);
  if (byId.length !== 1 || byKey.length !== 1 || byId[0] !== byKey[0]) refuse();
  return byId[0]!;
}

function hasSelectedDependent(
  rows: readonly OperationalCycleDefinition[],
  ordinaryKey: string,
  replacementKey: string,
): boolean {
  return rows.some(
    (row) => row.parentStableKey === ordinaryKey || row.parentStableKey === replacementKey,
  );
}

function placesFromScope(scope: PreviewAccess): {
  spaces: { id: string; unitId: string | null }[];
  units: { id: string; actionable?: boolean }[];
} {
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

function weekdayRows(
  rows: readonly OperationalCycleDefinition[],
  serviceDateKey: string,
  timezone: string,
): OperationalCycleDefinition[] {
  return rows.filter((row) => isApplicableWeekday(row.applicableDaysOfWeek, serviceDateKey, timezone));
}

async function prepareCalendarDay(
  tx: Prisma.TransactionClient,
  session: PreviewSession,
  departmentId: string,
  serviceDateKey: string,
  asOf: Date,
  surface: "preview" | "run" = "preview",
): Promise<{ scope: PreviewAccess; input: CalendarDayProjectionInput }> {
  const facilityId = session && typeof session.facilityId === "string" ? session.facilityId : "";
  if (!nonempty(facilityId) || !nonempty(departmentId)) refuse();
  const capturedDepartmentId = departmentId;
  const capturedDate = captureDate(serviceDateKey);
  const capturedInstant = captureInstant(asOf);

  const authorize = surface === "run" ? authorizeRunCalendar : loadPreviewAccess;
  const scope = await authorize(
    tx,
    session,
    capturedDepartmentId,
    capturedDate,
    capturedInstant,
  );
  if (
    scope.facilityId !== facilityId ||
    scope.departmentId !== capturedDepartmentId ||
    scope.serviceDate !== capturedDate ||
    !(scope.asOf instanceof Date) ||
    scope.asOf.getTime() !== capturedInstant.getTime()
  ) {
    refuse();
  }

  const board: CalendarDecisionBoard = {
    facilityId: scope.facilityId,
    departmentId: scope.departmentId,
    serviceDateKey: scope.serviceDate,
  };
  const activations = await loadGoverningActivations(tx, board, capturedInstant);
  const definitions = await loadAuthorizedCalendarRhythm(tx, scope);
  const { spaces, units } = placesFromScope(scope);
  const source = {
    board: {
      facilityId: board.facilityId,
      departmentId: board.departmentId,
      serviceDateKey: board.serviceDateKey,
    },
    activations,
  };

  let replacement: OperationalCycleDefinition | null = null;
  if (activations.length !== 0) {
    if (activations.length !== 1) refuse();
    const activation = activations[0];
    if (!activation) refuse();

    uniqueAuthorizedRoot(definitions, activation.ordinaryPeriodId, activation.ordinaryStableKey);
    replacement = uniqueAuthorizedRoot(
      definitions,
      activation.alternativePeriodId,
      activation.alternativeStableKey,
    );
    if (hasSelectedDependent(definitions, activation.ordinaryStableKey, activation.alternativeStableKey)) {
      refuse();
    }
  }

  return {
    scope,
    input: {
      board,
      source,
      ordinary: weekdayRows(definitions, board.serviceDateKey, scope.timezone),
      replacement,
      spaces,
      units,
    },
  };
}

/**
 * Internal manager reader. Only the Run surface can also read facility today.
 * The caller supplies an authenticated server session, evaluation instant and a
 * read-only repeatable-read transaction. This function does not open a client.
 */
export async function loadCalendarDayForManager(
  tx: Prisma.TransactionClient,
  session: PreviewSession,
  departmentId: string,
  serviceDateKey: string,
  asOf: Date,
  surface: "preview" | "run" = "preview",
): Promise<Array<CalendarDayCycle & { runUsual?: { startsAt: string; endsAt: string } }>> {
  const { input } = await prepareCalendarDay(tx, session, departmentId, serviceDateKey, asOf, surface);
  // projectCalendarDay checks period identity, placement, exact saved windows,
  // and operator governance. Only carry the verified comparison to Run.
  const projected = projectCalendarDay(input);
  const active = input.source.activations[0];
  if (surface !== "run" || !active || input.source.activations.length !== 1) return projected;
  const usual = active.ordinary.periods.filter(period =>
    period.id === active.ordinaryPeriodId && period.stableKey === active.ordinaryStableKey);
  const { startsAt, endsAt } = usual[0] ?? {};
  if (usual.length !== 1 || !startsAt || !endsAt) return projected;
  return projected.map(cycle => cycle.calendarApproval?.id === active.id
    ? { ...cycle, runUsual: { startsAt, endsAt } } : cycle);
}

/** Forecast only. Use the caller's authenticated session and read-only repeatable-read transaction. */
export async function loadCalendarCoverageForManager(
  tx: Prisma.TransactionClient,
  session: PreviewSession,
  departmentId: string,
  serviceDateKey: string,
  asOf: Date,
  surface: "preview" | "run" = "preview",
): Promise<ReturnType<typeof projectCalendarCoverage>> {
  try {
    const { scope, input } = await prepareCalendarDay(tx, session, departmentId, serviceDateKey, asOf, surface);
    const templates = await loadAuthorizedCalendarCoverage(tx, scope);
    return projectCalendarCoverage({
      ...input,
      timezone: scope.timezone,
      coverage: { board: { ...input.board }, templates },
    });
  } catch (error) {
    if (error instanceof PreviewAccessError) throw error;
    throw new Error("Calendar Coverage is unavailable and needs review.");
  }
}
