import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

import { loadPreviewAccess } from "@/lib/calendar-preview/authority";
import { loadCalendarPreview } from "@/lib/calendar-preview/service";
import { parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";
import { changeObservance } from "@/lib/facility-date-context/service";
import { applyAssignmentTemplate } from "@/lib/scheduling/operational-assignments/apply-assignment-template";
import { loadAssignmentTemplatePreview } from "@/lib/scheduling/operational-assignments/load-assignment-template-preview";
import { runSerializableTransaction } from "@/lib/setup-imports/transaction";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import { retailProposal } from "../../../tests/fixtures/calendar-activation";
import { createCalendarPreviewFixture } from "../../../tests/fixtures/calendar-preview";
import {
  loadCalendarEstablishment,
  lockCalendarBoard,
  recordCalendarBoardRevision,
  requireReviewedCalendarBoard,
} from "./establishment";
import { decideCalendarChange } from "./service";
import { assertCalendarBoardCurrent, latestCalendarDecision, loadGoverningActivations } from "./governing";

const url = process.env.VERIFY_DATABASE_URL;
if (url) {
  assertDisposableDatabaseUrl(url);
  if (url !== process.env.DATABASE_URL)
    throw new Error("Calendar placement tests require matching disposable database URLs.");
}
const skip = url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.";

async function fixture(db: PrismaClient) {
  const f = await createCalendarPreviewFixture(db);
  const { facilityId, departmentId, date: serviceDate, session } = f;
  const where = { facilityId, departmentId, serviceDate };
  const board = { facilityId, departmentId, serviceDateKey: f.dateKey };
  const employee = await db.employee.findFirstOrThrow({ where: { facilityId, userId: session.uid } });
  const placement = {
    ...where,
    employeeId: employee.id,
    roleKey: "COOK",
    roleLabel: "Cook",
    unitId: f.resident.id,
  };
  const input = {
    ...board,
    session,
    actorUserId: session.uid,
    decisionId: "test-decision",
    reason: "Reduced retail lunch",
    now: new Date(),
  };
  const revise = (change: Partial<typeof input> = {}) =>
    db.$transaction(async (tx) => {
      await lockCalendarBoard(tx, board, { publish: true });
      await recordCalendarBoardRevision(tx, { ...input, ...change, now: new Date() });
    });
  return { f, board, where, placement, revise, read: () => loadCalendarEstablishment(db, board) };
}

test(
  "Calendar pins the first saved draft placement and appends a reviewed plan revision without moving anyone",
  { skip },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    try {
      const { f, board, where, placement, revise, read } = await fixture(db);
      assert.equal((await read()).state, "unprepared");
      const plan = await db.operationalAssignmentPlan.create({ data: where });
      assert.equal((await read()).state, "unprepared");
      const assignment = await db.operationalAssignment.create({ data: { ...placement, planId: plan.id } });
      const prepared = await read();
      assert.equal(prepared.state, "prepared");
      assert.equal(prepared.assignmentCount, 1);
      assert.deepEqual(prepared.establishedAt, assignment.createdAt);
      await revise();
      const revised = await read();
      assert.equal(revised.state, "prepared");
      assert.notEqual(revised.fingerprint, prepared.fingerprint);

      const confirmed = await db.operationalAssignmentPlan.update({
        where: { id: plan.id },
        data: {
          status: "CONFIRMED",
          confirmedAt: new Date(),
          confirmedByUserId: f.session.uid,
          coverageAcknowledgedByUserId: f.session.uid,
          coverageAcknowledgedAt: new Date(),
        },
      });
      assert.equal((await read()).state, "confirmed");
      await assert.rejects(revise({ session: { ...f.session, role: "STAFF" } }), /staffing owner/);
      assert.deepEqual(await db.operationalAssignmentPlan.findUnique({ where: { id: plan.id } }), confirmed);
      await revise({ decisionId: "second-decision" });
      const after = await db.operationalAssignmentPlan.findUniqueOrThrow({ where: { id: plan.id } });
      assert.equal((await read()).state, "reopened");
      assert.equal(after.status, "REOPENED");
      assert.deepEqual(after.confirmedAt, confirmed.confirmedAt);
      assert.equal(after.coverageAcknowledgedByUserId, null);
      assert.equal(after.coverageAcknowledgedAt, null);
      assert.equal(after.reopenedByUserId, f.session.uid);
      const events = await db.operationalAssignmentEvent.findMany({
        where: { ...where, planId: plan.id, eventType: "CALENDAR_REVISED" },
      });
      assert.equal(events.length, 2);
      const revision = events.find((row) => row.fromStatus === "CONFIRMED")!;
      assert.equal(revision.actorUserId, f.session.uid);
      assert.equal(
        JSON.parse(revision.priorValuesJson!).plan.coverageAcknowledgedAt,
        confirmed.coverageAcknowledgedAt!.toISOString(),
      );
      assert.equal(JSON.parse(revision.newValuesJson!).decisionId, "second-decision");
      assert.deepEqual(await db.operationalAssignment.findMany({ where }), [assignment]);
      await revise({ decisionId: "third-decision" });
      assert.equal((await read()).state, "reopened");
      const scope = await loadPreviewAccess(db, f.session, f.departmentId, f.dateKey);
      const foreign = await loadCalendarEstablishment(db, board, {
        ...scope,
        operatorPeriods: [
          { id: "other", organizationId: "other", effectiveFrom: new Date("2000-01-01"), effectiveTo: null },
        ],
      });
      assert.deepEqual(foreign, {
        state: "locked",
        planId: null,
        assignmentCount: 0,
        establishedAt: null,
        fingerprint: "unavailable",
      });
      await db.operationalAssignmentPlan.update({
        where: { id: plan.id },
        data: { status: "CLOSED", closedAt: new Date() },
      });
      assert.equal((await read()).state, "locked");
      await assert.rejects(revise(), /established work/);
      await db.operationalAssignmentPlan.update({ where: { id: plan.id }, data: { status: "REOPENED" } });
      assert.equal((await read()).state, "locked");
    } finally {
      await db.$disconnect();
    }
  },
);

