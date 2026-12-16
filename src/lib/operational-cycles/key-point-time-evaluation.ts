/**
 * Scheduled Evaluation asks whether a REQUIRED location-grain Key Point
 * passed its expected facility-local minute without an actual.
 * Department-grain Key Points are not evaluated. They have no room occurrence row.
 */

import type { PrismaClient } from "@prisma/client";

import {
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { SCHEDULED_EVALUATION_FACILITY_BATCH } from "@/lib/scheduled-evaluation/cadence";
import {
  forFacilityRotation,
  readEvaluationCheckpoint,
  writeEvaluationCheckpoint,
} from "@/lib/scheduled-evaluation/continuation";
import type { ScheduledEvaluationResult } from "@/lib/scheduled-evaluation/types";

import { enqueueKeyPointOverdue } from "./key-point-attention";
import {
  governingOverdueKeyPoints,
  loadAuthoritativeKeyPointCatalog,
  type KeyPointActualFact,
  type KeyPointCandidate,
} from "./key-point-attention-fact";
import { localHhMmFromInstant } from "./key-time-day-expectation";

const EXPECTATION_BATCH = 100;

type Db = PrismaClient;

const EMPTY: ScheduledEvaluationResult = {
  facilitiesScanned: 0,
  candidates: 0,
  transitions: 0,
  reevaluations: 0,
  failures: 0,
  outboxIds: [],
};

function utcDateWindow(now: Date): { from: Date; to: Date } {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    from: new Date(day.getTime() - 24 * 60 * 60 * 1000),
    to: new Date(day.getTime() + 24 * 60 * 60 * 1000),
  };
}

export async function evaluateKeyPointOverdue(
  input: { db: Db; now: Date; facilityIds?: string[]; control?: { deadline: Date; owner?: string; renew: () => Promise<boolean> } },
): Promise<ScheduledEvaluationResult> {
  const result: ScheduledEvaluationResult = { ...EMPTY, outboxIds: [] };
  const window = utcDateWindow(input.now);
  const checkpoint = input.facilityIds
    ? { facilityCursor: null, recordCursor: null, recordFacilityId: null }
    : await readEvaluationCheckpoint(input.db, "key-points.overdue");
  const discovered = await input.db.operationalCycleKeyTimeDayExpectation.findMany({
    where: {
      facility: { operationsSuspendedAt: null },
      serviceDate: { gte: window.from, lte: window.to },
      ...(input.facilityIds ? { facilityId: { in: input.facilityIds } } : {}),
    },
    distinct: ["facilityId"],
    select: { facilityId: true },
    orderBy: { facilityId: "asc" },
  });
  const ordered = [...new Set(discovered.map((row) => row.facilityId))].sort();
  const rotation = await forFacilityRotation({
    orderedIds: ordered,
    checkpoint,
    batchSize: SCHEDULED_EVALUATION_FACILITY_BATCH,
    oneList: Boolean(input.facilityIds),
    control: input.control,
    visit: async (facilityId, afterId) => {
      try {
        const scanned = await evaluateFacility(input.db, facilityId, input.now, afterId, input.control?.deadline);
        if (!afterId) result.facilitiesScanned += 1;
        result.candidates += scanned.candidates;
        result.transitions += scanned.transitions;
        result.outboxIds.push(...scanned.outboxIds);
        return { full: scanned.full, lastId: scanned.lastId };
      } catch (error) {
        result.failures += 1;
        result.facilitiesScanned += 1;
        console.info(
          JSON.stringify({
            event: "scheduled_evaluation",
            evaluator: "key-points.overdue",
            outcome: "facility_failed",
            facilityId,
            error: error instanceof Error ? error.name : "Error",
          }),
        );
        return { full: false, lastId: null };
      }
    },
  });
  result.cycleCompleted = input.facilityIds ? true : rotation.cycleCompleted;
  if (!input.facilityIds) {
    await writeEvaluationCheckpoint(input.db, "key-points.overdue", rotation.checkpoint, {
      owner: input.control?.owner,
      cycleCompleted: rotation.cycleCompleted,
      now: input.now,
    });
  }
  return result;
}

