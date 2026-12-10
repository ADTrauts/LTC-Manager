import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { loadCalendarPreview } from "@/lib/calendar-preview/service";
import { changeObservance } from "@/lib/facility-date-context/service";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import { createCalendarPreviewFixture } from "../../../tests/fixtures/calendar-preview";
import { activateRetail, retailProposal } from "../../../tests/fixtures/calendar-activation";
import { assertCalendarBoardCurrent, loadGoverningActivations } from "./governing";
import { decideCalendarChange } from "./service";

const url = process.env.VERIFY_DATABASE_URL;
if (url) assertDisposableDatabaseUrl(url);
const skip = url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.";
async function setup(db: PrismaClient) {
  const f = await createCalendarPreviewFixture(db);
  const { facilityId, departmentId, dateKey, occurrenceId } = f;
  const role = await db.role.upsert({
    where: { key: "FACILITY_ADMINISTRATOR" },
    update: {},
    create: { key: "FACILITY_ADMINISTRATOR", name: "Administrator" },
  });
  const admin = await db.user.create({
    data: {
      facilityId,
      roleId: role.id,
      displayName: "Calendar publisher",
      email: randomUUID() + "@example.test",
      emailVerifiedAt: new Date(),
      passwordHash: "test-only",
    },
  });
  const access = await db.userFacilityAccess.create({ data: { facilityId, userId: admin.id } });
  await db.userFacilityRolePeriod.create({
    data: {
      userFacilityAccessId: access.id,
      roleKey: "FACILITY_ADMINISTRATOR",
      startsAt: new Date("2020-01-01T00:00:00Z"),
    },
  });
  const board = { facilityId, departmentId, serviceDateKey: dateKey };
  const history = () =>
    db.departmentCalendarDecision.findMany({
      where: { facilityId, departmentId },
      orderBy: { number: "asc" },
    });
  const source = (action: "CANCEL" | "CORRECT", serviceDate = dateKey, expectedRevision = 1) =>
    changeObservance(db, {
      actorUserId: admin.id,
      facilityId,
      occurrenceId,
      expectedRevision,
      action,
      label: "Corrected observance",
      serviceDate,
      reason: "Facility calendar changed",
    });
  return { f, admin, board, history, source };
}

