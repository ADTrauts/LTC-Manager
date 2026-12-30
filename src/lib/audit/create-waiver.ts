import { loadAuditOperationalRecords } from "./load-audit-records";
import type { Prisma, PrismaClient } from "@prisma/client";

import { facilityLocalDateToServiceDate } from "@/lib/operational-time";

import { waiverCreateDecision } from "./waiver";

type Db = PrismaClient | Prisma.TransactionClient;

export async function createOperationalRecordWaiver(
  client: Db,
  input: {
    facilityId: string;
    departmentId: string;
    logAttachmentId: string;
    requirementKey: string;
    operationalDateKey: string;
    reason: string;
    actorMaySubmit: boolean;
    recordedByUserId?: string | null;
    recordedByEmployeeId?: string | null;
    recordedByLabel?: string | null;
    recordedAt?: Date;
  },
): Promise<{ id: string }> {
  const attachment = await client.logAttachment.findFirst({
    where: {
      id: input.logAttachmentId,
      facilityId: input.facilityId,
      departmentId: input.departmentId,
    },
    select: { id: true, waiverAllowed: true },
  });
  if (!attachment) throw new Error("Record requirement not found.");
  const existing = await client.operationalEvidenceRecord.findFirst({
    where: {
      facilityId: input.facilityId,
      followsRecordId: null,
      OR: [{ requirementKey: input.requirementKey }, { logRequirementKey: input.requirementKey }],
    },
    select: { id: true },
  });
  const decision = waiverCreateDecision({
    waiverAllowed: attachment.waiverAllowed,
    slotAlreadyRecorded: Boolean(existing),
    actorMaySubmit: input.actorMaySubmit,
    reason: input.reason,
  });
  if (!decision.ok) throw new Error(decision.reason);
  const recordedAt = input.recordedAt ?? new Date();
  const date = input.operationalDateKey;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date) throw new Error("Invalid service date.");
  // Re-evaluate the submitted choice. Another attachment's permission, an event,
  // a stale page, an unavailable schedule or an unexpired window cannot grant a waiver.
  const { slots } = await loadAuditOperationalRecords(client, {
    facilityId: input.facilityId, departmentId: input.departmentId,
    fromDateKey: date, toDateKey: date, now: recordedAt,
  });
  if (!slots.some((slot) => slot.serviceDate === date && slot.departmentId === input.departmentId &&
      slot.requirementSegmentId === attachment.id && slot.requirementKey === input.requirementKey &&
      slot.slotState === "NOT_COMPLETE" && slot.waiverAllowed && !slot.record && !slot.waiver)) {
    throw new Error("This check is no longer available to waive. Refresh the report.");
  }
  const created = await client.operationalRecordWaiver.create({
    data: {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      logAttachmentId: attachment.id,
      requirementKey: input.requirementKey,
      operationalDate: facilityLocalDateToServiceDate(input.operationalDateKey),
      reason: input.reason.trim(),
      recordedByUserId: input.recordedByUserId ?? null,
      recordedByEmployeeId: input.recordedByEmployeeId ?? null,
      recordedByLabel: input.recordedByLabel ?? null,
      recordedAt,
    },
    select: { id: true },
  });
  return created;
}
