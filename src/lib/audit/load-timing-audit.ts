/**
 * Operational timing audit for a facility service-date range.
 * Facts are loaded in batches. Each date then uses the Phase D timing model:
 * canonical Key Point actuals, or legacy milestones, never both.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import {
  DIETARY_MEAL_KEYS,
  dietaryTimingForLegacyControl,
  selectDietaryMealTimingModel,
} from "@/lib/dietary/meal-timing";
import { isApplicableWeekday } from "@/lib/operational-cycles/cycle-windows";
import { localHhMmFromInstant } from "@/lib/operational-cycles/key-time-day-expectation";
import { mapCycleRow } from "@/lib/operational-cycles/load-published-cycles";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { operationalReviewSpaceWhere } from "@/lib/operational-review/review-space-scope";
import { enumerateServiceDateKeys } from "@/lib/operational-review/service-date-range";
import { reconstructKeyPointHistory } from "@/lib/timeline/reconstruct-key-points";

import { resolvePlaceLabel, type PlaceNameChangeFact } from "./place-name";
import { composeOperationalTimingAudit, type TimingAuditDayInput, type TimingAuditRow } from "./timing-audit";

type DbClient = PrismaClient | Prisma.TransactionClient;

export async function loadOperationalTimingAudit(
  client: DbClient,
  input: {
    facilityId: string;
    departmentId: string;
    fromDateKey: string;
    toDateKey: string;
    locationId?: string | null;
    now?: Date;
  },
): Promise<TimingAuditRow[]> {
  const dates = enumerateServiceDateKeys(input.fromDateKey, input.toDateKey);
  if (dates.length === 0) return [];
  const startDate = facilityLocalDateToServiceDate(input.fromDateKey);
  const endDate = facilityLocalDateToServiceDate(input.toDateKey);

  const evaluatedAt = input.now ?? new Date();
  const [timezone, cycleRows, actuals, expectations, adjustments, legacyEvents, spaces, units, nameChanges] =
    await Promise.all([
    loadFacilityTimezone(client as PrismaClient, input.facilityId),
    client.departmentOperationalCycle.findMany({
      where: {
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        effectiveFrom: { lte: endDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: startDate } }],
        AND: [
          {
            OR: [{ status: "PUBLISHED" }, { status: "RETIRED", effectiveTo: { not: null } }],
          },
        ],
      },
      include: {
        locations: { select: { unitId: true, spaceId: true } },
        milestoneTimes: { select: { unitId: true, milestone: true, configuredTime: true } },
        keyTimeGroups: {
          select: {
            id: true,
            dueLocal: true,
            displaySequence: true,
            rooms: { select: { spaceId: true } },
          },
          orderBy: { displaySequence: "asc" },
        },
      },
      orderBy: [{ displaySequence: "asc" }, { stableKey: "asc" }, { version: "desc" }],
    }),
    client.operationalCycleKeyPointActual.findMany({
      where: {
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        serviceDate: { gte: startDate, lte: endDate },
      },
      select: {
        id: true,
        departmentId: true,
        serviceDate: true,
        cycleId: true,
        spaceId: true,
        cycleStableKey: true,
        cycleVersion: true,
        actualLocal: true,
        recordedAt: true,
        correctsActualId: true,
      },
    }),
    client.operationalCycleKeyTimeDayExpectation.findMany({
      where: {
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        serviceDate: { gte: startDate, lte: endDate },
      },
      select: {
        id: true,
        departmentId: true,
        serviceDate: true,
        cycleId: true,
        cycleStableKey: true,
        cycleVersion: true,
        cycleLabel: true,
        parentCycleLabel: true,
        displayPath: true,
        keyTimeGroupId: true,
        spaceId: true,
        configuredDueLocal: true,
        adjustedDueLocal: true,
        adjustedAt: true,
      },
    }),
    client.operationalCycleTimingAdjustment.findMany({
      where: {
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        serviceDate: { gte: startDate, lte: endDate },
      },
      select: {
        departmentId: true,
        serviceDate: true,
        cycleId: true,
        adjustedDueLocal: true,
        recordedAt: true,
      },
    }),
    Promise.resolve([] as never[]),
    client.unitSpace.findMany({
      where: input.locationId?.trim()
        ? { ...operationalReviewSpaceWhere(input.facilityId, input.departmentId), id: input.locationId.trim() }
        : { unit: { facilityId: input.facilityId } },
      select: { id: true, name: true },
    }),
    client.unit.findMany({
      where: { facilityId: input.facilityId },
      select: { id: true, name: true },
    }),
    client.placeNameChange.findMany({
      where: { facilityId: input.facilityId },
      select: {
        placeKind: true,
        unitSpaceId: true,
        unitId: true,
        previousLabel: true,
        newLabel: true,
        effectiveFrom: true,
      },
    }),
  ]);

  const cycles = cycleRows.map((row) => mapCycleRow(row));
  const spaceLabels = new Map(spaces.map((space) => [space.id, space.name]));
  if (input.locationId?.trim() && !spaceLabels.has(input.locationId.trim())) return [];
  const visibleSpaceIds = new Set((input.locationId?.trim() ? spaces : await client.unitSpace.findMany({
    where: operationalReviewSpaceWhere(input.facilityId, input.departmentId),
    select: { id: true },
  })).map((space) => space.id));
  const unitLabels = new Map(units.map((unit) => [unit.id, unit.name]));
  const placeHistory: PlaceNameChangeFact[] = nameChanges.flatMap((row) => {
    if (row.placeKind !== "SPACE" && row.placeKind !== "UNIT") return [];
    const placeId = row.placeKind === "SPACE" ? row.unitSpaceId : row.unitId;
    if (!placeId) return [];
    return [
      {
        placeId,
        placeKind: row.placeKind,
        previousLabel: row.previousLabel,
        newLabel: row.newLabel,
        effectiveFromKey: toServiceDateKey(row.effectiveFrom),
      },
    ];
  });
  const todayKey = toServiceDateKey(getFacilityServiceDate(timezone, evaluatedAt));
  const nowLocalHhMm = localHhMmFromInstant(evaluatedAt, timezone);
  const days: TimingAuditDayInput[] = [];

  for (const serviceDateKey of dates) {
    const effective = cycles.filter((cycle) => cycleCoversDate(cycle, serviceDateKey, timezone));
    const legacyKeys = new Set<string>();
    for (const meal of DIETARY_MEAL_KEYS) {
      const mealType = meal.toUpperCase();
      for (const eventType of ["READY", "STARTED"] as const) {
        const model = selectDietaryMealTimingModel({
          mealType,
          eventType,
          effectiveCycles: effective,
        });
        if (model !== "LEGACY_MILESTONES") continue;
        const mapped = dietaryTimingForLegacyControl({ mealType, eventType });
        if (!mapped) continue;
        legacyKeys.add(mapped.stableKey);
        days.push(
          ...legacyInputs({
            serviceDateKey,
            timezone,
            mealType,
            eventType,
            stableKey: mapped.stableKey,
            cycles: effective,
            legacyEvents,
            unitLabels,
            placeHistory,
          }),
        );
      }
    }
    const history = reconstructKeyPointHistory({
      cycles: effective,
      expectations,
      actuals,
      adjustments,
      serviceDate: serviceDateKey,
      departmentId: input.departmentId,
      timeZone: timezone,
      todayKey,
      nowLocalHhMm,
      serviceDateKeyOf: toServiceDateKey,
      visibleSpaceIds,
    });
    for (const row of history) {
      if (legacyKeys.has(row.cycleStableKey)) continue;
      days.push({
        serviceDateKey,
        model: "CANONICAL_KEY_POINTS",
        keyPointStableKey: row.cycleStableKey,
        keyPointLabel: row.cycleLabel,
        cycleVersion: row.governingVersion,
        actualVersion: row.actualVersion,
        occurrenceKey: row.occurrenceKey,
        evidenceLabel: row.deadlineUncertain ? "Deadline unavailable"
          : row.actualLocal ? "Key Point actual"
          : row.evidenceKind === "plan_only" ? "Plan only"
          : row.pending ? "Pending"
          : row.required ? "Not recorded" : "Not required",
        plannedLocal: row.plannedLocal,
        adjustedLocal: row.adjustedLocal,
        locationId: row.spaceId,
        locationLabel: row.spaceId
          ? resolvePlaceLabel({
              serviceDateKey,
              currentLabel: spaceLabels.get(row.spaceId) ?? "",
              history: placeHistory.filter((place) => place.placeKind === "SPACE" && place.placeId === row.spaceId),
            }).label || null
          : null,
        canonicalActual:
          row.actualLocal && row.recordedAt
            ? {
                actualLocal: row.actualLocal,
                recordedAt: row.recordedAt.toISOString(),
                cycleVersion: row.actualVersion ?? row.governingVersion,
              }
            : null,
        legacyActual: null,
      });
    }
  }

  const locationId = input.locationId?.trim() || null;
  const scoped = locationId
    ? days.filter(
        (day) =>
          day.locationId === locationId ||
          (day.locationId === null && day.model !== "CANONICAL_KEY_POINTS"),
      )
    : days;
  return composeOperationalTimingAudit(scoped).map((row) => {
    const entered = row.recordedAt ? localHhMmFromInstant(new Date(row.recordedAt), timezone) : null;
    const enteredDate = row.recordedAt
      ? toServiceDateKey(getFacilityServiceDate(timezone, new Date(row.recordedAt)))
      : null;
    return {
      ...row,
      enteredLocal: entered && enteredDate && enteredDate !== row.serviceDate
        ? enteredDate + " " + entered
        : entered && entered !== row.actual ? entered : null,
    };
  });
}

function cycleCoversDate(
  cycle: OperationalCycleDefinition,
  serviceDateKey: string,
  timezone: string,
): boolean {
  const fromKey = toServiceDateKey(cycle.effectiveFrom);
  const toKey = cycle.effectiveTo ? toServiceDateKey(cycle.effectiveTo) : null;
  if (fromKey > serviceDateKey) return false;
  if (toKey && toKey < serviceDateKey) return false;
  if (cycle.status !== "PUBLISHED" && cycle.status !== "RETIRED") return false;
  if (cycle.status === "RETIRED" && !cycle.effectiveTo) return false;
  return isApplicableWeekday(cycle.applicableDaysOfWeek, serviceDateKey, timezone);
}

function legacyInputs(input: {
  serviceDateKey: string;
  timezone: string;
  mealType: string;
  eventType: "READY" | "STARTED";
  stableKey: string;
  cycles: readonly OperationalCycleDefinition[];
  legacyEvents: Array<{
    serviceDate: Date;
    unitId: string;
    mealType: string;
    mealServiceReadyAt: Date | null;
    readyRecordedAt: Date | null;
    mealServiceStartedAt: Date | null;
    startedRecordedAt: Date | null;
    entries: Array<{ milestone: string; occurredAt: Date; recordedAt: Date | null }>;
  }>;
  unitLabels: Map<string, string>;
  placeHistory: readonly PlaceNameChangeFact[];
}): TimingAuditDayInput[] {
  const milestone = input.eventType === "READY" ? "READY" : "SERVICE_STARTED";
  const period = input.cycles.find(
    (cycle) =>
      cycle.nodeKind === "PERIOD" &&
      (cycle.stableKey === input.mealType.toLowerCase() || cycle.mealType === input.mealType),
  );
  const times = (period?.milestoneTimes ?? []).filter((row) => row.milestone === milestone);
  const units = times.length > 0 ? [...new Set(times.map((row) => row.unitId))] : [null];
  return units.map((unitId) => {
    const planned = times.find((row) => row.unitId === unitId)?.configuredTime ?? period?.startLocal ?? null;
    const event = input.legacyEvents.find(
      (row) =>
        toServiceDateKey(row.serviceDate) === input.serviceDateKey &&
        row.mealType === input.mealType &&
        (unitId ? row.unitId === unitId : true),
    );
    const entry =
      event?.entries.find((row) => row.milestone === milestone) ??
      (milestone === "READY" && event?.mealServiceReadyAt
        ? { occurredAt: event.mealServiceReadyAt, recordedAt: event.readyRecordedAt }
        : milestone === "SERVICE_STARTED" && event?.mealServiceStartedAt
          ? { occurredAt: event.mealServiceStartedAt, recordedAt: event.startedRecordedAt }
          : null);
    return {
      serviceDateKey: input.serviceDateKey,
      model: "LEGACY_MILESTONES" as const,
      keyPointStableKey: input.stableKey,
      keyPointLabel: milestone === "SERVICE_STARTED" ? "Service Started" : "Ready",
      cycleVersion: period?.version ?? null,
      plannedLocal: planned,
      adjustedLocal: null,
      locationId: unitId,
      locationLabel: unitId
        ? resolvePlaceLabel({
            serviceDateKey: input.serviceDateKey,
            currentLabel: input.unitLabels.get(unitId) ?? "",
            history: input.placeHistory.filter((row) => row.placeKind === "UNIT" && row.placeId === unitId),
          }).label || null
        : null,
      canonicalActual: null,
      legacyActual: entry
        ? {
            occurredAt: localHm(entry.occurredAt, input.timezone),
            recordedAt: entry.recordedAt?.toISOString() ?? null,
          }
        : null,
    };
  });
}

function localHm(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return `${hour}:${minute}`;
}