function scenario(
  name: string,
  run: (db: PrismaClient, x: Awaited<ReturnType<typeof setup>>) => Promise<void>,
) {
  test(name, { skip }, async () => {
    const db = new PrismaClient({ datasourceUrl: url });
    const prior = process.env.CANONICAL_LOGS_ENABLED;
    process.env.CANONICAL_LOGS_ENABLED = "true";
    try {
      await run(db, await setup(db));
    } finally {
      if (prior === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
      else process.env.CANONICAL_LOGS_ENABLED = prior;
      await db.$disconnect();
    }
  });
}

scenario(
  "two approvals serialize to one immutable decision, and a corrected forecast requires fresh source approval",
  async (db, { f, history, source, board }) => {
    const proposal = await retailProposal(f, db);
    const results = await Promise.allSettled([
      decideCalendarChange(f.session, proposal, db),
      decideCalendarChange(f.session, proposal, db),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const [saved] = await history();
    assert.equal(saved.actorUserId, f.session.uid);
    assert.equal(saved.reason, proposal.reason);
    assert.equal(saved.boardState, "unprepared");
    assert.equal((await loadGoverningActivations(db, board))[0].id, saved.id);
    await assert.rejects(
      db.departmentCalendarDecision.update({ where: { id: saved.id }, data: { reason: "overwrite" } }),
      /immutable/,
    );
    await source("CORRECT");
    assert.deepEqual(await loadGoverningActivations(db, board), []);
    await assert.rejects(decideCalendarChange(f.session, proposal, db));
    await activateRetail(f, db);
    const moved = new Date(f.date);
    moved.setUTCDate(moved.getUTCDate() + 4);
    const newKey = moved.toISOString().slice(0, 10);
    await source("CORRECT", newKey, 2);
    assert.deepEqual(await loadGoverningActivations(db, board), []);
    assert.deepEqual(await loadGoverningActivations(db, { ...board, serviceDateKey: newKey }), []);
    const rows = await history();
    assert.deepEqual(
      rows.map((r) => [r.action, r.occurrenceRevision, r.sourceChange]),
      [
        ["ACTIVATE", 1, null],
        ["WITHDRAW", 1, 2],
        ["ACTIVATE", 2, null],
        ["WITHDRAW", 2, 3],
      ],
    );
    assert.deepEqual(rows[0], saved);
  },
);

scenario(
  "source cancellation racing activation cannot leave a governing forecast or resurrect a stale proposal",
  async (db, { f, history, source, board }) => {
    const proposal = await retailProposal(f, db);
    const outcomes = await Promise.allSettled([
      source("CANCEL"),
      decideCalendarChange(f.session, proposal, db),
    ]);
    assert.equal(outcomes[0].status, "fulfilled");
    assert.deepEqual(await loadGoverningActivations(db, board), []);
    await assert.rejects(decideCalendarChange(f.session, proposal, db));
    assert.deepEqual(
      (await history()).map((r) => r.action),
      outcomes[1].status === "fulfilled" ? ["ACTIVATE", "WITHDRAW"] : [],
    );
  },
);

scenario(
  "a prepared date keeps the original basis after cancellation until a reviewed decision explicitly retains it",
  async (db, { f, history, source, board }) => {
    const original = await activateRetail(f, db);
    const plan = await db.operationalAssignmentPlan.create({
      data: {
        facilityId: f.facilityId,
        departmentId: f.departmentId,
        serviceDate: f.date,
        status: "CONFIRMED",
        confirmedByUserId: f.session.uid,
        confirmedAt: new Date(),
      },
    });
    await source("CANCEL");
    const [pinned] = await loadGoverningActivations(db, board);
    assert.equal(pinned.reviewRequired, true);
    assert.equal(pinned.alternativePeriodId, f.alternate.id);
    await assert.rejects(assertCalendarBoardCurrent(db, board), /observance changed/i);
    const query = { date: f.dateKey };
    const reopened = await loadCalendarPreview(f.session, f.departmentId, query, db);
    assert.equal(reopened.status, "ready");
    assert.ok(reopened.approval?.actions.includes("retain"));
    const input = {
      query,
      departmentId: f.departmentId,
      choice: "retain" as const,
      token: reopened.approval.token,
      reason: "Maintain prepared service",
      reviewed: false,
    };
    await assert.rejects(decideCalendarChange(f.session, input, db));
    await decideCalendarChange(f.session, { ...input, reviewed: true }, db);
    const rows = await history();
    assert.equal(rows[0].id, original);
    assert.deepEqual(
      rows.map((r) => r.action),
      ["ACTIVATE", "REVIEW_REQUIRED", "RETAIN"],
    );
    assert.deepEqual(rows[2].snapshot, rows[0].snapshot);
    assert.equal(await assertCalendarBoardCurrent(db, board), rows[2].id);
    assert.equal(
      (await db.operationalAssignmentPlan.findUniqueOrThrow({ where: { id: plan.id } })).status,
      "REOPENED",
    );
  },
);

scenario(
  "a facility publisher, stale manager, changed location, altered weekday or mismatched zone cannot authorize the comparison",
  async (db, { f, admin, history }) => {
    const input = await retailProposal(f, db);
    await assert.rejects(
      decideCalendarChange({ ...f.session, uid: admin.id, role: "FACILITY_ADMINISTRATOR" }, input, db),
    );
    await assert.rejects(decideCalendarChange(f.session, { ...input, reason: "   " }, db));
    await assert.rejects(
      decideCalendarChange(
        f.session,
        { ...input, query: { ...input.query, placeKey: "UNIT:" + f.resident.id } },
        db,
      ),
    );
    await db.departmentOperationalCycle.update({
      where: { id: f.alternate.id },
      data: { applicableDaysOfWeek: [4] },
    });
    await assert.rejects(decideCalendarChange(f.session, input, db));
    await db.departmentOperationalCycle.update({
      where: { id: f.alternate.id },
      data: { applicableDaysOfWeek: [6] },
    });
    await db.facility.update({ where: { id: f.facilityId }, data: { timezone: "America/Chicago" } });
    await assert.rejects(decideCalendarChange(f.session, input, db));
    await db.facility.update({ where: { id: f.facilityId }, data: { timezone: "America/New_York" } });
    await db.employee.updateMany({
      where: { facilityId: f.facilityId, userId: f.session.uid },
      data: { status: "TERMINATED" },
    });
    await assert.rejects(decideCalendarChange(f.session, input, db));
    assert.deepEqual(await history(), []);
  },
);
