/**
 * The Key Point fact Notifications may re-read.
 * Operational Time and the published catalog stay the owners.
 * An empty authoritative catalog stays empty. A stored expectation is not a definition.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import { currentKeyPointActual } from "@/lib/operational-cycles/cycle-canonical";
import { isApplicableWeekday } from "@/lib/operational-cycles/cycle-windows";
import {
  effectiveKeyPointDueLocal,
  localHhMmFromInstant,
  type KeyTimeDayTiming,
} from "@/lib/operational-cycles/key-time-day-expectation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { projectEstablishedKeyPoint, selectGoverningKeyPointTimings } from "@/lib/timeline";

type Db = PrismaClient | Prisma.TransactionClient;

export type KeyPointCandidate = {
  id: string;
  facilityId: string;
  departmentId: string;
  cycleId: string;
  cycleStableKey: string;
  cycleVersion: number;
  cycleLabel: string;
  keyTimeGroupId: string;
  spaceId: string;
  spaceName: string;
  configuredDueLocal: string;
  adjustedDueLocal: string | null;
  adjustedAt: Date | null;
};

export type KeyPointActualFact = {
  departmentId: string;
  cycleStableKey: string;
  spaceId: string | null;
  actualLocal: string;
  recordedAt: Date;
};

export type KeyPointAdjustmentFact = {
  cycleId: string;
  adjustedDueLocal: string | null;
  recordedAt: Date;
};

export type GoverningKeyPointAlert = {
  candidate: KeyPointCandidate;
  expectedLocal: string;
  keyPointLabel: string;
  locationLabel: string;
};

export type KeyPointAttentionFact =
  | { outcome: "overdue"; expectedLocal: string; keyPointLabel: string; locationLabel: string }
  | { outcome: "recorded" }
  | { outcome: "inactive" };

type CatalogRow = {
  id: string;
  stableKey: string;
  parentStableKey?: string | null;
  nodeKind: OperationalCycleDefinition["nodeKind"];
  version: number;
  label?: string | null;
  cycleType?: OperationalCycleDefinition["cycleType"];
  displaySequence?: number;
  applicableDaysOfWeek?: number[];
  effectiveFrom: Date;
  effectiveTo?: Date | null;
  locationMode?: OperationalCycleDefinition["locationMode"];
  occurrenceTracking?: OperationalCycleDefinition["occurrenceTracking"];
  keyPointGrain?: OperationalCycleDefinition["keyPointGrain"];
  status: OperationalCycleDefinition["status"];
  keyTimeGroups?: Array<{
    id: string;
    dueLocal?: string;
    displaySequence?: number;
    rooms?: Array<{ spaceId: string }>;
  }>;
};

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function grainKey(departmentId: string, cycleStableKey: string, spaceId: string): string {
  return `${departmentId}:${cycleStableKey}:${spaceId}`;
}

export function mapAuthoritativeKeyPointCycle(row: CatalogRow): OperationalCycleDefinition {
  return {
    id: row.id,
    stableKey: row.stableKey,
    parentStableKey: row.parentStableKey ?? null,
    nodeKind: row.nodeKind,
    version: row.version,
    label: row.label?.trim() || row.stableKey,
    description: null,
    cycleType: row.cycleType ?? "SERVICE",
    displaySequence: row.displaySequence ?? 0,
    startLocal: null,
    endLocal: null,
    overnight: false,
    applicableDaysOfWeek: row.applicableDaysOfWeek ?? ALL_DAYS,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo ?? null,
    mealType: null,
    locationMode: row.locationMode ?? "ALL_DEPARTMENT_UNITS",
    locationInheritFromParent: false,
    occurrenceTracking: row.occurrenceTracking,
    keyPointGrain: row.keyPointGrain,
    expectedMilestones: [],
    status: row.status,
    unitIds: [],
    spaceIds: [],
    milestoneTimes: [],
    keyTimeGroups: (row.keyTimeGroups ?? []).map((group) => ({
      id: group.id,
      dueLocal: group.dueLocal ?? "00:00",
      displaySequence: group.displaySequence,
      spaceIds: (group.rooms ?? []).map((room) => room.spaceId),
    })),
  };
}

/**
 * Published and retired Key Point definitions for the departments on this page.
 * The page of expectation rows is not this catalog. Drafts stay out.
 */
