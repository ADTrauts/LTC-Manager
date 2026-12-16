/**
 * Review adapter for the shared historical Key Point reconstruction.
 */

import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { localHhMmFromInstant } from "@/lib/operational-cycles/key-time-day-expectation";
import { toServiceDateKey } from "@/lib/operational-time";
import {
  reconstructKeyPointHistory,
  visibleCyclesForServiceDate,
  type KeyPointHistoryActual,
  type KeyPointHistoryAdjustment,
  type KeyPointHistoryExpectation,
} from "@/lib/timeline/reconstruct-key-points";

import type { ReviewCycleFact, ReviewKeyTimeActual } from "./types";

export function reviewCyclesForServiceDate<T extends OperationalCycleDefinition>(
  cycles: readonly T[],
  serviceDate: string,
): T[] {
  return visibleCyclesForServiceDate(cycles, serviceDate);
}

export function reconstructReviewKeyPoints(input: {
  cycles: readonly ReviewCycleFact[];
  expectations: readonly KeyPointHistoryExpectation[];
  actuals: readonly KeyPointHistoryActual[];
  adjustments: readonly KeyPointHistoryAdjustment[];
  serviceDate: string;
  departmentId: string;
  timeZone: string;
  todayKey: string;
  now: Date;
  visibleSpaceIds?: ReadonlySet<string>;
}): ReviewKeyTimeActual[] {
  return reconstructKeyPointHistory({
    cycles: input.cycles,
    expectations: input.expectations,
    actuals: input.actuals,
    adjustments: input.adjustments,
    serviceDate: input.serviceDate,
    departmentId: input.departmentId,
    timeZone: input.timeZone,
    todayKey: input.todayKey,
    nowLocalHhMm: localHhMmFromInstant(input.now, input.timeZone),
    serviceDateKeyOf: toServiceDateKey,
    visibleSpaceIds: input.visibleSpaceIds,
  }).map((row) => ({
    spaceId: row.spaceId,
    cycleId: row.cycleId,
    departmentId: row.departmentId,
    cycleStableKey: row.cycleStableKey,
    cycleVersion: row.governingVersion,
    cycleLabel: row.cycleLabel,
    configuredDueLocal: row.plannedLocal ?? row.effectiveLocal ?? "",
    adjustedDueLocal: row.adjustedLocal,
    completedAt: row.recordedAt,
    occurredAt: row.occurredAt,
    actualLocal: row.actualLocal,
    pending: row.pending,
    deadlineUncertain: row.deadlineUncertain,
    recordedAt: row.recordedAt,
    required: row.required,
    occurrenceKey: row.occurrenceKey,
    evidenceKind: row.evidenceKind,
  }));
}