test(
  "Calendar retains cancelled draft history and never revises active, completed or previously executed work",
  { skip },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    try {
      const { where, placement, revise, read } = await fixture(db);
      const plan = await db.operationalAssignmentPlan.create({ data: where });
      const assignment = await db.operationalAssignment.create({
        data: { ...placement, planId: plan.id, status: "CANCELLED" },
      });
      assert.equal((await read()).state, "prepared");
      for (const status of ["ACTIVE", "COMPLETED"] as const) {
        await db.operationalAssignment.update({ where: { id: assignment.id }, data: { status } });
        assert.equal((await read()).state, "locked");
        await assert.rejects(revise(), /established work/);
      }
      await db.operationalAssignment.update({ where: { id: assignment.id }, data: { status: "CANCELLED" } });
      await db.operationalAssignmentEvent.create({
        data: {
          ...where,
          assignmentId: assignment.id,
          planId: plan.id,
          eventType: "CANCELLED",
          fromStatus: "ACTIVE",
          summary: "Ended early",
        },
      });
      assert.equal((await read()).state, "locked");
      await assert.rejects(revise(), /established work/);
      assert.equal(await db.operationalAssignmentEvent.count({ where }), 1);
    } finally {
      await db.$disconnect();
    }
  },
);

test(
  "Calendar approval observes a concurrent first placement and serializable Coverage retries a pre-approval snapshot",
  { skip },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    const other = new PrismaClient({ datasources: { db: { url } } });
    try {
      const { where, board, placement, read } = await fixture(db);
      await assert.rejects(
        db.$transaction((tx) => lockCalendarBoard(tx, { ...board, serviceDateKey: "2027-02-30" })),
        /valid facility service date/,
      );
      const forecast = await read();
      let signalReviewStarted!: () => void;
      const reviewStarted = new Promise<void>((resolve) => {
        signalReviewStarted = resolve;
      });
      const saving = db.$transaction(async (tx) => {
        await lockCalendarBoard(tx, board);
        const plan = await tx.operationalAssignmentPlan.create({ data: where });
        const reviewing = other.$transaction(async (concurrent) => {
          signalReviewStarted();
          await lockCalendarBoard(concurrent, board, { publish: true });
          return loadCalendarEstablishment(concurrent, board);
        });
        await reviewStarted;
        await tx.operationalAssignment.create({ data: { ...placement, planId: plan.id } });
        return { reviewing };
      });
      const reviewed = await (await saving).reviewing;
      assert.equal(reviewed.state, "prepared");
      assert.notEqual(reviewed.fingerprint, forecast.fingerprint);
      const before = await db.department.findUniqueOrThrow({ where: { id: board.departmentId } });
      let attempts = 0;
      await runSerializableTransaction(
        db,
        async (tx) => {
          attempts++;
          // Establish an old snapshot. A successful publish between snapshot and board
          // lock must never let a stale Coverage selection through.
          await tx.department.findUniqueOrThrow({ where: { id: board.departmentId } });
          if (attempts === 1) {
            await other.$transaction(async (concurrent) => {
              await lockCalendarBoard(concurrent, board, { publish: true });
            });
          }
          await lockCalendarBoard(tx, board);
        },
        { timeout: 10000, maxWait: 10000, retryEvent: "assignment.coverage.transaction_retry" },
      );
      assert.equal(attempts, 2);
      assert.deepEqual(await db.department.findUniqueOrThrow({ where: { id: board.departmentId } }), before);
    } finally {
      await Promise.all([db.$disconnect(), other.$disconnect()]);
    }
  },
);

