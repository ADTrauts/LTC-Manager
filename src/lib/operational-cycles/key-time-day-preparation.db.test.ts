/**
 * Current-day Key Point preparation is idempotent and leaves an earlier
 * published day on its own rooms.
 * Opt in via OPERATIONAL_CYCLES_TEST_DATABASE_URL (disposable migrated DB only).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";

import { facilityLocalDateToServiceDate } from "@/lib/operational-time";

import { recordOperationalTimingAdjustment } from "./record-timing-adjustment";
import { adjustKeyTimeDayExpectation, completeKeyTimeDayExpectation } from "./key-time-day-actions";
import { materializeKeyTimeDayExpectations, prepareCurrentKeyTimeDayExpectations } from "./materialize-key-time-day-expectations";

const databaseUrl = process.env.OPERATIONAL_CYCLES_TEST_DATABASE_URL;
const skipReason = databaseUrl
  ? false
  : "set OPERATIONAL_CYCLES_TEST_DATABASE_URL to a disposable migrated database to run these";

function suffix() {
  return randomBytes(4).toString("hex");
}

const day1 = "2026-11-05";
const day2 = "2026-11-06";
const now1 = new Date("2026-11-05T16:00:00.000Z");
const now2 = new Date("2026-11-06T16:00:00.000Z");

test(
  "sql: current-day Key Point preparation is idempotent and a later version leaves the earlier day",
  { skip: skipReason },
  async (t) => {
    assert.ok(databaseUrl);
    const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const tag = suffix();
    const created: { orgId?: string; facilityId?: string; userId?: string } = {};
    try {
      const org = await db.organization.create({
        data: { name: `KP prep ${tag}`, organizationType: "LONG_TERM_CARE" },
      });
      created.orgId = org.id;
      const facility = await db.facility.create({
        data: {
          organizationId: org.id,
          displayName: `KP prep ${tag}`,
          timezone: "America/New_York",
        },
      });
      created.facilityId = facility.id;
      const department = await db.department.create({
        data: { facilityId: facility.id, key: "DIETARY", name: "Dietary" },
      });
      const unit = await db.unit.create({
        data: {
          facilityId: facility.id,
          name: `Neighborhood ${tag}`,
          unitType: "OTHER",
          hierarchyRole: "NEIGHBORHOOD",
        },
      });
      const rooms = await Promise.all(
        ["1A", "1B", "1C", "1D"].map((name) =>
          db.unitSpace.create({
            data: {
              facilityId: facility.id,
              unitId: unit.id,
              name: `${name} ${tag}`,
              spaceType: "SERVICE_AREA",
            },
          }),
        ),
      );
      const [roomA, roomB, roomC, roomD] = rooms;
      const service1 = facilityLocalDateToServiceDate(day1);
      const service2 = facilityLocalDateToServiceDate(day2);

      const first = await db.departmentOperationalCycle.create({
        data: {
          facilityId: facility.id,
          departmentId: department.id,
          stableKey: `ready-${tag}`,
          version: 1,
          label: "Breakfast Ready",
          cycleType: "CUSTOM",
          nodeKind: "KEY_TIME",
          status: "PUBLISHED",
          effectiveFrom: service1,
          publishedAt: now1,
          applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        },
      });
      const group1 = await db.departmentOperationalCycleKeyTimeGroup.create({
        data: { cycleId: first.id, dueLocal: "07:05" },
      });
      await db.departmentOperationalCycleKeyTimeGroupRoom.createMany({
        data: [roomA.id, roomB.id].map((spaceId) => ({
          keyTimeGroupId: group1.id,
          cycleId: first.id,
          spaceId,
        })),
      });

      const firstPrepare = await prepareCurrentKeyTimeDayExpectations(
        {
          facilityId: facility.id,
          departmentId: department.id,
          now: now1,
        },
        db,
      );
      assert.equal(firstPrepare.created, 2);
      assert.deepEqual(
        firstPrepare.timings.map((row) => row.spaceId).sort(),
        [roomA.id, roomB.id].sort(),
      );

      const day1Row = firstPrepare.timings.find((row) => row.spaceId === roomA.id);
      assert.ok(day1Row);
      await db.operationalCycleKeyTimeDayExpectation.update({
        where: { id: day1Row.expectationId },
        data: { adjustedDueLocal: "07:10" },
      });
      const secondPrepare = await prepareCurrentKeyTimeDayExpectations(
        {
          facilityId: facility.id,
          departmentId: department.id,
          now: now1,
        },
        db,
      );
      assert.equal(secondPrepare.created, 0);
      assert.equal(secondPrepare.timings.length, 2);
      const adjusted = secondPrepare.timings.find((row) => row.spaceId === roomA.id);
      assert.equal(adjusted?.adjustedDueLocal, "07:10");
      assert.equal(adjusted?.configuredDueLocal, "07:05");

      // Two corrections share the original save timestamp. The pointer on the
      // expectation cannot establish the current actual or its predecessor.
      const actualScope = {
        facilityId: facility.id, departmentId: department.id, serviceDate: service1,
        cycleId: first.id, spaceId: roomA.id,
      };
      const original = await db.operationalCycleKeyPointActual.create({
        data: {
          ...actualScope, cycleStableKey: first.stableKey, cycleVersion: first.version,
          recordedAt: now1, actualLocal: "07:15",
        },
      });
      // The completion pointer has a User FK even when the session is supplied directly.
      const manager = await db.user.create({
        data: {
          email: `timing-${tag}@example.invalid`, displayName: "Timing manager",
          facility: { connect: { id: facility.id } },
          role: { connectOrCreate: { where: { key: "MANAGER" }, create: { key: "MANAGER", name: "Manager" } } },
        },
        select: { id: true, displayName: true, email: true },
      });
      created.userId = manager.id;
      let priorId = original.id;
      for (const actualDueLocal of ["07:09", "07:12"]) {
        const result = await completeKeyTimeDayExpectation({
          session: {
            scopeKind: "facility", facilityId: facility.id, role: "MANAGER", authKind: "user",
            authMethod: "PASSWORD", uid: manager.id, name: manager.displayName, email: manager.email,
          },
          expectationId: day1Row.expectationId, actualDueLocal, now: now1,
          allowCorrection: true, correctionReason: "Correct the recorded minute",
        }, db);
        assert.equal(result.ok, true);
        const correction = await db.operationalCycleKeyPointActual.findFirstOrThrow({
          where: { ...actualScope, actualLocal: actualDueLocal },
        });
        assert.equal(correction.actorUserId, manager.id);
        assert.equal(correction.correctsActualId, priorId);
        assert.equal(correction.recordedAt.getTime(), now1.getTime());
        priorId = correction.id;
      }

      await db.departmentOperationalCycle.update({
        where: { id: first.id },
        data: { status: "RETIRED", effectiveTo: service1, retiredAt: now2 },
      });
      const second = await db.departmentOperationalCycle.create({
        data: {
          facilityId: facility.id,
          departmentId: department.id,
          stableKey: `ready-${tag}`,
          version: 2,
          label: "Breakfast Ready",
          cycleType: "CUSTOM",
          nodeKind: "KEY_TIME",
          status: "PUBLISHED",
          effectiveFrom: service2,
          publishedAt: now2,
          applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        },
      });
      const group2 = await db.departmentOperationalCycleKeyTimeGroup.create({
        data: { cycleId: second.id, dueLocal: "07:05" },
      });
      await db.departmentOperationalCycleKeyTimeGroupRoom.createMany({
        data: [roomA.id, roomC.id].map((spaceId) => ({
          keyTimeGroupId: group2.id,
          cycleId: second.id,
          spaceId,
        })),
      });

      const later = await prepareCurrentKeyTimeDayExpectations(
        {
          facilityId: facility.id,
          departmentId: department.id,
          now: now2,
        },
        db,
      );
      assert.equal(later.created, 2);
      assert.deepEqual(
        later.timings.map((row) => row.spaceId).sort(),
        [roomA.id, roomC.id].sort(),
      );
      assert.ok(later.timings.every((row) => row.cycleId === second.id));

      const again = await prepareCurrentKeyTimeDayExpectations(
        {
          facilityId: facility.id,
          departmentId: department.id,
          now: now2,
        },
        db,
      );
      assert.equal(again.created, 0);
      assert.equal(again.timings.length, 2);

      const draft = await db.departmentOperationalCycle.create({
        data: {
          facilityId: facility.id,
          departmentId: department.id,
          stableKey: `ready-${tag}`,
          version: 3,
          label: "Breakfast Ready",
          cycleType: "CUSTOM",
          nodeKind: "KEY_TIME",
          status: "DRAFT",
          effectiveFrom: service2,
          applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        },
      });
      const draftGroup = await db.departmentOperationalCycleKeyTimeGroup.create({
        data: { cycleId: draft.id, dueLocal: "07:05" },
      });
      await db.departmentOperationalCycleKeyTimeGroupRoom.create({
        data: { keyTimeGroupId: draftGroup.id, cycleId: draft.id, spaceId: roomD.id },
      });
      const afterDraft = await prepareCurrentKeyTimeDayExpectations(
        {
          facilityId: facility.id,
          departmentId: department.id,
          now: now2,
        },
        db,
      );
      assert.equal(afterDraft.created, 0);
      assert.deepEqual(
        afterDraft.timings.map((row) => row.spaceId).sort(),
        [roomA.id, roomC.id].sort(),
      );

      const historical = await prepareCurrentKeyTimeDayExpectations(
        {
          facilityId: facility.id,
          departmentId: department.id,
          operationalDateKey: day1,
          now: now2,
        },
        db,
      );
      assert.equal(historical.created, 0);
      assert.deepEqual(
        historical.timings.map((row) => row.spaceId).sort(),
        [roomA.id, roomB.id].sort(),
      );
      const historicalAdjusted = historical.timings.find((row) => row.spaceId === roomA.id);
      assert.equal(historicalAdjusted?.adjustedDueLocal, "07:10");
      assert.equal(historicalAdjusted?.cycleId, first.id);
      assert.equal(historicalAdjusted?.actualDueLocal, "07:12");
      assert.equal(historicalAdjusted?.completedByLabel, manager.displayName);
      assert.equal(historical.timings.find(row => row.spaceId === roomB.id)?.actualDueLocal, null);
      assert.equal(later.timings.find(row => row.spaceId === roomA.id)?.actualDueLocal, null);
      assert.equal(await db.operationalCycleKeyPointActual.count({ where: actualScope }), 3);
      assert.equal(
        await db.operationalCycleKeyTimeDayExpectation.count({
          where: { facilityId: facility.id, serviceDate: service1, spaceId: roomC.id },
        }),
        0,
      );
      assert.equal(
        await db.operationalCycleKeyTimeDayExpectation.count({
          where: { facilityId: facility.id, serviceDate: service2, spaceId: roomD.id },
        }),
        0,
      );

      await t.test("Lunch reload distinguishes a single expectation from a cycle-wide adjustment on another day", async () => {
        // The same published group serves both rooms each day. A version change
        // must not be what keeps a one-day adjustment from carrying forward.
        const scope = { facilityId: facility.id, departmentId: department.id };
        const tuesday = "2026-12-15";
        const wednesday = "2026-12-16";
        const lunch = await db.departmentOperationalCycle.create({
          data: {
            ...scope, stableKey: `lunch-${tag}`, version: 1, label: "Lunch", cycleType: "CUSTOM",
            nodeKind: "KEY_TIME", keyPointGrain: "LOCATION", occurrenceTracking: "REQUIRED",
            status: "PUBLISHED", effectiveFrom: facilityLocalDateToServiceDate(tuesday),
            publishedAt: now2, applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          },
        });
        const group = await db.departmentOperationalCycleKeyTimeGroup.create({
          data: { cycleId: lunch.id, dueLocal: "12:30" },
        });
        await db.departmentOperationalCycleKeyTimeGroupRoom.createMany({
          data: [roomA, roomB].map(room => ({ keyTimeGroupId: group.id, cycleId: lunch.id, spaceId: room.id })),
        });
        const prepare = (day: string) => prepareCurrentKeyTimeDayExpectations({
          ...scope, now: new Date(`${day}T12:10:00-05:00`),
        }, db);
        const start = await prepare(tuesday);
        const target = start.timings.find(row => row.cycleId === lunch.id && row.spaceId === roomB.id);
        assert.ok(target);
        const session = {
          scopeKind: "facility", facilityId: facility.id, role: "MANAGER", authKind: "user",
          authMethod: "PASSWORD", uid: manager.id, name: manager.displayName, email: manager.email,
        } as const;
        // Direct helper only. The staffing server action uses a different writer.
        const result = await adjustKeyTimeDayExpectation({
          session, expectationId: target.expectationId, addMinutes: 15, reason: "Tuesday only",
        }, db);
        assert.equal(result.ok, true);

        await prepare(wednesday);
        const stored = () => db.operationalCycleKeyTimeDayExpectation.findMany({
          where: { ...scope, cycleId: lunch.id }, orderBy: { id: "asc" },
        });
        const before = await stored();
        assert.equal(before.length, 4);
        const changed = before.filter(row => row.adjustedDueLocal !== null);
        assert.equal(changed.length, 1);
        assert.equal(changed[0].id, target.expectationId);
        assert.equal(changed[0].adjustedByUserId, manager.id);
        assert.ok(changed[0].adjustedAt);
        for (const day of [wednesday, tuesday]) {
          const read = await materializeKeyTimeDayExpectations({
            ...scope, operationalDateKey: day, now: new Date("2026-12-16T12:35:00-05:00"),
          }, db);
          assert.equal(read.created, 0);
          const rows = read.timings.filter(row => row.cycleId === lunch.id);
          assert.equal(rows.length, 2);
          for (const room of [roomA, roomB]) {
            const row = rows.find(entry => entry.spaceId === room.id);
            assert.ok(row);
            const revised = day === tuesday && room.id === roomB.id;
            assert.equal(row.expectationId === target.expectationId, revised);
            assert.equal(row.configuredDueLocal, "12:30");
            assert.equal(row.adjustedDueLocal, revised ? "12:45" : null);
            assert.equal(row.expectedToday, revised ? "12:45" : "12:30");
            assert.equal(row.actualDueLocal, null);
          }
        }
        assert.deepEqual(await stored(), before);

        // The staffing action passes the cycle and service date even when it starts
        // with one expectation ID. Both of Wednesday's prepared rooms must move.
        const scopeForDay = { ...scope, serviceDate: facilityLocalDateToServiceDate(wednesday) };
        const otherPoints = () => db.operationalCycleKeyTimeDayExpectation.findMany({
          where: { ...scopeForDay, cycleId: { not: lunch.id } }, orderBy: { id: "asc" },
        });
        const otherBefore = await otherPoints();
        assert.ok(otherBefore.length > 0);
        const moved = await recordOperationalTimingAdjustment({
          session, cycleId: lunch.id, serviceDate: scopeForDay.serviceDate, adjustedDueLocal: "12:40",
          reason: "Wednesday Lunch", now: new Date("2026-12-16T12:15:00-05:00"),
        }, db);
        assert.equal(moved.ok, true);
        const after = await stored();
        const isTuesday = (row: { serviceDate: Date }) => row.serviceDate.toISOString().slice(0, 10) === tuesday;
        assert.deepEqual(after.filter(isTuesday), before.filter(isTuesday));
        assert.deepEqual(await otherPoints(), otherBefore);
        const revisedRows = after.filter(row => row.serviceDate.getTime() === scopeForDay.serviceDate.getTime());
        assert.deepEqual(revisedRows.map(row => row.spaceId).sort(), [roomA.id, roomB.id].sort());
        for (const row of revisedRows) {
          assert.equal(row.adjustedDueLocal, "12:40");
          assert.equal(row.configuredDueLocal, "12:30");
          assert.equal(row.adjustedByUserId, manager.id);
          assert.equal(row.actualDueLocal, null);
        }
        const next = await prepare("2026-12-17");
        const thursday = next.timings.filter(row => row.cycleId === lunch.id);
        assert.equal(thursday.length, 2);
        assert.ok(thursday.every(row => row.expectedToday === "12:30" && row.adjustedDueLocal === null));
        const published = await db.departmentOperationalCycleKeyTimeGroup.findUniqueOrThrow({ where: { id: group.id } });
        assert.equal(published.dueLocal, "12:30");
      });
    } finally {
      if (created.facilityId) {
        await db.operationalCycleTimingAdjustment.deleteMany({ where: { facilityId: created.facilityId } });
        await db.operationalCycleKeyPointActual.deleteMany({ where: { facilityId: created.facilityId } });
        await db.operationalCycleKeyTimeDayExpectation.deleteMany({
          where: { facilityId: created.facilityId },
        });
        await db.departmentOperationalCycle.deleteMany({
          where: { facilityId: created.facilityId },
        });
        await db.unitSpace.deleteMany({ where: { facilityId: created.facilityId } });
        await db.unit.deleteMany({ where: { facilityId: created.facilityId } });
        await db.department.deleteMany({ where: { facilityId: created.facilityId } });
        if (created.userId) await db.user.delete({ where: { id: created.userId } });
        await db.facility.delete({ where: { id: created.facilityId } });
      }
      if (created.orgId) {
        await db.organization.delete({ where: { id: created.orgId } });
      }
      await db.$disconnect();
    }
  },
);