export async function loadAuthoritativeKeyPointCatalog(
  db: Db,
  input: { facilityId: string; departmentIds: readonly string[]; serviceDate: Date; serviceDateKey: string; timeZone: string },
): Promise<OperationalCycleDefinition[]> {
  if (input.departmentIds.length === 0) return [];
  const rows = await db.departmentOperationalCycle.findMany({
    where: {
      facilityId: input.facilityId,
      departmentId: { in: [...input.departmentIds] },
      nodeKind: "KEY_TIME",
      status: { in: ["PUBLISHED", "RETIRED"] },
      effectiveFrom: { lte: input.serviceDate },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: input.serviceDate } }],
    },
    select: {
      id: true,
      stableKey: true,
      parentStableKey: true,
      nodeKind: true,
      version: true,
      label: true,
      cycleType: true,
      displaySequence: true,
      applicableDaysOfWeek: true,
      effectiveFrom: true,
      effectiveTo: true,
      locationMode: true,
      occurrenceTracking: true,
      keyPointGrain: true,
      status: true,
      keyTimeGroups: {
        select: {
          id: true,
          dueLocal: true,
          displaySequence: true,
          rooms: { select: { spaceId: true } },
        },
      },
    },
  });
  return rows
    .map((row) => mapAuthoritativeKeyPointCycle(row))
    .filter((cycle) => isApplicableWeekday(cycle.applicableDaysOfWeek, input.serviceDateKey, input.timeZone));
}

function latestAdjustments(adjustments: readonly KeyPointAdjustmentFact[]): Map<string, { dueLocal: string; at: Date }> {
  const latest = new Map<string, { dueLocal: string; at: Date }>();
  const ordered = [...adjustments].sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
  for (const row of ordered) {
    if (!row.adjustedDueLocal || latest.has(row.cycleId)) continue;
    latest.set(row.cycleId, { dueLocal: row.adjustedDueLocal, at: row.recordedAt });
  }
  return latest;
}

function actualsByGrain(actuals: readonly KeyPointActualFact[]): Map<string, KeyPointActualFact[]> {
  const grouped = new Map<string, KeyPointActualFact[]>();
  for (const actual of actuals) {
    if (!actual.spaceId) continue;
    const key = grainKey(actual.departmentId, actual.cycleStableKey, actual.spaceId);
    const list = grouped.get(key) ?? [];
    list.push(actual);
    grouped.set(key, list);
  }
  return grouped;
}

/**
 * Overdue alerts for the governing required location Key Points.
 * Another department's actual cannot clear the row. A same-key actual can,
 * including one recorded against an earlier version.
 */
export function governingOverdueKeyPoints(input: {
  cycles: readonly OperationalCycleDefinition[];
  candidates: readonly KeyPointCandidate[];
  actuals: readonly KeyPointActualFact[];
  adjustments: readonly KeyPointAdjustmentFact[];
  serviceDate: string;
  todayKey: string;
  timeZone: string;
  nowLocalHhMm: string;
}): GoverningKeyPointAlert[] {
  const adjustments = latestAdjustments(input.adjustments);
  const actuals = actualsByGrain(input.actuals);
  const timings: KeyTimeDayTiming[] = [];
  const candidateById = new Map<string, KeyPointCandidate>();
  for (const candidate of input.candidates) {
    candidateById.set(candidate.id, candidate);
    const adjustment = adjustments.get(candidate.cycleId);
    const effective = effectiveKeyPointDueLocal({
      configuredDueLocal: candidate.configuredDueLocal,
      expectationAdjustedDueLocal: candidate.adjustedDueLocal,
      expectationAdjustedAt: candidate.adjustedAt,
      latestAdjustmentDueLocal: adjustment?.dueLocal,
      latestAdjustmentAt: adjustment?.at,
    });
    const actual = currentKeyPointActual(
      actuals.get(grainKey(candidate.departmentId, candidate.cycleStableKey, candidate.spaceId)) ?? [],
    );
    timings.push({
      expectationId: candidate.id,
      spaceId: candidate.spaceId,
      spaceName: candidate.spaceName,
      cycleId: candidate.cycleId,
      cycleStableKey: candidate.cycleStableKey,
      cycleVersion: candidate.cycleVersion,
      cycleLabel: candidate.cycleLabel,
      parentCycleLabel: null,
      displayPath: candidate.cycleLabel,
      keyTimeGroupId: candidate.keyTimeGroupId,
      configuredDueLocal: candidate.configuredDueLocal,
      adjustedDueLocal:
        effective && effective !== candidate.configuredDueLocal ? effective : candidate.adjustedDueLocal,
      expectedToday: effective ?? candidate.configuredDueLocal,
      actualDueLocal: actual?.actualLocal ?? null,
      completedAt: actual?.recordedAt ?? null,
      adjustedAt: adjustment?.at ?? candidate.adjustedAt,
    });
  }
  const selected = selectGoverningKeyPointTimings({
    cycles: input.cycles,
    timings,
    serviceDate: input.serviceDate,
  });
  const cycleById = new Map(input.cycles.map((cycle) => [cycle.id, cycle] as const));
  const alerts: GoverningKeyPointAlert[] = [];
  for (const timing of selected) {
    const cycle = cycleById.get(timing.cycleId);
    const candidate = candidateById.get(timing.expectationId);
    if (!cycle || !candidate) continue;
    if ((cycle.keyPointGrain ?? "LOCATION") !== "LOCATION") continue;
    if ((timing.occurrenceTracking ?? cycle.occurrenceTracking ?? "REQUIRED") !== "REQUIRED") continue;
    const entry = projectEstablishedKeyPoint({
      timing,
      serviceDate: input.serviceDate,
      todayKey: input.todayKey,
      timeZone: input.timeZone,
      nowLocalHhMm: input.nowLocalHhMm,
      departmentId: candidate.departmentId,
      cycleStatus: cycle.status,
    });
    if (!entry || entry.mode !== "operational" || entry.ownerStatus !== "overdue") continue;
    const expectedLocal = entry.timing.effectiveLocal;
    if (!expectedLocal) continue;
    alerts.push({
      candidate,
      expectedLocal,
      keyPointLabel: timing.cycleLabel,
      locationLabel: candidate.spaceName,
    });
  }
  return alerts;
}