async function evaluateFacility(
  db: Db,
  facilityId: string,
  now: Date,
  afterId: string | null,
  deadline?: Date,
): Promise<Pick<ScheduledEvaluationResult, "candidates" | "transitions" | "outboxIds"> & { full: boolean; lastId: string | null }> {
  const timezone = await loadFacilityTimezone(db, facilityId);
  const serviceDate = getFacilityServiceDate(timezone, now);
  const serviceDateKey = toServiceDateKey(serviceDate);
  const nowLocal = localHhMmFromInstant(now, timezone);
  const expectations = await db.operationalCycleKeyTimeDayExpectation.findMany({
    where: { facilityId, serviceDate, ...(afterId ? { id: { gt: afterId } } : {}) },
    orderBy: [{ id: "asc" }],
    take: EXPECTATION_BATCH,
    select: {
      id: true,
      facilityId: true,
      departmentId: true,
      cycleId: true,
      cycleStableKey: true,
      cycleVersion: true,
      cycleLabel: true,
      keyTimeGroupId: true,
      configuredDueLocal: true,
      adjustedDueLocal: true,
      adjustedAt: true,
      spaceId: true,
      space: { select: { name: true } },
    },
  });
  const scanned: KeyPointCandidate[] = [];
  let interrupted = false;
  for (const row of expectations) {
    if (deadline && Date.now() >= deadline.getTime()) {
      interrupted = true;
      break;
    }
    scanned.push({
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
    });
  }
  const departmentIds = [...new Set(scanned.map((row) => row.departmentId))];
  const stableKeys = [...new Set(scanned.map((row) => row.cycleStableKey))];
  const catalogs = await loadAuthoritativeKeyPointCatalog(db, {
    facilityId,
    departmentIds,
    serviceDate,
    serviceDateKey,
    timeZone: timezone,
  });
  const actuals: KeyPointActualFact[] = departmentIds.length
    ? await db.operationalCycleKeyPointActual.findMany({
        where: {
          facilityId,
          serviceDate,
          departmentId: { in: departmentIds },
          spaceId: { not: null },
          cycleStableKey: { in: stableKeys },
        },
        select: {
          departmentId: true,
          cycleStableKey: true,
          spaceId: true,
          actualLocal: true,
          recordedAt: true,
        },
      })
    : [];
  const cycleIds = [...new Set(scanned.map((row) => row.cycleId))];
  const adjustments = cycleIds.length
    ? await db.operationalCycleTimingAdjustment.findMany({
        where: {
          facilityId,
          serviceDate,
          adjustedDueLocal: { not: null },
          cycleId: { in: cycleIds },
        },
        orderBy: { recordedAt: "desc" },
        select: { cycleId: true, adjustedDueLocal: true, recordedAt: true },
      })
    : [];
  const alerts = governingOverdueKeyPoints({
    catalogs,
    candidates: scanned,
    actuals,
    adjustments,
    serviceDate: serviceDateKey,
    todayKey: serviceDateKey,
    timeZone: timezone,
    nowLocalHhMm: nowLocal,
  });
  const alertById = new Map(alerts.map((alert) => [alert.candidate.id, alert] as const));

  const outboxIds: string[] = [];
  let transitions = 0;
  let lastHandled = afterId;
  let writeStopped = false;
  for (const row of scanned) {
    const alert = alertById.get(row.id);
    if (alert) {
      if (deadline && Date.now() >= deadline.getTime()) {
        writeStopped = true;
        break;
      }
      const created = await db.$transaction((tx) =>
        enqueueKeyPointOverdue(
          tx,
          {
            facilityId: alert.candidate.facilityId,
            serviceDate: serviceDateKey,
            departmentId: alert.candidate.departmentId,
            spaceId: alert.candidate.spaceId,
            cycleStableKey: alert.candidate.cycleStableKey,
            expectedLocal: alert.expectedLocal,
            locationLabel: alert.locationLabel,
            keyPointLabel: alert.keyPointLabel,
            expectationId: alert.candidate.id,
            revised: alert.revised,
          },
          now,
        ),
      );
      if (created) {
        transitions += 1;
        outboxIds.push(created);
      }
    }
    lastHandled = row.id;
  }
  return {
    candidates: alerts.length,
    transitions,
    outboxIds,
    full: interrupted || writeStopped || expectations.length === EXPECTATION_BATCH,
    lastId: lastHandled,
  };
}
