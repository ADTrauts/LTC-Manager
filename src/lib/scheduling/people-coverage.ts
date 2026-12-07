import { OperationalAssignmentSource } from "@prisma/client";

import { lockCalendarBoard } from "@/lib/calendar-activation/establishment";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import { processNotificationOutboxAfterCommit } from "@/lib/notifications/live-publishers";
import { prisma } from "@/lib/prisma";
import { loadCoverageSlotSnapshot } from "@/lib/scheduling/coverage-episodes/observe";
import { recordCoverageEpisodeTransitions } from "@/lib/scheduling/coverage-episodes/record";

import { formatCallDownReason, isCallDownTemplateKey } from "./call-down";

const MOVE_TEMPLATES = new Set(["reassigned-for-coverage", "emergency-coverage"]);

export function peopleChangeIsMove(template: string | null | undefined): boolean {
  return template != null && MOVE_TEMPLATES.has(template);
}

function dayWindow(serviceDate: string): { start: Date; end: Date } {
  const start = facilityLocalDateToServiceDate(serviceDate);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

export async function markShiftsCalledOff(input: {
  facilityId: string;
  employeeId: string;
  serviceDate: string;
  reason: string;
  now?: Date;
}): Promise<{ marked: number; attentionOutboxIds: string[] }> {
  const { start, end } = dayWindow(input.serviceDate);
  const serviceDateKey = input.serviceDate.slice(0, 10);
  const calledOffAt = input.now ?? new Date();
  const result = await prisma.$transaction(async (tx) => {
    const shifts = await tx.scheduleEntry.findMany({
      where: {
        employeeId: input.employeeId,
        date: { gte: start, lt: end },
        employee: { facilityId: input.facilityId },
      },
      select: { id: true, departmentId: true },
    });
    if (shifts.length === 0) {
      throw new Error("No shift on that date to mark.");
    }
    const departmentIds = [
      ...new Set(shifts.map((shift) => shift.departmentId).filter((id): id is string => Boolean(id))),
    ];
    for (const departmentId of departmentIds.sort()) {
      await lockCalendarBoard(tx, { facilityId: input.facilityId, departmentId, serviceDateKey });
    }
    const before = new Map(
      await Promise.all(
        departmentIds.map(async (departmentId) => [
          departmentId,
          await loadCoverageSlotSnapshot(tx, {
            facilityId: input.facilityId,
            departmentId,
            serviceDateKey,
          }),
        ] as const),
      ),
    );
    await tx.scheduleEntry.updateMany({
      where: { id: { in: shifts.map((shift) => shift.id) } },
      data: { calledOffAt, callOffReason: input.reason },
    });
    const outboxIds: string[] = [];
    for (const departmentId of departmentIds) {
      const sourceId = shifts.find((shift) => shift.departmentId === departmentId)?.id;
      if (!sourceId) continue;
      outboxIds.push(
        ...(await recordCoverageEpisodeTransitions(tx, {
          facilityId: input.facilityId,
          departmentId,
          serviceDateKey,
          before: before.get(departmentId) ?? new Map(),
          occurredAt: calledOffAt,
          sourceType: "schedule_call_off",
          sourceId,
        })),
      );
    }
    return { marked: shifts.length, attentionOutboxIds: outboxIds };
  });
  for (const outboxId of result.attentionOutboxIds) {
    await processNotificationOutboxAfterCommit(outboxId);
  }
  return result;
}

export async function moveDayAssignment(input: {
  facilityId: string;
  employeeId: string;
  serviceDate: string;
  unitId: string;
  reason: string;
  actorUserId: string | null;
}): Promise<{ moved: number }> {
  const serviceDate = facilityLocalDateToServiceDate(input.serviceDate);
  const unit = await prisma.unit.findFirst({
    where: { id: input.unitId, facilityId: input.facilityId },
    select: { id: true },
  });
  if (!unit) throw new Error("Location not found.");
  const assignments = await prisma.operationalAssignment.findMany({
    where: {
      facilityId: input.facilityId,
      employeeId: input.employeeId,
      serviceDate,
      status: { not: "CANCELLED" },
    },
    select: { id: true, unitId: true, departmentId: true, status: true, updatedAt: true },
  });
  if (assignments.length === 0) {
    throw new Error("No assignment on that date to move.");
  }
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    for (const departmentId of [...new Set(assignments.map((row) => row.departmentId))].sort()) {
      await lockCalendarBoard(tx, { facilityId: input.facilityId, departmentId, serviceDateKey: input.serviceDate });
    }
    for (const assignment of assignments) {
      const current = await tx.operationalAssignment.findUnique({
        where: { id: assignment.id }, select: { updatedAt: true, status: true, plan: { select: { status: true } } },
      });
      if (!current || current.updatedAt.getTime() !== assignment.updatedAt.getTime() ||
          current.status === "COMPLETED" || current.plan?.status === "CLOSED") {
        throw new Error("An Assignment changed or has closed. Review the board before moving it.");
      }
      await tx.operationalAssignment.update({
        where: { id: assignment.id },
        data: {
          unitId: unit.id,
          changeReason: input.reason,
          source: OperationalAssignmentSource.REASSIGNMENT,
          lastChangedByUserId: input.actorUserId,
          lastChangedAt: now,
        },
      });
      await tx.operationalAssignmentEvent.create({
        data: {
          assignmentId: assignment.id,
          facilityId: input.facilityId,
          departmentId: assignment.departmentId,
          employeeId: input.employeeId,
          unitId: unit.id,
          serviceDate,
          eventType: "REASSIGNED",
          actorUserId: input.actorUserId,
          fromStatus: assignment.status,
          toStatus: assignment.status,
          summary: "Moved to another location",
          reason: input.reason,
          priorValuesJson: JSON.stringify({ unitId: assignment.unitId }),
          newValuesJson: JSON.stringify({ unitId: unit.id }),
        },
      });
    }
  });
  return { moved: assignments.length };
}

export function callOffReasonFromForm(input: {
  reasonTemplate?: string | null;
  reasonDetails?: string | null;
  reason?: string | null;
}): string {
  const template = input.reasonTemplate?.trim();
  const details = input.reasonDetails?.trim();
  if (template && isCallDownTemplateKey(template)) {
    return formatCallDownReason(template, details);
  }
  const freeText = input.reason?.trim() || details;
  if (!freeText || freeText.length < 3) {
    throw new Error("Reason must be at least 3 characters.");
  }
  return freeText;
}