export function describeKeyPointAttention(input: {
  cycles: readonly OperationalCycleDefinition[];
  candidates: readonly KeyPointCandidate[];
  actuals: readonly KeyPointActualFact[];
  adjustments: readonly KeyPointAdjustmentFact[];
  departmentId: string;
  spaceId: string;
  cycleStableKey: string;
  serviceDate: string;
  todayKey: string;
  timeZone: string;
  nowLocalHhMm: string;
}): KeyPointAttentionFact {
  const recorded = currentKeyPointActual(
    input.actuals.filter(
      (actual) =>
        actual.departmentId === input.departmentId &&
        actual.cycleStableKey === input.cycleStableKey &&
        actual.spaceId === input.spaceId,
    ),
  );
  if (recorded) return { outcome: "recorded" };
  const alert = governingOverdueKeyPoints(input).find(
    (row) =>
      row.candidate.departmentId === input.departmentId &&
      row.candidate.spaceId === input.spaceId &&
      row.candidate.cycleStableKey === input.cycleStableKey,
  );
  if (!alert) return { outcome: "inactive" };
  return {
    outcome: "overdue",
    expectedLocal: alert.expectedLocal,
    keyPointLabel: alert.keyPointLabel,
    locationLabel: alert.locationLabel,
  };
}

/**
 * Current owner fact for one Key Point grain.
 * A thrown read stays thrown so the caller can retry. An empty result is a known answer.
 */
export async function readKeyPointAttentionFact(
  db: Db,
  input: {
    facilityId: string;
    departmentId: string;
    serviceDate: string;
    spaceId: string;
    cycleStableKey: string;
    at: Date;
  },
): Promise<KeyPointAttentionFact> {
  const timeZone = await loadFacilityTimezone(db as PrismaClient, input.facilityId);
  const serviceDate = facilityLocalDateToServiceDate(input.serviceDate);
  const todayKey = toServiceDateKey(getFacilityServiceDate(timeZone, input.at));
  const [cycles, expectations, actuals, adjustments] = await Promise.all([
    loadAuthoritativeKeyPointCatalog(db, {
      facilityId: input.facilityId,
      departmentIds: [input.departmentId],
      serviceDate,
      serviceDateKey: input.serviceDate,
      timeZone,
    }),
    db.operationalCycleKeyTimeDayExpectation.findMany({
      where: {
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        serviceDate,
        cycleStableKey: input.cycleStableKey,
        spaceId: input.spaceId,
      },
      select: {
        id: true,
        facilityId: true,
        departmentId: true,
        cycleId: true,
        cycleStableKey: true,
        cycleVersion: true,
        cycleLabel: true,
        keyTimeGroupId: true,
        spaceId: true,
        configuredDueLocal: true,
        adjustedDueLocal: true,
        adjustedAt: true,
        space: { select: { name: true } },
      },
    }),
    db.operationalCycleKeyPointActual.findMany({
      where: {
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        serviceDate,
        cycleStableKey: input.cycleStableKey,
        spaceId: input.spaceId,
      },
      select: {
        departmentId: true,
        cycleStableKey: true,
        spaceId: true,
        actualLocal: true,
        recordedAt: true,
      },
    }),
    db.operationalCycleTimingAdjustment.findMany({
      where: {
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        serviceDate,
        cycleStableKey: input.cycleStableKey,
        adjustedDueLocal: { not: null },
      },
      select: { cycleId: true, adjustedDueLocal: true, recordedAt: true },
    }),
  ]);
  return describeKeyPointAttention({
    cycles,
    candidates: expectations.map((row) => ({
      id: row.id,
      facilityId: row.facilityId,
      departmentId: row.departmentId,
      cycleId: row.cycleId,
      cycleStableKey: row.cycleStableKey,
      cycleVersion: row.cycleVersion,
      cycleLabel: row.cycleLabel,
      keyTimeGroupId: row.keyTimeGroupId,
      spaceId: row.spaceId,
      spaceName: row.space.name,
      configuredDueLocal: row.configuredDueLocal,
      adjustedDueLocal: row.adjustedDueLocal,
      adjustedAt: row.adjustedAt,
    })),
    actuals,
    adjustments,
    departmentId: input.departmentId,
    spaceId: input.spaceId,
    cycleStableKey: input.cycleStableKey,
    serviceDate: input.serviceDate,
    todayKey,
    timeZone,
    nowLocalHhMm: localHhMmFromInstant(input.at, timeZone),
  });
}
