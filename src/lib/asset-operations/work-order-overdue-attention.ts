/**
 * Work Order overdue attention.
 * The Work Order owns the deadline. This file publishes that fact.
 * It does not decide the deadline, and it does not read Work Order priority.
 */

import type { Prisma } from "@prisma/client";

import { enqueueNotificationEvent } from "@/lib/notifications/outbox";
import {
  workOrderOverdueAssigneeIntakeDedupeKey,
  workOrderOverdueEndedIntakeDedupeKey,
  workOrderOverdueIntakeDedupeKey,
  workOrderOverdueResolvedIntakeDedupeKey,
} from "@/lib/notifications/thread-key";
import { projectWorkOrder, workOrderOccurrenceKey } from "@/lib/timeline";

import { evaluateWorkOrderDueState } from "./work-order-due-state";

type Tx = Prisma.TransactionClient;

export type WorkOrderDueSnapshot = {
  status: string;
  dueAt: Date | null;
  assignedEmployeeId: string | null;
  responsibleDepartmentId?: string | null;
};

async function loadWorkOrder(tx: Tx, repairId: string) {
  return tx.repair.findFirst({
    where: { id: repairId },
    select: {
      id: true,
      title: true,
      status: true,
      dueAt: true,
      assignedEmployeeId: true,
      responsibleDepartmentId: true,
      requestingDepartmentId: true,
      priority: true,
      responseRequirement: true,
      pmOccurrenceId: true,
      assetId: true,
      unitId: true,
      spaceId: true,
      completedAt: true,
      unit: { select: { facilityId: true, name: true, facility: { select: { timezone: true } } } },
      space: { select: { name: true } },
    },
  });
}

export type WorkOrderOverdueConfirmation =
  | {
      outcome: "overdue";
      repairId: string;
      facilityId: string;
      departmentId: string | null;
      dueAt: Date;
      assigneeEmployeeId: string | null;
      locationLabel: string;
      subjectLabel: string;
    }
  | { outcome: "resolved" }
  | { outcome: "ended" }
  | { outcome: "missing" };

/**
 * The repair row inside the caller's transaction.
 * Discovery is only a candidate. Completion resolves. Cancellation, postponement,
 * and a cleared deadline end the condition. Hold and vendor wait keep it.
 */
export async function confirmWorkOrderOverdueOpening(
  tx: Tx,
  input: { repairId: string; at: Date },
): Promise<WorkOrderOverdueConfirmation> {
  const repair = await loadWorkOrder(tx, input.repairId);
  if (!repair?.unit.facilityId) return { outcome: "missing" };
  const departmentId = repair.responsibleDepartmentId ?? repair.requestingDepartmentId;
  const projected = projectWorkOrder({
    id: repair.id,
    status: repair.status,
    dueAt: repair.dueAt,
    now: input.at,
    timeZone: repair.unit.facility?.timezone ?? null,
    departmentId,
    unitId: repair.unitId,
    spaceId: repair.spaceId,
    assetId: repair.assetId,
    assignedEmployeeId: repair.assignedEmployeeId,
    priority: repair.priority,
    responseRequirement: repair.responseRequirement,
    pmOccurrenceId: repair.pmOccurrenceId,
    label: repair.title,
    completedAt: repair.completedAt,
  });
  if (projected.dueState === "OVERDUE" && projected.dueAt) {
    const place = [repair.space?.name, repair.unit.name].filter(Boolean).join(", ");
    return {
      outcome: "overdue",
      repairId: repair.id,
      facilityId: repair.unit.facilityId,
      departmentId,
      dueAt: projected.dueAt,
      assigneeEmployeeId: projected.assignedEmployeeId,
      locationLabel: place || repair.unit.name,
      subjectLabel: repair.title,
    };
  }
  if (repair.status === "COMPLETED") return { outcome: "resolved" };
  return { outcome: "ended" };
}

export async function enqueueWorkOrderOverdue(
  tx: Tx,
  input: {
    repairId: string;
    dueAt: Date;
    assigneeEmployeeId: string | null;
    occurredAt: Date;
    intake: "deadline" | "assignee";
    historyEventId?: string | null;
  },
): Promise<{ id: string; created: boolean } | null> {
  const current = await confirmWorkOrderOverdueOpening(tx, {
    repairId: input.repairId,
    at: input.occurredAt,
  });
  if (current.outcome !== "overdue") return null;
  const result = await enqueueNotificationEvent(tx, {
    facilityId: current.facilityId,
    departmentId: current.departmentId,
    eventType: "work_order.overdue",
    aggregateType: "work_order_overdue",
    aggregateId: current.repairId,
    occurredAt: input.occurredAt,
    dedupeKey:
      input.intake === "assignee"
        ? workOrderOverdueAssigneeIntakeDedupeKey(current.repairId, current.dueAt, current.assigneeEmployeeId)
        : workOrderOverdueIntakeDedupeKey(current.repairId, current.dueAt, input.historyEventId),
    payload: {
      repairId: current.repairId,
      dueAt: current.dueAt.toISOString(),
      assigneeEmployeeId: current.assigneeEmployeeId,
      locationLabel: current.locationLabel,
      subjectLabel: current.subjectLabel,
      occurrenceKey: workOrderOccurrenceKey(current.repairId),
    },
  });
  return { id: result.id, created: result.outcome === "created" };
}

