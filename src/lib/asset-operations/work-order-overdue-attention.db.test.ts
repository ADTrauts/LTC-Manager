/**
 * Work Order overdue attention.
 * Opt in via VERIFY_DATABASE_URL (a disposable migrated database).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { PrismaClient, RoleKey } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { acknowledgeNotification, markNotificationRead } from "@/lib/notifications/lifecycle";
import { processNotificationOutboxRow } from "@/lib/notifications/processing";
import { getActiveAttentionCountForUser, loadNotificationCenter } from "@/lib/notifications/queries";
import { processScheduledEvaluationOutbox } from "@/lib/scheduled-evaluation/run";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

import { workOrderDeadlineFromCivilDate } from "./work-order-due-state";
import {
  enqueueWorkOrderOverdue,
  enqueueWorkOrderOverdueEnded,
  enqueueWorkOrderOverdueResolved,
} from "./work-order-overdue-attention";
import { evaluateWorkOrderOverdue } from "./work-order-time-evaluation";
import {
  assignResponsibleEmployee,
  createWorkOrderDirect,
  recordWorkOrderDeadline,
  updateWorkOrderStatus,
} from "./work-order-service";

const databaseUrl = process.env.VERIFY_DATABASE_URL;
if (databaseUrl) assertDisposableDatabaseUrl(databaseUrl);
const skip = databaseUrl ? false : "set VERIFY_DATABASE_URL to a disposable migrated database to run these";

function tag() {
  return randomBytes(4).toString("hex");
}

function supervisor(facilityId: string, userId: string, departmentId: string): FacilitySession {
  return {
    uid: userId,
    authKind: "user",
    authMethod: "PASSWORD",
    scopeKind: "facility",
    role: "SUPERVISOR",
    name: "Work Order Supervisor",
    email: "work-order-due@example.test",
    facilityId,
    primaryDepartmentId: departmentId,
    sessionVersion: 1,
  } as FacilitySession;
}

test("work order overdue follows the deadline and stays separate from assignment", { skip }, async () => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = tag();
  const previousFlag = process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED;
  process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = "false";
  const ids: { orgId?: string; facilityIds: string[]; userIds: string[] } = { facilityIds: [], userIds: [] };
  const future = new Date("2026-07-20T16:00:00.000Z");
  const before = new Date("2026-07-20T15:00:00.000Z");
  const crossed = new Date("2026-07-20T16:00:00.000Z");
  const later = new Date("2026-07-21T16:00:00.000Z");
  const stillPast = new Date("2026-07-20T15:30:00.000Z");
  const again = new Date("2026-07-22T12:00:00.000Z");
  try {
    await db.role.upsert({
      where: { key: RoleKey.SUPERVISOR },
      create: { key: RoleKey.SUPERVISOR, name: "SUPERVISOR" },
      update: { isActive: true },
    });
    const role = await db.role.findUniqueOrThrow({ where: { key: RoleKey.SUPERVISOR } });
    const org = await db.organization.create({ data: { name: `WO Due ${suffix}` } });
    ids.orgId = org.id;
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: `Due Facility ${suffix}`, timezone: "America/New_York" },
    });
    ids.facilityIds.push(facility.id);
    const department = await db.department.create({
      data: { facilityId: facility.id, key: `MAINT_${suffix}`, name: "Maintenance", isActive: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `Kitchen ${suffix}`, unitType: "KITCHEN" },
    });
    const space = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `Dishroom ${suffix}`, spaceType: "SERVICE_AREA" },
    });

    async function person(label: string, linkUser = true) {
      const user = await db.user.create({
        data: {
          email: `due-${label}-${suffix}@example.test`,
          displayName: label,
          facilityId: facility.id,
          roleId: role.id,
          passwordHash: "hash",
          emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      ids.userIds.push(user.id);
      const access = await db.userFacilityAccess.create({
        data: { userId: user.id, facilityId: facility.id, isActive: true },
      });
      await db.userFacilityRolePeriod.create({
        data: { userFacilityAccessId: access.id, roleKey: RoleKey.SUPERVISOR, startsAt: new Date("2026-01-01T00:00:00.000Z") },
      });
      const employee = await db.employee.create({
        data: {
          facilityId: facility.id,
          userId: linkUser ? user.id : null,
          firstName: "Due",
          lastName: label,
          email: user.email,
          roleType: RoleKey.STAFF,
          primaryDepartmentId: department.id,
        },
      });
      return { user, employee };
    }

    const actor = await person("actor");
    const employeeA = await person("a");
    const employeeB = await person("b");
    const session = supervisor(facility.id, actor.user.id, department.id);

    async function overdueRows(repairId: string) {
      return db.notification.findMany({
        where: { facilityId: facility.id, sourceType: "work_order_overdue", metadata: { path: ["repairId"], equals: repairId } },
        include: { recipients: true },
      });
    }

    const waiting = await createWorkOrderDirect(session, {
      facilityId: facility.id,
      departmentId: department.id,
      unitId: unit.id,
      spaceId: space.id,
      title: "Filter change",
      description: "Not due yet",
      responsibleDepartmentId: department.id,
      assignedEmployeeId: employeeA.employee.id,
      priority: "EMERGENCY",
      dueAt: future,
      targetDate: new Date("2026-07-01T00:00:00.000Z"),
      client: db,
      now: before,
    });
    assert.equal(await overdueRows(waiting.id).then((rows) => rows.length), 0);
    const quietClock = await evaluateWorkOrderOverdue({ db, now: before, facilityIds: [facility.id] });
    assert.equal(quietClock.transitions, 0);

    const [firstRun, secondRun] = await Promise.all([
      evaluateWorkOrderOverdue({ db, now: crossed, facilityIds: [facility.id] }),
      evaluateWorkOrderOverdue({ db, now: crossed, facilityIds: [facility.id] }),
    ]);
    const opened = [...new Set([...firstRun.outboxIds, ...secondRun.outboxIds])];
    assert.equal(opened.length, 1);
    await processScheduledEvaluationOutbox(db, opened);
    const repeat = await evaluateWorkOrderOverdue({ db, now: crossed, facilityIds: [facility.id] });
    assert.equal(repeat.transitions, 0);
    const openedRows = await overdueRows(waiting.id);
    assert.equal(openedRows.length, 1);
    assert.equal(openedRows[0]?.priority, "NEEDS_ATTENTION");
    assert.equal(openedRows[0]?.requiresAcknowledgement, true);
    assert.equal(openedRows[0]?.recipients.length, 1);
    assert.equal(openedRows[0]?.recipients[0]?.userId, employeeA.user.id);
    assert.equal(openedRows[0]?.actionPath, `/repairs/${waiting.id}`);
    const assignment = await db.notification.findFirst({
      where: { facilityId: facility.id, sourceType: "work_order_assignment", metadata: { path: ["repairId"], equals: waiting.id } },
    });
    assert.ok(assignment);
    assert.notEqual(assignment?.id, openedRows[0]?.id);

    const center = await loadNotificationCenter(db, {
      userId: employeeA.user.id,
      facilityId: facility.id,
      now: crossed,
      timeZone: "America/New_York",
    });
    assert.equal(center.status, "ready");
    if (center.status !== "ready") return;
    assert.equal(center.needsAttention.length, 1);
    assert.equal(center.needsAttention[0]?.title, "Work Order is overdue");
    assert.equal(center.needsAttention[0]?.priorityLabel, "Needs Attention");
    assert.match(center.needsAttention[0]?.body ?? "", /Dishroom/);
    assert.equal(center.needsAttention[0]?.actionLabel, "Open Work Order");
    assert.match(center.needsAttention[0]?.explanations.join(" ") ?? "", /Work Order is assigned to you/);
    assert.equal(center.updates.length, 1);
    assert.equal(center.updates[0]?.title, "Work Order assigned");
    assert.equal(
      await getActiveAttentionCountForUser(db, { userId: employeeA.user.id, facilityId: facility.id, now: crossed }),
      1,
    );
    const read = await markNotificationRead(db, {
      notificationId: openedRows[0]!.id,
      userId: employeeA.user.id,
      facilityId: facility.id,
      readAt: crossed,
    });
    assert.equal(read.resolvedAt, null);
    await acknowledgeNotification(db, {
      notificationId: openedRows[0]!.id,
      userId: employeeA.user.id,
      facilityId: facility.id,
      acknowledgedAt: crossed,
    });
    const afterAck = await db.notification.findUniqueOrThrow({ where: { id: openedRows[0]!.id } });
    assert.equal(afterAck.resolvedAt, null);

    const still = await recordWorkOrderDeadline(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: waiting.id,
      dueAt: stillPast,
      client: db,
      now: crossed,
    });
    assert.equal(still.status, "ASSIGNED");
    const stillRows = await overdueRows(waiting.id);
    assert.equal(stillRows.length, 1);
    assert.equal(stillRows[0]?.id, openedRows[0]?.id);
    assert.equal(stillRows[0]?.expiresAt, null);
    assert.equal(stillRows[0]?.resolvedAt, null);

    const extended = await recordWorkOrderDeadline(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: waiting.id,
      dueAt: later,
      client: db,
      now: crossed,
    });
    assert.equal(extended.status, "ASSIGNED");
    const ended = await db.notification.findUniqueOrThrow({ where: { id: openedRows[0]!.id } });
    assert.ok(ended.expiresAt);
    assert.equal(ended.resolvedAt, null);
    const endedMeta = ended.metadata as { endedReason?: string };
    assert.equal(endedMeta.endedReason, "deadline_moved");

    const missedAgain = await recordWorkOrderDeadline(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: waiting.id,
      dueAt: stillPast,
      client: db,
      now: again,
    });
    assert.equal(missedAgain.id, waiting.id);
    const reopened = await overdueRows(waiting.id);
    assert.equal(reopened.length, 1);
    assert.equal(reopened[0]?.id, openedRows[0]?.id);
    assert.equal(reopened[0]?.expiresAt, null);
    assert.equal(reopened[0]?.resolvedAt, null);

    await updateWorkOrderStatus(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: waiting.id,
      toStatus: "ON_HOLD",
      client: db,
      now: again,
    });
    const held = await db.notification.findUniqueOrThrow({ where: { id: openedRows[0]!.id } });
    assert.equal(held.expiresAt, null);
    assert.equal(held.resolvedAt, null);

    const moved = await assignResponsibleEmployee(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: waiting.id,
      assignedEmployeeId: employeeB.employee.id,
      client: db,
    });
    assert.equal(moved.assignedEmployeeId, employeeB.employee.id);
    const afterMove = await overdueRows(waiting.id);
    assert.equal(afterMove.length, 1);
    assert.equal(afterMove[0]?.id, openedRows[0]?.id);
    assert.deepEqual(afterMove[0]?.recipients.map((row) => row.userId), [employeeB.user.id]);
    const assignmentCount = await db.notification.count({
      where: { facilityId: facility.id, sourceType: "work_order_assignment", metadata: { path: ["repairId"], equals: waiting.id } },
    });
    assert.equal(assignmentCount, 2);

    await updateWorkOrderStatus(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: waiting.id,
      toStatus: "IN_PROGRESS",
      client: db,
      now: again,
    });
    const completed = await updateWorkOrderStatus(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: waiting.id,
      toStatus: "COMPLETED",
      client: db,
      now: again,
    });
    assert.equal(completed.status, "COMPLETED");
    const resolved = await db.notification.findUniqueOrThrow({ where: { id: openedRows[0]!.id } });
    assert.ok(resolved.resolvedAt);
    assert.equal(resolved.expiresAt, null);

    const clearable = await createWorkOrderDirect(session, {
      facilityId: facility.id,
      departmentId: department.id,
      unitId: unit.id,
      title: "Clear the deadline",
      description: "Deadline goes away",
      responsibleDepartmentId: department.id,
      dueAt: stillPast,
      client: db,
      now: crossed,
    });
    const clearedRows = await overdueRows(clearable.id);
    assert.equal(clearedRows.length, 1);
    assert.equal(clearedRows[0]?.recipients.length, 0);
    const cleared = await recordWorkOrderDeadline(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: clearable.id,
      dueAt: null,
      client: db,
      now: crossed,
    });
    assert.equal(cleared.status, "OPEN");
    const clearedNote = await db.notification.findUniqueOrThrow({ where: { id: clearedRows[0]!.id } });
    assert.ok(clearedNote.expiresAt);
    assert.equal(clearedNote.resolvedAt, null);
    assert.equal((clearedNote.metadata as { endedReason?: string }).endedReason, "deadline_removed");

    const cancelled = await createWorkOrderDirect(session, {
      facilityId: facility.id,
      departmentId: department.id,
      unitId: unit.id,
      title: "Cancel me",
      description: "Stop the work",
      responsibleDepartmentId: department.id,
      assignedEmployeeId: employeeA.employee.id,
      dueAt: stillPast,
      client: db,
      now: crossed,
    });
    await updateWorkOrderStatus(session, {
      facilityId: facility.id,
      departmentId: department.id,
      repairId: cancelled.id,
      toStatus: "CANCELLED",
      client: db,
      now: crossed,
    });
    const cancelledNote = await overdueRows(cancelled.id);
    assert.equal(cancelledNote.length, 1);
    assert.ok(cancelledNote[0]?.expiresAt);
    assert.equal(cancelledNote[0]?.resolvedAt, null);
    assert.equal((cancelledNote[0]?.metadata as { endedReason?: string }).endedReason, "work_order_cancelled");

    const replay = await processNotificationOutboxRow(db, { outboxId: opened[0]! });
    assert.equal(replay.outcome, "already_processed");
  } finally {
    process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = previousFlag;
    for (const facilityId of ids.facilityIds) {
      await db.notificationDelivery.deleteMany({ where: { notificationRecipient: { notification: { facilityId } } } });
      await db.notificationRecipient.deleteMany({ where: { notification: { facilityId } } });
      await db.notification.deleteMany({ where: { facilityId } });
      await db.notificationOutbox.deleteMany({ where: { facilityId } });
      await db.repairLaborEntry.deleteMany({ where: { repair: { unit: { facilityId } } } });
      await db.repair.deleteMany({ where: { unit: { facilityId } } });
      await db.unitSpace.deleteMany({ where: { facilityId } });
      await db.unit.deleteMany({ where: { facilityId } });
      await db.employee.deleteMany({ where: { facilityId } });
      await db.department.deleteMany({ where: { facilityId } });
      await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { facilityId } } });
      await db.userFacilityAccess.deleteMany({ where: { facilityId } });
    }
    if (ids.userIds.length) await db.user.deleteMany({ where: { id: { in: ids.userIds } } });
    if (ids.facilityIds.length) await db.facility.deleteMany({ where: { id: { in: ids.facilityIds } } });
    if (ids.orgId) await db.organization.deleteMany({ where: { id: ids.orgId } });
    await db.$disconnect();
  }
});

test("a transfer and a return keep one overdue delivery for the current technician", { skip }, async (t) => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = tag();
  const previousFlag = process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED;
  process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = "false";
  const ids: { orgId?: string; facilityIds: string[]; userIds: string[] } = { facilityIds: [], userIds: [] };
  const due = new Date("2026-07-20T16:00:00.000Z");
  const beforeDue = new Date("2026-07-20T15:00:00.000Z");
  const scan = new Date("2026-07-20T16:05:00.000Z");
  const closedAt = new Date("2026-07-20T17:07:00.000Z");
  try {
    await db.role.upsert({
      where: { key: RoleKey.SUPERVISOR },
      create: { key: RoleKey.SUPERVISOR, name: "SUPERVISOR" },
      update: { isActive: true },
    });
    const role = await db.role.findUniqueOrThrow({ where: { key: RoleKey.SUPERVISOR } });
    const org = await db.organization.create({ data: { name: `WO Handoff ${suffix}` } });
    ids.orgId = org.id;
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: `Handoff ${suffix}`, timezone: "America/New_York" },
    });
    ids.facilityIds.push(facility.id);
    const plant = await db.department.create({
      data: { facilityId: facility.id, key: `PLANT_${suffix}`, name: "Plant", isActive: true },
    });
    const facilities = await db.department.create({
      data: { facilityId: facility.id, key: `FAC_${suffix}`, name: "Facilities", isActive: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `Kitchen ${suffix}`, unitType: "KITCHEN" },
    });
    const space = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `Cooler ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    async function person(label: string) {
      const user = await db.user.create({
        data: {
          email: `handoff-${label}-${suffix}@example.test`,
          displayName: label,
          facilityId: facility.id,
          roleId: role.id,
          passwordHash: "hash",
          emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      ids.userIds.push(user.id);
      const access = await db.userFacilityAccess.create({
        data: { userId: user.id, facilityId: facility.id, isActive: true },
      });
      await db.userFacilityRolePeriod.create({
        data: { userFacilityAccessId: access.id, roleKey: RoleKey.SUPERVISOR, startsAt: new Date("2026-01-01T00:00:00.000Z") },
      });
      const employee = await db.employee.create({
        data: {
          facilityId: facility.id,
          userId: user.id,
          firstName: "Tech",
          lastName: label,
          email: user.email,
          roleType: RoleKey.STAFF,
          primaryDepartmentId: plant.id,
        },
      });
      return { user, employee };
    }
    const actor = await person("actor");
    const techA = await person("a");
    const techB = await person("b");
    const session = supervisor(facility.id, actor.user.id, plant.id);
    const repair = await createWorkOrderDirect(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      unitId: unit.id,
      spaceId: space.id,
      title: "Cooler check",
      description: "Transfer the overdue repair",
      responsibleDepartmentId: plant.id,
      assignedEmployeeId: techA.employee.id,
      dueAt: due,
      client: db,
      now: beforeDue,
    });
    const discovered = await evaluateWorkOrderOverdue({ db, now: scan, facilityIds: [facility.id] });
    assert.equal(discovered.outboxIds.length, 1);
    const raced = await Promise.all([
      processNotificationOutboxRow(db, { outboxId: discovered.outboxIds[0]! }),
      processNotificationOutboxRow(db, { outboxId: discovered.outboxIds[0]! }),
    ]);
    assert.equal(raced.filter((row) => row.outcome === "applied").length, 1);
    assert.equal(raced.filter((row) => row.outcome === "already_processed").length, 1);
    await assignResponsibleEmployee(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: repair.id,
      assignedEmployeeId: techB.employee.id,
      responsibleDepartmentId: facilities.id,
      client: db,
      now: new Date(scan.getTime() + 1 * 60_000),
    });
    await assignResponsibleEmployee(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: repair.id,
      assignedEmployeeId: techA.employee.id,
      responsibleDepartmentId: facilities.id,
      client: db,
      now: new Date(scan.getTime() + 2 * 60_000),
    });
    await assignResponsibleEmployee(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: repair.id,
      assignedEmployeeId: techB.employee.id,
      responsibleDepartmentId: facilities.id,
      client: db,
      now: new Date(scan.getTime() + 3 * 60_000),
    });
    const live = await db.notification.findFirstOrThrow({
      where: { facilityId: facility.id, sourceType: "work_order_overdue", resolvedAt: null, expiresAt: null },
      include: { recipients: { include: { deliveries: true } } },
    });
    assert.equal(live.departmentId, facilities.id);
    assert.deepEqual(live.recipients.map((row) => row.userId), [techB.user.id]);
    assert.equal(live.recipients[0]?.deliveries.filter((row) => row.channel === "IN_APP").length, 1);
    const assignmentHistory = await db.notification.findMany({
      where: { facilityId: facility.id, sourceType: "work_order_assignment" },
      include: { recipients: true },
    });
    const historyUsers = assignmentHistory.flatMap((row) => row.recipients.map((recipient) => recipient.userId)).sort();
    assert.ok(historyUsers.includes(techA.user.id));
    assert.ok(historyUsers.includes(techB.user.id));
    const current = assignmentHistory.filter((row) => !row.expiresAt && !row.resolvedAt);
    assert.equal(current.length, 1);
    assert.deepEqual(current[0]!.recipients.map((row) => row.userId), [techB.user.id]);
    await updateWorkOrderStatus(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: repair.id,
      toStatus: "IN_PROGRESS",
      client: db,
      now: closedAt,
    });
    await updateWorkOrderStatus(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: repair.id,
      toStatus: "COMPLETED",
      client: db,
      now: closedAt,
    });
    const closed = await db.notification.findUniqueOrThrow({ where: { id: live.id } });
    const ended = await db.notification.findUniqueOrThrow({ where: { id: current[0]!.id } });
    assert.equal(ended.expiresAt?.toISOString(), closedAt.toISOString());
    assert.equal(ended.resolvedAt, null);
    assert.ok(ended.occurredAt <= closedAt);
    assert.equal(await db.notification.count({
      where: { facilityId: facility.id, sourceType: "work_order_assignment", resolvedAt: null, expiresAt: null },
    }), 0);
    assert.ok(closed.occurredAt <= closedAt);
    assert.equal(closed.resolvedAt?.toISOString(), closedAt.toISOString());
    assert.equal(closed.expiresAt, null);
    assert.equal(await db.notification.count({ where: { facilityId: facility.id, sourceType: "work_order_overdue" } }), 1);

    // Pause after the processor has actually read A. Allow the independent owner
    // transaction to finish, or observe it waiting for the processor's row lock.
    for (const action of ["reassign", "clear", "transfer", "complete", "cancel", "postpone", "withdraw"] as const) {
      for (const overlap of [true, false]) {
        await t.test(`overdue worker ${overlap ? "overlapping" : "after"} ${action}`, async () => {
          const scope = { facilityId: facility.id, departmentId: plant.id, client: db };
          const order = await createWorkOrderDirect(session, {
            ...scope, unitId: unit.id, spaceId: space.id, title: "Cooler " + action, description: action,
            responsibleDepartmentId: plant.id, assignedEmployeeId: techA.employee.id, dueAt: due, now: beforeDue,
          });
          const target = { ...scope, repairId: order.id };
          if (action === "complete") {
            await updateWorkOrderStatus(session, { ...target, toStatus: "IN_PROGRESS", now: beforeDue });
          }
          const queued = await db.$transaction(tx => enqueueWorkOrderOverdue(tx, {
            repairId: order.id, dueAt: due, assigneeEmployeeId: techA.employee.id, occurredAt: scan, intake: "deadline",
          }));
          assert.ok(queued?.created);
          const now = new Date(scan.getTime() + 60_000);
          const change = () => {
            if (action === "complete" || action === "cancel") {
              return updateWorkOrderStatus(session, {
                ...target, toStatus: action === "complete" ? "COMPLETED" : "CANCELLED", now,
              });
            }
            if (action === "withdraw" || action === "postpone") {
              return recordWorkOrderDeadline(session, {
                ...target, dueAt: action === "withdraw" ? null : new Date(now.getTime() + 3_600_000), now,
              });
            }
            return assignResponsibleEmployee(session, {
              ...target, assignedEmployeeId: action === "clear" ? null : techB.employee.id,
              responsibleDepartmentId: action === "transfer" ? facilities.id : plant.id, now,
            });
          };
          if (overlap) {
            let signal!: () => void;
            const read = new Promise<void>(done => { signal = done; });
            let resume!: () => void;
            const released = new Promise<void>(done => { resume = done; });
            assert.ok(databaseUrl);
            const single = new URL(databaseUrl);
            single.searchParams.set("connection_limit", "1");
            const reader = new PrismaClient({ datasources: { db: { url: single.href } } });
            const observer = new PrismaClient({ datasources: { db: { url: single.href } } });
            const [worker] = await reader.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
            const paused = reader.$extends({
              query: { repair: { async findFirst({ args, query }) {
                const result = await query(args);
                if (args.where?.id === order.id) {
                  signal();
                  await released;
                }
                return result;
              } } },
            });
            const opening = processNotificationOutboxRow(paused as unknown as PrismaClient, { outboxId: queued.id });
            try {
              await Promise.race([read, opening.then(r => { throw new Error("Expected a repair read, got " + r.outcome); })]);
              let done = false;
              const edit = change().finally(() => { done = true; });
              try {
                const until = Date.now() + 4000;
                while (!done) {
                  const [wait] = await observer.$queryRaw<Array<{ blocked: boolean }>>`
                    SELECT EXISTS (
                      SELECT 1 FROM pg_stat_activity
                      WHERE datname = current_database() AND ${worker!.pid}::int = ANY(pg_blocking_pids(pid))
                    ) AS blocked`;
                  if (wait?.blocked) break;
                  assert.ok(Date.now() < until, "expected a completed owner change or a blocked owner transaction");
                }
              } finally {
                resume();
                await edit;
              }
              assert.notEqual((await opening).outcome, "failed");
            } finally {
              resume();
              await opening;
              await Promise.all([reader.$disconnect(), observer.$disconnect()]);
            }
          } else {
            await change();
            const opened = await processNotificationOutboxRow(db, { outboxId: queued.id });
            assert.notEqual(opened.outcome, "failed");
          }
          const replay = await processNotificationOutboxRow(db, { outboxId: queued.id });
          assert.equal(replay.outcome, "already_processed");
          async function checkThread() {
            const rows = await db.notification.findMany({
              where: { facilityId: facility.id, sourceType: "work_order_overdue", metadata: { path: ["repairId"], equals: order.id } },
              include: { recipients: { include: { deliveries: true } } },
            });
            assert.ok(rows.length <= 1, "one overdue thread per repair");
            const active = rows.filter(n => !n.expiresAt && !n.resolvedAt);
            const stillOverdue = action === "transfer" || action === "reassign" || action === "clear";
            assert.equal(active.length, stillOverdue ? 1 : 0, "active overdue count after " + action);
            if (stillOverdue) {
              assert.equal(active[0]!.departmentId, action === "transfer" ? facilities.id : plant.id);
              const people = active[0]!.recipients;
              assert.deepEqual(people.map(p => p.userId), action === "clear" ? [] : [techB.user.id]);
              assert.equal(people.flatMap(p => p.deliveries).filter(d => d.channel === "IN_APP").length, people.length);
            } else if (rows.length) {
              assert.deepEqual(rows[0]!.resolvedAt, action === "complete" ? now : null);
              assert.deepEqual(rows[0]!.expiresAt, action === "complete" ? null : now);
            }
          }
          await checkThread();
          const again = await evaluateWorkOrderOverdue({
            db, now: new Date(now.getTime() + 300_000), facilityIds: [facility.id],
          });
          assert.equal(await processScheduledEvaluationOutbox(db, again.outboxIds), 0);
          await checkThread();
        });
      }
    }
  } finally {
    process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = previousFlag;
    for (const facilityId of ids.facilityIds) {
      await db.notificationDelivery.deleteMany({ where: { notificationRecipient: { notification: { facilityId } } } });
      await db.notificationRecipient.deleteMany({ where: { notification: { facilityId } } });
      await db.notification.deleteMany({ where: { facilityId } });
      await db.notificationOutbox.deleteMany({ where: { facilityId } });
      await db.repairLaborEntry.deleteMany({ where: { repair: { unit: { facilityId } } } });
      await db.repair.deleteMany({ where: { unit: { facilityId } } });
      await db.unitSpace.deleteMany({ where: { facilityId } });
      await db.unit.deleteMany({ where: { facilityId } });
      await db.employee.deleteMany({ where: { facilityId } });
      await db.department.deleteMany({ where: { facilityId } });
      await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { facilityId } } });
      await db.userFacilityAccess.deleteMany({ where: { facilityId } });
    }
    if (ids.userIds.length) await db.user.deleteMany({ where: { id: { in: ids.userIds } } });
    if (ids.facilityIds.length) await db.facility.deleteMany({ where: { id: { in: ids.facilityIds } } });
    if (ids.orgId) await db.organization.deleteMany({ where: { id: ids.orgId } });
    await db.$disconnect();
  }
});

test("repeated deadline changes and a concurrent close follow the current owner", { skip }, async () => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = tag();
  const previousFlag = process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED;
  process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = "false";
  const ids: { orgId?: string; facilityIds: string[]; userIds: string[] } = { facilityIds: [], userIds: [] };
  const due = new Date("2026-07-20T16:00:00.000Z");
  const laterDue = new Date("2026-07-20T18:00:00.000Z");
  const beforeDue = new Date("2026-07-20T15:00:00.000Z");
  const scan = new Date("2026-07-20T16:05:00.000Z");
  const moveAway = new Date("2026-07-20T16:10:00.000Z");
  const restore = new Date("2026-07-20T16:20:00.000Z");
  const close = new Date("2026-07-20T17:07:00.000Z");
  try {
    await db.role.upsert({
      where: { key: RoleKey.SUPERVISOR },
      create: { key: RoleKey.SUPERVISOR, name: "SUPERVISOR" },
      update: { isActive: true },
    });
    const role = await db.role.findUniqueOrThrow({ where: { key: RoleKey.SUPERVISOR } });
    const org = await db.organization.create({ data: { name: `WO Repeat ${suffix}` } });
    ids.orgId = org.id;
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: `Repeat ${suffix}`, timezone: "America/New_York" },
    });
    ids.facilityIds.push(facility.id);
    const plant = await db.department.create({
      data: { facilityId: facility.id, key: `PLANT_${suffix}`, name: "Plant", isActive: true },
    });
    const facilities = await db.department.create({
      data: { facilityId: facility.id, key: `FAC_${suffix}`, name: "Facilities", isActive: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `Kitchen ${suffix}`, unitType: "KITCHEN" },
    });
    const space = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `Cooler ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    const user = await db.user.create({
      data: {
        email: `repeat-${suffix}@example.test`,
        displayName: "Tech",
        facilityId: facility.id,
        roleId: role.id,
        passwordHash: "hash",
        emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    ids.userIds.push(user.id);
    const access = await db.userFacilityAccess.create({
      data: { userId: user.id, facilityId: facility.id, isActive: true },
    });
    await db.userFacilityRolePeriod.create({
      data: { userFacilityAccessId: access.id, roleKey: RoleKey.SUPERVISOR, startsAt: new Date("2026-01-01T00:00:00.000Z") },
    });
    const employee = await db.employee.create({
      data: {
        facilityId: facility.id,
        userId: user.id,
        firstName: "Tech",
        lastName: "Repeat",
        email: user.email,
        roleType: RoleKey.STAFF,
        primaryDepartmentId: plant.id,
      },
    });
    const session = supervisor(facility.id, user.id, plant.id);
    async function openAssigned(title: string) {
      const repair = await createWorkOrderDirect(session, {
        facilityId: facility.id,
        departmentId: plant.id,
        unitId: unit.id,
        spaceId: space.id,
        title,
        description: title,
        responsibleDepartmentId: plant.id,
        assignedEmployeeId: employee.id,
        dueAt: due,
        client: db,
        now: beforeDue,
      });
      const discovered = await evaluateWorkOrderOverdue({ db, now: scan, facilityIds: [facility.id] });
      for (const outboxId of discovered.outboxIds) {
        const row = await db.notificationOutbox.findUnique({ where: { id: outboxId }, select: { payload: true } });
        const payload = row?.payload as { repairId?: string } | null;
        if (payload?.repairId === repair.id) await processNotificationOutboxRow(db, { outboxId });
      }
      return repair;
    }
    async function overdueFor(repairId: string) {
      return db.notification.findFirstOrThrow({
        where: { facilityId: facility.id, sourceType: "work_order_overdue", metadata: { path: ["repairId"], equals: repairId } },
      });
    }

    const ordered = await openAssigned("Ordered deadline");
    await recordWorkOrderDeadline(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: ordered.id,
      dueAt: laterDue,
      client: db,
      now: moveAway,
    });
    const moved = await overdueFor(ordered.id);
    assert.equal(moved.expiresAt?.toISOString(), moveAway.toISOString());
    assert.equal(moved.resolvedAt, null);
    await recordWorkOrderDeadline(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: ordered.id,
      dueAt: due,
      client: db,
      now: restore,
    });
    const restored = await overdueFor(ordered.id);
    assert.equal(restored.expiresAt, null);
    assert.equal(restored.resolvedAt, null);
    assert.equal(restored.occurredAt.toISOString(), restore.toISOString());

    const delayed = await openAssigned("Delayed deadline");
    const endedId = await db.$transaction(async (tx) => {
      await tx.repair.update({ where: { id: delayed.id }, data: { dueAt: laterDue } });
      const ended = await enqueueWorkOrderOverdueEnded(tx, {
        repairId: delayed.id,
        historyEventId: `move-${suffix}`,
        occurredAt: moveAway,
        endedReason: "deadline_moved",
      });
      await tx.repair.update({ where: { id: delayed.id }, data: { dueAt: due } });
      const again = await enqueueWorkOrderOverdue(tx, {
        repairId: delayed.id,
        dueAt: due,
        assigneeEmployeeId: employee.id,
        occurredAt: restore,
        intake: "deadline",
        historyEventId: null,
      });
      assert.equal(again?.created, false);
      return ended;
    });
    const staleEnd = await processNotificationOutboxRow(db, { outboxId: endedId });
    assert.equal(staleEnd.outcome, "expire_noop");
    const stillDue = await overdueFor(delayed.id);
    assert.equal(stillDue.expiresAt, null);
    assert.equal(stillDue.resolvedAt, null);

    const raced = await openAssigned("Concurrent close");
    const raceIds = await db.$transaction(async (tx) => {
      const opening = await enqueueWorkOrderOverdue(tx, {
        repairId: raced.id,
        dueAt: due,
        assigneeEmployeeId: employee.id,
        occurredAt: moveAway,
        intake: "deadline",
        historyEventId: `open-${suffix}`,
      });
      await tx.repair.update({ where: { id: raced.id }, data: { status: "COMPLETED", completedAt: close } });
      const history = await tx.repairUpdate.create({
        data: { repairId: raced.id, updateText: "Completed", updatedAt: close },
      });
      const resolved = await enqueueWorkOrderOverdueResolved(tx, {
        repairId: raced.id,
        historyEventId: history.id,
        occurredAt: close,
      });
      return { opening: opening?.id ?? null, resolved };
    });
    assert.ok(raceIds.opening);
    const racedResults = await Promise.all([
      processNotificationOutboxRow(db, { outboxId: raceIds.opening }),
      processNotificationOutboxRow(db, { outboxId: raceIds.resolved }),
    ]);
    assert.equal(racedResults.filter((row) => row.outcome === "resolved" || row.outcome === "resolve_noop").length, 2);
    const closedRace = await overdueFor(raced.id);
    assert.equal(closedRace.resolvedAt?.toISOString(), close.toISOString());
    assert.equal(closedRace.expiresAt, null);

    const transferred = await openAssigned("Department transfer");
    await assignResponsibleEmployee(session, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: transferred.id,
      assignedEmployeeId: employee.id,
      responsibleDepartmentId: facilities.id,
      client: db,
      now: moveAway,
    });
    const movedDepartment = await overdueFor(transferred.id);
    assert.equal(movedDepartment.departmentId, facilities.id);
    assert.equal(movedDepartment.expiresAt, null);
  } finally {
    process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = previousFlag;
    for (const facilityId of ids.facilityIds) {
      await db.notificationDelivery.deleteMany({ where: { notificationRecipient: { notification: { facilityId } } } });
      await db.notificationRecipient.deleteMany({ where: { notification: { facilityId } } });
      await db.notification.deleteMany({ where: { facilityId } });
      await db.notificationOutbox.deleteMany({ where: { facilityId } });
      await db.repairLaborEntry.deleteMany({ where: { repair: { unit: { facilityId } } } });
      await db.repair.deleteMany({ where: { unit: { facilityId } } });
      await db.unitSpace.deleteMany({ where: { facilityId } });
      await db.unit.deleteMany({ where: { facilityId } });
      await db.employee.deleteMany({ where: { facilityId } });
      await db.department.deleteMany({ where: { facilityId } });
      await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { facilityId } } });
      await db.userFacilityAccess.deleteMany({ where: { facilityId } });
    }
    if (ids.userIds.length) await db.user.deleteMany({ where: { id: { in: ids.userIds } } });
    if (ids.facilityIds.length) await db.facility.deleteMany({ where: { id: { in: ids.facilityIds } } });
    if (ids.orgId) await db.organization.deleteMany({ where: { id: ids.orgId } });
    await db.$disconnect();
  }
});

test("the same instant is overdue in New York and not in Chicago", { skip }, async () => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = tag();
  const previousFlag = process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED;
  process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = "false";
  const ids: { orgId?: string; facilityIds: string[]; userIds: string[] } = { facilityIds: [], userIds: [] };
  const now = new Date("2026-07-16T04:30:00.000Z");
  try {
    await db.role.upsert({
      where: { key: RoleKey.SUPERVISOR },
      create: { key: RoleKey.SUPERVISOR, name: "SUPERVISOR" },
      update: { isActive: true },
    });
    const role = await db.role.findUniqueOrThrow({ where: { key: RoleKey.SUPERVISOR } });
    const org = await db.organization.create({ data: { name: `WO Zone ${suffix}` } });
    ids.orgId = org.id;
    const actorUser = await db.user.create({
      data: {
        email: `zone-${suffix}@example.test`,
        displayName: "Zone",
        roleId: role.id,
        passwordHash: "hash",
        emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    ids.userIds.push(actorUser.id);

    async function place(timeZone: string, label: string) {
      const facility = await db.facility.create({
        data: { organizationId: org.id, displayName: `${label} ${suffix}`, timezone: timeZone },
      });
      ids.facilityIds.push(facility.id);
      const department = await db.department.create({
        data: { facilityId: facility.id, key: `${label}_${suffix}`, name: label, isActive: true },
      });
      const unit = await db.unit.create({
        data: { facilityId: facility.id, name: label, unitType: "KITCHEN" },
      });
      await db.user.update({ where: { id: actorUser.id }, data: { facilityId: facility.id } });
      const access = await db.userFacilityAccess.create({
        data: { userId: actorUser.id, facilityId: facility.id, isActive: true },
      });
      await db.userFacilityRolePeriod.create({
        data: { userFacilityAccessId: access.id, roleKey: RoleKey.SUPERVISOR, startsAt: new Date("2026-01-01T00:00:00.000Z") },
      });
      const session = supervisor(facility.id, actorUser.id, department.id);
      const repair = await createWorkOrderDirect(session, {
        facilityId: facility.id,
        departmentId: department.id,
        unitId: unit.id,
        title: "Zone deadline",
        description: "Civil day",
        responsibleDepartmentId: department.id,
        dueAt: workOrderDeadlineFromCivilDate("2026-07-15", timeZone),
        targetDate: new Date("2026-07-15T00:00:00.000Z"),
        client: db,
        now,
      });
      return { facility, repair };
    }

    const east = await place("America/New_York", "NY");
    const central = await place("America/Chicago", "CHI");
    const eastNotes = await db.notification.count({
      where: { facilityId: east.facility.id, sourceType: "work_order_overdue" },
    });
    const centralNotes = await db.notification.count({
      where: { facilityId: central.facility.id, sourceType: "work_order_overdue" },
    });
    assert.equal(eastNotes, 1);
    assert.equal(centralNotes, 0);
    const clock = await evaluateWorkOrderOverdue({
      db,
      now,
      facilityIds: [east.facility.id, central.facility.id],
    });
    assert.equal(clock.transitions, 0);
  } finally {
    process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = previousFlag;
    for (const facilityId of ids.facilityIds) {
      await db.notificationDelivery.deleteMany({ where: { notificationRecipient: { notification: { facilityId } } } });
      await db.notificationRecipient.deleteMany({ where: { notification: { facilityId } } });
      await db.notification.deleteMany({ where: { facilityId } });
      await db.notificationOutbox.deleteMany({ where: { facilityId } });
      await db.repair.deleteMany({ where: { unit: { facilityId } } });
      await db.unit.deleteMany({ where: { facilityId } });
      await db.department.deleteMany({ where: { facilityId } });
      await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { facilityId } } });
      await db.userFacilityAccess.deleteMany({ where: { facilityId } });
    }
    if (ids.userIds.length) await db.user.deleteMany({ where: { id: { in: ids.userIds } } });
    if (ids.facilityIds.length) await db.facility.deleteMany({ where: { id: { in: ids.facilityIds } } });
    if (ids.orgId) await db.organization.deleteMany({ where: { id: ids.orgId } });
    await db.$disconnect();
  }
});
