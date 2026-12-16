/**
 * Key Point attention intake.
 * The domain decides the occurrence. Notifications does not read the screen.
 * `milestone.*` is the catalog id. The product word is Key Point.
 */

import type { Prisma } from "@prisma/client";

import { enqueueNotificationEvent } from "@/lib/notifications/outbox";
import { refreshKeyPointAttention } from "@/lib/notifications/processing";
import {
  keyPointDeadlineMovedIntakeDedupeKey,
  keyPointOverdueIntakeDedupeKey,
  keyPointRecordedIntakeDedupeKey,
  type KeyPointAttentionThread,
} from "@/lib/notifications/thread-key";
import { establishedKeyPointOccurrenceKey } from "@/lib/timeline";

export type KeyPointAttentionGrain = Omit<KeyPointAttentionThread, "kind"> & {
  expectedLocal: string;
  locationLabel: string;
  keyPointLabel: string;
  /** Stored expectation id. Older events omit it; the thread key does not use it. */
  expectationId?: string | null;
  /** Recheck a previously used minute after a timing edit. */
  revised?: boolean;
};

function payload(grain: KeyPointAttentionGrain): Prisma.InputJsonValue {
  return {
    serviceDate: grain.serviceDate,
    departmentId: grain.departmentId,
    spaceId: grain.spaceId,
    cycleStableKey: grain.cycleStableKey,
    expectedLocal: grain.expectedLocal,
    locationLabel: grain.locationLabel,
    keyPointLabel: grain.keyPointLabel,
    ...(grain.expectationId
      ? {
          occurrenceKey: establishedKeyPointOccurrenceKey({
            serviceDate: grain.serviceDate,
            expectationId: grain.expectationId,
          }),
        }
      : {}),
  };
}

function thread(grain: KeyPointAttentionGrain): Omit<KeyPointAttentionThread, "kind"> {
  return {
    facilityId: grain.facilityId,
    serviceDate: grain.serviceDate,
    departmentId: grain.departmentId,
    spaceId: grain.spaceId,
    cycleStableKey: grain.cycleStableKey,
  };
}

export async function enqueueKeyPointOverdue(
  tx: Prisma.TransactionClient,
  grain: KeyPointAttentionGrain,
  occurredAt: Date,
): Promise<string | null> {
  const identity = thread(grain);
  const dedupeKey = keyPointOverdueIntakeDedupeKey(identity, grain.expectedLocal);
  const result = await enqueueNotificationEvent(tx, {
    facilityId: grain.facilityId,
    departmentId: grain.departmentId,
    eventType: "milestone.overdue",
    aggregateType: "key_point_occurrence",
    aggregateId: `${grain.serviceDate}:${grain.spaceId}:${grain.cycleStableKey}`,
    occurredAt,
    dedupeKey,
    payload: payload(grain),
  });
  if (result.outcome === "duplicate" && grain.revised) {
    await refreshKeyPointAttention(tx, { facilityId: grain.facilityId, dedupeKey, at: occurredAt });
  }
  return result.outcome === "created" ? result.id : null;
}

export async function enqueueKeyPointRecorded(
  tx: Prisma.TransactionClient,
  grain: KeyPointAttentionGrain,
  occurredAt: Date,
): Promise<string | null> {
  const identity = thread(grain);
  const result = await enqueueNotificationEvent(tx, {
    facilityId: grain.facilityId,
    departmentId: grain.departmentId,
    eventType: "milestone.recorded",
    aggregateType: "key_point_occurrence",
    aggregateId: `${grain.serviceDate}:${grain.spaceId}:${grain.cycleStableKey}`,
    occurredAt,
    dedupeKey: keyPointRecordedIntakeDedupeKey(identity),
    payload: payload(grain),
  });
  return result.outcome === "created" ? result.id : null;
}

export async function enqueueKeyPointDeadlineMoved(
  tx: Prisma.TransactionClient,
  grain: KeyPointAttentionGrain,
  occurredAt: Date,
): Promise<string | null> {
  const identity = thread(grain);
  const dedupeKey = keyPointDeadlineMovedIntakeDedupeKey(identity, grain.expectedLocal);
  const result = await enqueueNotificationEvent(tx, {
    facilityId: grain.facilityId,
    departmentId: grain.departmentId,
    eventType: "milestone.deadline_moved",
    aggregateType: "key_point_occurrence",
    aggregateId: `${grain.serviceDate}:${grain.spaceId}:${grain.cycleStableKey}`,
    occurredAt,
    dedupeKey,
    payload: payload(grain),
  });
  if (result.outcome === "duplicate") {
    await refreshKeyPointAttention(tx, { facilityId: grain.facilityId, dedupeKey, at: occurredAt });
  }
  return result.outcome === "created" ? result.id : null;
}