test(
  "A saved Coverage placement invalidates an earlier Calendar review. A correction holds the confirmed decision until a manager revises it.",
  { skip },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    const previous = process.env.CANONICAL_LOGS_ENABLED;
    process.env.CANONICAL_LOGS_ENABLED = "true";
    try {
      const { f, where, board, placement, read } = await fixture(db);
      const { facilityId, departmentId, session, dateKey: serviceDate } = f;
      const role = await db.role.upsert({
        where: { key: "FACILITY_ADMINISTRATOR" },
        update: {},
        create: { key: "FACILITY_ADMINISTRATOR", name: "Facility administrator" },
      });
      const admin = await db.user.create({
        data: {
          facilityId,
          roleId: role.id,
          displayName: "Calendar publisher",
          email: `cal-05-${randomUUID()}@example.test`,
          emailVerifiedAt: new Date(),
          passwordHash: "unused",
        },
      });
      const access = await db.userFacilityAccess.create({ data: { facilityId, userId: admin.id } });
      await db.userFacilityRolePeriod.create({
        data: { userFacilityAccessId: access.id, roleKey: role.key, startsAt: new Date("2020-01-01") },
      });
      const change = {
        facilityId,
        actorUserId: admin.id,
        occurrenceId: f.occurrenceId,
        serviceDate,
        label: "Revised facility observance",
        reason: "Updated facility announcement",
      };
      const stale = await retailProposal(f, db);
      const employeeId = placement.employeeId;
      await db.employeeOperationalRoleQualification.create({
        data: { facilityId, departmentId, employeeId, roleKey: "COOK" },
      });
      const template = await db.operationalAssignmentTemplate.findFirstOrThrow({
        where: { facilityId, departmentId },
      });
      const params = { facilityId, departmentId, serviceDate, templateId: template.id };
      const original = await loadAssignmentTemplatePreview(params, [], []);
      const slot = original.positions.find((p) => p.cycleStableKey === f.ordinary.stableKey)!;
      assert.ok(slot);
      const apply = () =>
        applyAssignmentTemplate({
          ...params,
          departmentKey: "DIETARY",
          createdByUserId: session.uid,
          expectedSelection: original.selectionRevision,
          positions: [{ ...slot, suggestedEmployeeId: employeeId }],
        });
      const result = await apply();
      assert.equal(result.created, 1, result.warnings.join(" "));
      const assignment = await db.operationalAssignment.findFirstOrThrow({
        where,
        include: { locations: true },
      });
      assert.equal(assignment.source, "COVERAGE");
      assert.equal(assignment.locations[0].unitSpaceId, f.retail.id);
      assert.ok(assignment.planId);
      const placements = () => db.operationalAssignment.findMany({ where, include: { locations: true } });
      assert.equal((await read()).state, "prepared");
      await assert.rejects(decideCalendarChange(session, { ...stale, reviewed: true }, db), /changed/);
      const draft = await retailProposal(f, db);
      await assert.rejects(decideCalendarChange(session, draft, db), /changed/);
      const accepted = await decideCalendarChange(session, { ...draft, reviewed: true }, db);
      assert.equal(accepted.action, "REVISE");
      assert.equal((await read()).state, "prepared");
      await assert.rejects(
        db.$transaction((tx) => requireReviewedCalendarBoard(tx, board, "")),
        /changed/,
      );
      await db.$transaction((tx) => requireReviewedCalendarBoard(tx, board, accepted.id));
      const retry = await apply();
      assert.equal(retry.created, 0);
      assert.match(retry.warnings.join(" "), /changed/);
      assert.deepEqual(await placements(), [assignment]);

      const confirmed = await db.operationalAssignmentPlan.update({
        where: { id: assignment.planId },
        data: {
          status: "CONFIRMED",
          confirmedAt: new Date(),
          confirmedByUserId: session.uid,
          coverageAcknowledgedAt: new Date(),
          coverageAcknowledgedByUserId: session.uid,
        },
      });
      await changeObservance(db, { ...change, action: "CORRECT", expectedRevision: 1 });
      const held = await latestCalendarDecision(db, board);
      assert.equal(held?.action, "REVIEW_REQUIRED");
      assert.equal(held.occurrenceRevision, 1);
      assert.equal(held.sourceChange, 2);
      assert.deepEqual(
        await db.operationalAssignmentPlan.findUnique({ where: { id: assignment.planId } }),
        confirmed,
      );
      assert.equal((await loadGoverningActivations(db, board))[0].alternativePeriodId, f.alternate.id);
      await assert.rejects(
        db.$transaction((tx) => requireReviewedCalendarBoard(tx, board, held.id)),
        /observance changed/,
      );
      // The review surface is prospective. Once the local service date starts, the
      // original approval continues to govern and staff can fulfill the existing plan.
      const midnight = parseFacilityLocalScheduledStartOnDate("00:00", serviceDate, "America/New_York")!;
      const before = new Date(midnight.getTime() - 1);
      assert.equal((await loadGoverningActivations(db, board, before))[0].reviewRequired, true);
      await assert.rejects(assertCalendarBoardCurrent(db, board, before), /observance changed/);
      const governing = (await loadGoverningActivations(db, board, midnight))[0];
      assert.equal(governing.reviewRequired, false);
      assert.equal(governing.alternativePeriodId, f.alternate.id);
      assert.equal(await assertCalendarBoardCurrent(db, board, midnight), held.id);
      assert.deepEqual(await latestCalendarDecision(db, board), held);
      assert.deepEqual(await placements(), [assignment]);
      const corrected = await retailProposal(f, db);
      await assert.rejects(decideCalendarChange(session, corrected, db), /changed/);
      const revised = await decideCalendarChange(session, { ...corrected, reviewed: true }, db);
      assert.equal(revised.action, "REVISE");
      assert.equal((await read()).state, "reopened");
      const latest = await latestCalendarDecision(db, board);
      assert.equal(latest?.occurrenceRevision, 2);
      const events = await db.operationalAssignmentEvent.findMany({
        where: { ...where, eventType: "CALENDAR_REVISED" },
      });
      assert.equal(events.length, 2);
      assert.equal(events.find((row) => row.fromStatus === "CONFIRMED")?.toStatus, "REOPENED");
      assert.deepEqual(await placements(), [assignment]);

      await db.operationalAssignmentPlan.update({
        where: { id: assignment.planId },
        data: { status: "CLOSED", closedAt: new Date() },
      });
      await changeObservance(db, { ...change, action: "CANCEL", expectedRevision: 2 });
      assert.deepEqual(await latestCalendarDecision(db, board), latest);
      const closed = await loadCalendarPreview(session, departmentId, { date: serviceDate }, db);
      assert.equal(closed.status, "ready");
      assert.equal(closed.approval?.state, "locked");
      assert.deepEqual(closed.approval?.actions, []);
      assert.deepEqual(await placements(), [assignment]);
    } finally {
      if (previous === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
      else process.env.CANONICAL_LOGS_ENABLED = previous;
      await db.$disconnect();
    }
  },
);