export async function enqueueWorkOrderOverdueEnded(
  tx: Tx,
  input: {
    repairId: string;
    historyEventId: string;
    occurredAt: Date;
    endedReason: "deadline_moved" | "deadline_removed" | "work_order_cancelled";
  },
): Promise<string> {
  const repair = await loadWorkOrder(tx, input.repairId);
  if (!repair?.unit.facilityId) {
    throw new Error("Work Order overdue requires the Work Order facility");
  }
  const result = await enqueueNotificationEvent(tx, {
    facilityId: repair.unit.facilityId,
    departmentId: repair.responsibleDepartmentId ?? repair.requestingDepartmentId,
    eventType: "work_order.overdue_ended",
    aggregateType: "work_order_overdue",
    aggregateId: input.historyEventId,
    occurredAt: input.occurredAt,
    dedupeKey: workOrderOverdueEndedIntakeDedupeKey(input.historyEventId),
    payload: {
      repairId: repair.id,
      endedReason: input.endedReason,
    },
  });
  return result.id;
}

export async function enqueueWorkOrderOverdueResolved(
  tx: Tx,
  input: { repairId: string; historyEventId: string; occurredAt: Date },
): Promise<string> {
  const repair = await loadWorkOrder(tx, input.repairId);
  if (!repair?.unit.facilityId) {
    throw new Error("Work Order overdue requires the Work Order facility");
  }
  const result = await enqueueNotificationEvent(tx, {
    facilityId: repair.unit.facilityId,
    departmentId: repair.responsibleDepartmentId ?? repair.requestingDepartmentId,
    eventType: "work_order.overdue_resolved",
    aggregateType: "work_order_overdue",
    aggregateId: input.historyEventId,
    occurredAt: input.occurredAt,
    dedupeKey: workOrderOverdueResolvedIntakeDedupeKey(input.historyEventId),
    payload: { repairId: repair.id },
  });
  return result.id;
}

/**
 * Publish the overdue transition the Work Order write already knows.
 * The clock uses enqueueWorkOrderOverdue directly for a time-only crossing.
 */
export async function syncWorkOrderDueAttention(
  tx: Tx,
  input: {
    repairId: string;
    before: WorkOrderDueSnapshot;
    after: WorkOrderDueSnapshot;
    historyEventId: string | null;
    occurredAt: Date;
  },
): Promise<string[]> {
  const beforeState = evaluateWorkOrderDueState({
    status: input.before.status,
    dueAt: input.before.dueAt,
    now: input.occurredAt,
  });
  const afterState = evaluateWorkOrderDueState({
    status: input.after.status,
    dueAt: input.after.dueAt,
    now: input.occurredAt,
  });
  const dueChanged = (input.before.dueAt?.getTime() ?? null) !== (input.after.dueAt?.getTime() ?? null);
  const assigneeChanged = input.before.assignedEmployeeId !== input.after.assignedEmployeeId;

  if (afterState === "OVERDUE" && input.after.dueAt) {
    const opened = beforeState !== "OVERDUE" || dueChanged;
    const ownerChanged = input.before.responsibleDepartmentId !== input.after.responsibleDepartmentId;
    if (!opened && !assigneeChanged && !ownerChanged) return [];
    const published = await enqueueWorkOrderOverdue(tx, {
      repairId: input.repairId,
      dueAt: input.after.dueAt,
      assigneeEmployeeId: input.after.assignedEmployeeId,
      occurredAt: input.occurredAt,
      intake: opened ? "deadline" : "assignee",
      historyEventId: input.historyEventId,
    });
    if (published && !published.created) {
      const { refreshLiveWorkOrderOverdue } = await import("@/lib/notifications/processing");
      await refreshLiveWorkOrderOverdue(tx, { repairId: input.repairId, at: input.occurredAt });
    }
    return published?.created ? [published.id] : [];
  }

  if (beforeState !== "OVERDUE" || !input.historyEventId) return [];
  if (input.after.status === "COMPLETED") {
    return [
      await enqueueWorkOrderOverdueResolved(tx, {
        repairId: input.repairId,
        historyEventId: input.historyEventId,
        occurredAt: input.occurredAt,
      }),
    ];
  }
  const endedReason =
    input.after.status === "CANCELLED"
      ? "work_order_cancelled"
      : input.after.dueAt
        ? "deadline_moved"
        : "deadline_removed";
  return [
    await enqueueWorkOrderOverdueEnded(tx, {
      repairId: input.repairId,
      historyEventId: input.historyEventId,
      occurredAt: input.occurredAt,
      endedReason,
    }),
  ];
}
