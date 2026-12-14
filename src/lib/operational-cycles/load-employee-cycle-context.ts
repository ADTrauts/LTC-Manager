import type { MealType } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { hasAtLeastRole, type AppRole } from "@/lib/access";
import {
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";
import { projectEstablishedKeyPoint, selectGoverningKeyPointTimings } from "@/lib/timeline";

import { resolveCycleAuthority } from "./cycle-authority";
import {
  localHhMmFromInstant,
  type KeyTimeDayTiming,
  type KeyTimeStatus,
} from "./key-time-day-expectation";
import { loadPublishedCyclesWithKeyTimesForDate } from "./load-published-cycles";
import {
  materializeMealServiceDayExpectations,
  mealTargetsFromTimings,
  timingsForOwnerUnits,
} from "./materialize-day-expectations";
import {
  materializeKeyTimeDayExpectations,
  timingsForOwnerUnits as keyTimeTimingsForOwnerUnits,
  timingsForSpaces,
} from "./materialize-key-time-day-expectations";
import { timingOwnerUnitIds } from "./plan-day-expectations";
import {
  detectRunModelProvenance,
  isCurrentPeriodModel,
} from "./present-run-operation";
import {
  describeOperationalCycleContext,
  resolveOperationalCycle,
} from "./resolve-operational-cycle";
import type { OperationalCycleContext, OperationalCycleDefinition, UnitMealTarget } from "./types";

export type EmployeeKeyTimeCard = KeyTimeDayTiming & {
  status: KeyTimeStatus;
  canAdjust: boolean;
  canComplete: boolean;
};

export type EmployeeCycleContextCard = {
  facilityId: string;
  departmentId: string;
  unitId: string | null;
  operationalDateKey: string;
  context: OperationalCycleContext;
  description: string;
  mealTargets: UnitMealTarget[];
  /** Generic Key Time expectations for rooms under this unit (or empty). */
  keyTimes: EmployeeKeyTimeCard[];
};

/**
 * Read-only operational cycle card for employee / unit runtime.
 * Draft cycles are never visible. Expected today comes from day expectations.
 * Key Times use the generic Runtime path when published KEY_TIME nodes exist.
 */
function employeeKeyTimeCard(input: {
  timing: KeyTimeDayTiming;
  cycles: readonly OperationalCycleDefinition[];
  operationalDateKey: string;
  timezone: string;
  nowLocal: string;
  departmentId: string;
  canAdjust: boolean;
  canComplete: boolean;
}): EmployeeKeyTimeCard | null {
  const cycle = input.cycles.find((row) => row.id === input.timing.cycleId);
  const entry = projectEstablishedKeyPoint({
    timing: input.timing,
    serviceDate: input.operationalDateKey,
    todayKey: input.operationalDateKey,
    timeZone: input.timezone,
    nowLocalHhMm: input.nowLocal,
    departmentId: input.departmentId,
    cycleStatus: cycle?.status ?? "PUBLISHED",
  });
  if (!entry) return null;
  const writable = entry.mode === "operational" && entry.executionOpen;
  return {
    ...input.timing,
    status: { key: entry.ownerStatus, label: entry.ownerStatusLabel } as KeyTimeStatus,
    canAdjust: input.canAdjust && writable && !input.timing.actualDueLocal,
    canComplete: input.canComplete && entry.acceptsCompletion,
  };
}

export async function loadEmployeeCycleContext(input: {
  session: FacilitySession;
  facilityId: string;
  departmentId: string;
  unitId?: string | null;
  spaceId?: string | null;
  now?: Date;
}): Promise<EmployeeCycleContextCard | null> {
  const authority = await resolveCycleAuthority(
    input.session,
    input.facilityId,
    input.departmentId,
  );
  if (!authority.canViewRuntime) {
    return null;
  }

  const now = input.now ?? new Date();
  const timezone = await loadFacilityTimezone(prisma, input.facilityId);
  const operationalDateKey = toServiceDateKey(getFacilityServiceDate(timezone, now));
  const nowLocal = localHhMmFromInstant(now, timezone);
  const role = input.session.role as AppRole;
  const canAdjust = hasAtLeastRole(role, "SUPERVISOR");
  const canComplete = hasAtLeastRole(role, "STAFF");

  const [cycles, mealMaterialized, keyTimeMaterialized] = await Promise.all([
    loadPublishedCyclesWithKeyTimesForDate(
      input.facilityId,
      input.departmentId,
      operationalDateKey,
    ),
    materializeMealServiceDayExpectations({
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      operationalDateKey,
      now,
    }),
    materializeKeyTimeDayExpectations({
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      operationalDateKey,
      now,
    }),
  ]);

  let unit: {
    id: string;
    unitType: import("@prisma/client").UnitType;
    parentUnitId: string | null;
    spaceIds?: string[];
  } | null = null;
  let mealTargets: UnitMealTarget[] = [];
  let keyTimes: EmployeeKeyTimeCard[] = [];

  if (input.unitId) {
    const row = await prisma.unit.findFirst({
      where: {
        id: input.unitId,
        facilityId: input.facilityId,
        isActive: true,
      },
      select: {
        id: true,
        unitType: true,
        parentUnitId: true,
        childSpaces: {
          select: { id: true },
        },
      },
    });
    if (!row) return null;
    unit = {
      id: row.id,
      unitType: row.unitType,
      parentUnitId: row.parentUnitId,
      spaceIds: row.childSpaces.map((space) => space.id),
    };
    const ownerIds = timingOwnerUnitIds(unit);
    const unitTimings = timingsForOwnerUnits(mealMaterialized.timings, ownerIds);
    if (unitTimings.length > 0) {
      mealTargets = mealTargetsFromTimings(unitTimings, ownerIds).map((target) => ({
        mealType: target.mealType as MealType,
        scheduledTime: target.scheduledTime,
      }));
    }

    const publishedKeyTimes = selectGoverningKeyPointTimings({
      cycles,
      timings: keyTimeMaterialized.timings,
      serviceDate: operationalDateKey,
    });
    const spaceScoped = input.spaceId
      ? timingsForSpaces(publishedKeyTimes, [input.spaceId])
      : keyTimeTimingsForOwnerUnits(publishedKeyTimes, ownerIds);
    keyTimes = spaceScoped.flatMap((timing) => {
      const card = employeeKeyTimeCard({
        timing,
        cycles,
        operationalDateKey,
        timezone,
        nowLocal,
        departmentId: input.departmentId,
        canAdjust,
        canComplete,
      });
      return card ? [card] : [];
    });
  } else if (input.spaceId) {
    const publishedKeyTimes = selectGoverningKeyPointTimings({
      cycles,
      timings: keyTimeMaterialized.timings,
      serviceDate: operationalDateKey,
    });
    const spaceTimings = timingsForSpaces(publishedKeyTimes, [input.spaceId]);
    keyTimes = spaceTimings.flatMap((timing) => {
      const card = employeeKeyTimeCard({
        timing,
        cycles,
        operationalDateKey,
        timezone,
        nowLocal,
        departmentId: input.departmentId,
        canAdjust,
        canComplete,
      });
      return card ? [card] : [];
    });
  }

  const provenance = detectRunModelProvenance(cycles, keyTimeMaterialized.timings);
  if (isCurrentPeriodModel(provenance)) {
    mealTargets = [];
  }

  const context = resolveOperationalCycle({
    cycles,
    now,
    facilityTimezone: timezone,
    operationalDateKey,
    unit,
    spaceId: input.spaceId,
    mealTargets,
  });

  return {
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    unitId: unit?.id ?? null,
    operationalDateKey,
    context,
    description: describeOperationalCycleContext(context),
    mealTargets,
    keyTimes,
  };
}
