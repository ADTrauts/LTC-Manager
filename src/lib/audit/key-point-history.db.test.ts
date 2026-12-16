/**
 * Key Point history on a migrated disposable database.
 * Opt in by pointing DATABASE_URL, DIRECT_URL, and VERIFY_DATABASE_URL at the same
 * disposable database. Reports and the timing audit must not write owner history.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import test from "node:test";

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

import { loadOperationalTimingAudit } from "@/lib/audit/load-timing-audit";
import { loadPublishedCyclesForDate } from "@/lib/operational-cycles/load-published-cycles";
import { planKeyTimeDayExpectations } from "@/lib/operational-cycles/plan-key-time-day-expectations";
import { loadOperationalReviewDay } from "@/lib/operational-review/load-operational-review-day";
import { loadOperationalReviewRange } from "@/lib/operational-review/load-operational-review-range";
import { presentOperationalReviewDay } from "@/lib/operational-review/present-operational-review-day";
import { presentOperationalReviewRange } from "@/lib/operational-review/present-operational-review-range";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

const DAY = "2026-12-14";
const PRIOR = "2026-12-13";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const PASSWORD = "Tl02fAuditOnly!";
const ROOM_COUNT = 17;

const databaseUrl = process.env.VERIFY_DATABASE_URL?.trim() || "";
const skip = databaseUrl
  ? false
  : "set VERIFY_DATABASE_URL to a disposable migrated database to run these";

function sameDisposableTarget() {
  const keys = ["DATABASE_URL", "DIRECT_URL", "VERIFY_DATABASE_URL"] as const;
  const targets = keys.map((key) => ({ key, ...assertDisposableDatabaseUrl(process.env[key]) }));
  const [first] = targets;
  assert.ok(first);
  for (const target of targets) {
    assert.equal(target.databaseName, first.databaseName, `${target.key} names a different database`);
    assert.equal(target.host, first.host, `${target.key} names a different host`);
  }
  assert.equal(first.databaseName.startsWith("ltc_verify_") || first.databaseName.startsWith("ltc_test_") || first.databaseName.startsWith("ltc_ci_"), true);
  return first.databaseName;
}

function serviceDate(key: string) {
  return new Date(`${key}T00:00:00.000Z`);
}

test(
  "repeated report reads keep owner history and separate two departments on one room",
  { skip },
  async () => {
    const databaseName = sameDisposableTarget();
    const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const suffix = randomBytes(4).toString("hex");
    const facilityIds: string[] = [];
    async function removeFacility(facilityId: string) {
      await db.operationalCycleKeyPointActual.deleteMany({ where: { facilityId } });
      await db.operationalCycleTimingAdjustment.deleteMany({ where: { facilityId } });
      await db.operationalCycleKeyTimeDayExpectation.deleteMany({ where: { facilityId } });
      await db.departmentOperationalCycle.deleteMany({ where: { facilityId } });
      await db.placeNameChange.deleteMany({ where: { facilityId } });
      const employees = await db.employee.findMany({
        where: { facilityId },
        select: { id: true, userId: true },
      });
      await db.employeeDepartment.deleteMany({ where: { employeeId: { in: employees.map((row) => row.id) } } });
      await db.employee.deleteMany({ where: { facilityId } });
      const userIds = employees.map((row) => row.userId).filter((id): id is string => Boolean(id));
      if (userIds.length > 0) await db.user.deleteMany({ where: { id: { in: userIds } } });
      await db.user.deleteMany({ where: { facilityId } });
      await db.userFacilityAccess.deleteMany({ where: { facilityId } });
      await db.unitSpace.deleteMany({ where: { facilityId } });
      await db.unit.deleteMany({ where: { facilityId } });
      await db.department.deleteMany({ where: { facilityId } });
      const facilityRow = await db.facility.findUnique({ where: { id: facilityId }, select: { organizationId: true } });
      await db.facility.delete({ where: { id: facilityId } });
      if (facilityRow) {
        const remaining = await db.facility.count({ where: { organizationId: facilityRow.organizationId } });
        if (remaining === 0) await db.organization.delete({ where: { id: facilityRow.organizationId } });
      }
    }
    try {
      const leftovers = await db.facility.findMany({
        where: { displayName: { startsWith: "TL-02F Audit" } },
        select: { id: true },
      });
      for (const leftover of leftovers) await removeFacility(leftover.id);
      const managerRole =
        (await db.role.findFirst({ where: { key: "MANAGER" }, select: { id: true } })) ??
        (await db.role.create({ data: { key: "MANAGER", name: "Manager" }, select: { id: true } }));
      const staffRole =
        (await db.role.findFirst({ where: { key: "STAFF" }, select: { id: true } })) ??
        (await db.role.create({ data: { key: "STAFF", name: "Staff" }, select: { id: true } }));
      const passwordHash = await bcrypt.hash(PASSWORD, 4);
      const organization = await db.organization.create({
        data: { name: `TL-02F Audit ${suffix}`, organizationType: "LONG_TERM_CARE" },
        select: { id: true },
      });
      const facility = await db.facility.create({
        data: {
          organizationId: organization.id,
          displayName: `TL-02F Audit ${suffix}`,
          timezone: "America/New_York",
          onboardingCompletedAt: NOW,
          onboardingCurrentStep: "complete",
        },
        select: { id: true },
      });
      facilityIds.push(facility.id);
      const dietary = await db.department.create({
        data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition", isActive: true },
        select: { id: true },
      });
      const evs = await db.department.create({
        data: { facilityId: facility.id, key: "EVS", name: "Environmental Services", isActive: true },
        select: { id: true },
      });
      const unit = await db.unit.create({
        data: { facilityId: facility.id, name: "Neighborhood", unitType: "RESIDENT_AREA" },
        select: { id: true },
      });
      const rooms = [];
      for (let index = 0; index < ROOM_COUNT; index += 1) {
        rooms.push(
          await db.unitSpace.create({
            data: {
              facilityId: facility.id,
              unitId: unit.id,
              name: index === 0 ? "Renamed 2C" : `Timeline Room ${String(index + 1).padStart(2, "0")}`,
              spaceType: "PATIENT_ROOM",
            },
            select: { id: true, name: true },
          }),
        );
      }
      const priorRoom = await db.unitSpace.create({
        data: {
          facilityId: facility.id,
          unitId: unit.id,
          name: "Prior Room",
          spaceType: "PATIENT_ROOM",
        },
        select: { id: true },
      });
      const lateRoom = rooms[0]!;
      const correctedRoom = rooms[1]!;
      const missedRoom = rooms[ROOM_COUNT - 1]!;
      await db.unitSpaceResponsibility.createMany({
        data: [
          ...rooms.map((room) => ({ spaceId: room.id, departmentId: dietary.id })),
          { spaceId: priorRoom.id, departmentId: dietary.id },
          { spaceId: lateRoom.id, departmentId: evs.id },
        ],
      });
      await db.placeNameChange.create({
        data: {
          facilityId: facility.id,
          placeKind: "SPACE",
          unitSpaceId: lateRoom.id,
          previousLabel: "Front Park",
          newLabel: "Renamed 2C",
          effectiveFrom: serviceDate("2026-12-15"),
          recordedAt: NOW,
        },
      });

      async function publishPoint(input: {
        departmentId: string;
        stableKey: string;
        label: string;
        version: number;
        status: "PUBLISHED" | "RETIRED";
        effectiveFrom: string;
        effectiveTo: string | null;
        dueLocal: string;
        grain: "LOCATION" | "DEPARTMENT";
        tracking: "REQUIRED" | "OPTIONAL";
        spaceIds: string[];
      }) {
        const cycle = await db.departmentOperationalCycle.create({
          data: {
            facilityId: facility.id,
            departmentId: input.departmentId,
            stableKey: input.stableKey,
            version: input.version,
            label: input.label,
            cycleType: "SERVICE",
            nodeKind: "KEY_TIME",
            occurrenceTracking: input.tracking,
            keyPointGrain: input.grain,
            applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
            effectiveFrom: serviceDate(input.effectiveFrom),
            effectiveTo: input.effectiveTo ? serviceDate(input.effectiveTo) : null,
            status: input.status,
            publishedAt: NOW,
            retiredAt: input.status === "RETIRED" ? NOW : null,
            locationMode: "ALL_DEPARTMENT_UNITS",
            expectedMilestones: [],
          },
          select: { id: true },
        });
        const group = await db.departmentOperationalCycleKeyTimeGroup.create({
          data: {
            cycleId: cycle.id,
            dueLocal: input.dueLocal,
            ...(input.spaceIds.length > 0
              ? {
                  rooms: {
                    create: input.spaceIds.map((spaceId) => ({ cycleId: cycle.id, spaceId })),
                  },
                }
              : {}),
          },
          select: { id: true },
        });
        return { cycleId: cycle.id, groupId: group.id };
      }

      const retired = await publishPoint({
        departmentId: dietary.id,
        stableKey: "lunch_service_started",
        label: "Lunch",
        version: 3,
        status: "RETIRED",
        effectiveFrom: "2026-12-01",
        effectiveTo: DAY,
        dueLocal: "11:45",
        grain: "LOCATION",
        tracking: "REQUIRED",
        spaceIds: [priorRoom.id],
      });
      const current = await publishPoint({
        departmentId: dietary.id,
        stableKey: "lunch_service_started",
        label: "Lunch",
        version: 4,
        status: "PUBLISHED",
        effectiveFrom: DAY,
        effectiveTo: null,
        dueLocal: "12:00",
        grain: "LOCATION",
        tracking: "REQUIRED",
        spaceIds: rooms.map((room) => room.id),
      });
      const departmentPoint = await publishPoint({
        departmentId: dietary.id,
        stableKey: "department_ready",
        label: "Department ready",
        version: 1,
        status: "PUBLISHED",
        effectiveFrom: "2026-12-01",
        effectiveTo: null,
        dueLocal: "12:00",
        grain: "DEPARTMENT",
        tracking: "OPTIONAL",
        spaceIds: [],
      });
      const evsPoint = await publishPoint({
        departmentId: evs.id,
        stableKey: "lunch_service_started",
        label: "Lunch",
        version: 1,
        status: "PUBLISHED",
        effectiveFrom: "2026-12-01",
        effectiveTo: null,
        dueLocal: "12:00",
        grain: "LOCATION",
        tracking: "REQUIRED",
        spaceIds: [lateRoom.id],
      });

      async function expectation(input: {
        departmentId: string;
        cycleId: string;
        groupId: string;
        stableKey: string;
        version: number;
        label: string;
        spaceId: string;
        serviceDate: string;
        configuredDueLocal: string;
        adjustedDueLocal?: string | null;
        adjustedAt?: Date | null;
      }) {
        return db.operationalCycleKeyTimeDayExpectation.create({
          data: {
            facilityId: facility.id,
            departmentId: input.departmentId,
            serviceDate: serviceDate(input.serviceDate),
            cycleId: input.cycleId,
            cycleStableKey: input.stableKey,
            cycleVersion: input.version,
            cycleLabel: input.label,
            displayPath: input.label,
            keyTimeGroupId: input.groupId,
            spaceId: input.spaceId,
            configuredDueLocal: input.configuredDueLocal,
            adjustedDueLocal: input.adjustedDueLocal ?? null,
            adjustedAt: input.adjustedAt ?? null,
          },
          select: { id: true },
        });
      }

      await expectation({
        departmentId: dietary.id,
        cycleId: retired.cycleId,
        groupId: retired.groupId,
        stableKey: "lunch_service_started",
        version: 3,
        label: "Lunch",
        spaceId: priorRoom.id,
        serviceDate: PRIOR,
        configuredDueLocal: "11:45",
      });
      const currentExpectations = new Map<string, string>();
      for (const room of rooms) {
        const row = await expectation({
          departmentId: dietary.id,
          cycleId: current.cycleId,
          groupId: current.groupId,
          stableKey: "lunch_service_started",
          version: 4,
          label: "Lunch",
          spaceId: room.id,
          serviceDate: DAY,
          configuredDueLocal: "12:00",
        });
        currentExpectations.set(room.id, row.id);
      }
      const departmentExpectation = await expectation({
        departmentId: dietary.id,
        cycleId: departmentPoint.cycleId,
        groupId: departmentPoint.groupId,
        stableKey: "department_ready",
        version: 1,
        label: "Department ready",
        spaceId: lateRoom.id,
        serviceDate: DAY,
        configuredDueLocal: "12:00",
        adjustedDueLocal: "12:30",
        adjustedAt: new Date("2026-12-14T16:45:00.000Z"),
      });
      await db.operationalCycleTimingAdjustment.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          serviceDate: serviceDate(DAY),
          cycleId: departmentPoint.cycleId,
          cycleStableKey: "department_ready",
          cycleVersion: 1,
          adjustedDueLocal: "12:00",
          reason: "Restored to the configured time",
          recordedAt: new Date("2026-12-14T16:55:00.000Z"),
        },
      });
      const evsExpectation = await expectation({
        departmentId: evs.id,
        cycleId: evsPoint.cycleId,
        groupId: evsPoint.groupId,
        stableKey: "lunch_service_started",
        version: 1,
        label: "Lunch",
        spaceId: lateRoom.id,
        serviceDate: DAY,
        configuredDueLocal: "12:00",
      });

      await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          serviceDate: serviceDate(PRIOR),
          cycleId: retired.cycleId,
          cycleStableKey: "lunch_service_started",
          cycleVersion: 3,
          spaceId: priorRoom.id,
          actualLocal: "11:45",
          recordedAt: new Date("2026-12-13T16:45:00.000Z"),
        },
      });
      await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          serviceDate: serviceDate(DAY),
          cycleId: retired.cycleId,
          cycleStableKey: "lunch_service_started",
          cycleVersion: 3,
          spaceId: lateRoom.id,
          actualLocal: "12:03",
          recordedAt: new Date("2026-12-14T17:06:00.000Z"),
        },
      });
      await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          serviceDate: serviceDate(DAY),
          cycleId: current.cycleId,
          cycleStableKey: "lunch_service_started",
          cycleVersion: 4,
          spaceId: null,
          actualLocal: "12:40",
          recordedAt: new Date("2026-12-14T17:40:00.000Z"),
        },
      });
      const original = await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          serviceDate: serviceDate(DAY),
          cycleId: current.cycleId,
          cycleStableKey: "lunch_service_started",
          cycleVersion: 4,
          spaceId: correctedRoom.id,
          actualLocal: "12:10",
          recordedAt: new Date("2026-12-14T17:10:00.000Z"),
        },
        select: { id: true },
      });
      await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          serviceDate: serviceDate(DAY),
          cycleId: current.cycleId,
          cycleStableKey: "lunch_service_started",
          cycleVersion: 4,
          spaceId: correctedRoom.id,
          actualLocal: "12:00",
          recordedAt: new Date("2026-12-14T17:20:00.000Z"),
          correctionReason: "Entered the service minute",
          correctsActualId: original.id,
        },
      });
      for (const room of rooms.slice(2, ROOM_COUNT - 1)) {
        await db.operationalCycleKeyPointActual.create({
          data: {
            facilityId: facility.id,
            departmentId: dietary.id,
            serviceDate: serviceDate(DAY),
            cycleId: current.cycleId,
            cycleStableKey: "lunch_service_started",
            cycleVersion: 4,
            spaceId: room.id,
            actualLocal: "12:00",
            recordedAt: new Date("2026-12-14T17:00:00.000Z"),
          },
        });
      }

      async function account(email: string, roleId: string, roleKey: "MANAGER" | "STAFF", departmentId: string | null) {
        const user = await db.user.create({
          data: {
            email,
            displayName: email,
            passwordHash,
            facilityId: facility.id,
            roleId,
            emailVerifiedAt: NOW,
            isActive: true,
          },
          select: { id: true },
        });
        const { ensureUserFacilityAccessGrant } = await import("@/lib/facility-access/assert-user-facility-access");
        await ensureUserFacilityAccessGrant(db, { userId: user.id, facilityId: facility.id, roleKey });
        if (departmentId) {
          const employee = await db.employee.create({
            data: {
              facilityId: facility.id,
              firstName: "TL02F",
              lastName: roleKey,
              userId: user.id,
              primaryDepartmentId: departmentId,
              roleType: roleKey,
            },
            select: { id: true },
          });
          await db.employeeDepartment.create({
            data: { employeeId: employee.id, departmentId, roleType: roleKey },
          });
        }
        return user.id;
      }

      const managerEmail = `tl02f-dietary-${suffix}@example.invalid`;
      const evsEmail = `tl02f-evs-${suffix}@example.invalid`;
      const staffEmail = `tl02f-staff-${suffix}@example.invalid`;
      await account(managerEmail, managerRole.id, "MANAGER", dietary.id);
      await account(evsEmail, managerRole.id, "MANAGER", evs.id);
      await account(staffEmail, staffRole.id, "STAFF", dietary.id);

      async function counts() {
        const [expectations, actuals, adjustments, cycles] = await Promise.all([
          db.operationalCycleKeyTimeDayExpectation.count({ where: { facilityId: facility.id } }),
          db.operationalCycleKeyPointActual.count({ where: { facilityId: facility.id } }),
          db.operationalCycleTimingAdjustment.count({ where: { facilityId: facility.id } }),
          db.departmentOperationalCycle.count({ where: { facilityId: facility.id } }),
        ]);
        return { expectations, actuals, adjustments, cycles };
      }

      const before = await counts();
      assert.deepEqual(before, { expectations: 20, actuals: 19, adjustments: 1, cycles: 4 });

      async function readAll() {
        const [dietaryDay, evsDay, facilityDay, range] = await Promise.all([
          loadOperationalReviewDay({ client: db, facilityId: facility.id, serviceDate: DAY, departmentId: dietary.id, now: NOW }),
          loadOperationalReviewDay({ client: db, facilityId: facility.id, serviceDate: DAY, departmentId: evs.id, now: NOW }),
          loadOperationalReviewDay({ client: db, facilityId: facility.id, serviceDate: DAY, departmentId: null, now: NOW }),
          loadOperationalReviewRange({
            client: db,
            facilityId: facility.id,
            startServiceDate: PRIOR,
            endServiceDate: DAY,
            departmentId: dietary.id,
            now: NOW,
          }),
        ]);
        const timing = await loadOperationalTimingAudit(db, {
          facilityId: facility.id,
          departmentId: dietary.id,
          fromDateKey: PRIOR,
          toDateKey: DAY,
          now: NOW,
        });
        const roomTiming = await loadOperationalTimingAudit(db, {
          facilityId: facility.id,
          departmentId: dietary.id,
          fromDateKey: DAY,
          toDateKey: DAY,
          locationId: lateRoom.id,
          now: NOW,
        });
        return { dietaryDay, evsDay, facilityDay, range, timing, roomTiming };
      }

      const first = await readAll();
      const second = await readAll();
      assert.deepEqual(await counts(), before);
      assert.equal(databaseName.startsWith("ltc_"), true);

      function milestones(model: {
        milestones: {
          items: Array<{
            spaceId: string | null;
            required?: boolean;
            actualOccurredAt: string | null;
            cycleVersion: number;
            occurrenceKey?: string | null;
            expectedTimeLocal: string | null;
            cycleStableKey: string;
          }>;
        };
      }) {
        return model.milestones.items;
      }

      const dietaryRows = milestones(first.dietaryDay.model);
      const requiredRooms = dietaryRows.filter((row) => row.cycleStableKey === "lunch_service_started" && row.required !== false);
      assert.equal(requiredRooms.length, ROOM_COUNT);
      assert.equal(requiredRooms.filter((row) => row.actualOccurredAt).length, 16);
      assert.equal(requiredRooms.filter((row) => !row.actualOccurredAt).length, 1);
      const late = dietaryRows.find((row) => row.spaceId === lateRoom.id && row.cycleStableKey === "lunch_service_started");
      assert.equal(late?.cycleVersion, 4);
      assert.equal(late?.expectedTimeLocal, "12:00");
      assert.equal(currentExpectations.get(lateRoom.id) ? late?.occurrenceKey : null, `key-point:${DAY}:${currentExpectations.get(lateRoom.id)}`);
      const missed = dietaryRows.find((row) => row.spaceId === missedRoom.id);
      assert.equal(missed?.actualOccurredAt ?? null, null);
      assert.equal(missed?.required, true);
      const departmentRow = dietaryRows.find((row) => row.cycleStableKey === "department_ready");
      assert.equal(departmentRow?.spaceId ?? null, null);
      assert.equal(departmentRow?.required, false);
      assert.equal(departmentRow?.expectedTimeLocal, "12:00");
      assert.equal(departmentRow?.occurrenceKey, `key-point:${DAY}:${departmentExpectation.id}`);
      const presented = presentOperationalReviewDay(first.dietaryDay.model, { todayKey: "2026-12-16" });
      const summary = Object.fromEntries(presented.summaryItems.map((item) => [item.id, item.count]));
      assert.equal(summary["service-late"], 1);
      assert.equal(summary["service-missing"], 1);
      const latePresented = presented.service.cycles.flatMap((cycle) => cycle.milestones).find((row) => row.spaceId === lateRoom.id);
      assert.equal(latePresented?.varianceLabel, "3 min late");
      assert.equal(latePresented?.enteredTimeLabel, "12:06 PM");
      assert.equal(first.dietaryDay.model.locations.find((row) => row.spaceId === lateRoom.id)?.displayLabel, "Renamed 2C");
      const corrected = presented.service.cycles.flatMap((cycle) => cycle.milestones).find((row) => row.spaceId === correctedRoom.id);
      assert.equal(corrected?.varianceLabel, "On time");
      assert.equal(corrected?.actualTimeLabel, "12:00 PM");
      const filtered = presentOperationalReviewDay(first.dietaryDay.model, { spaceId: lateRoom.id, todayKey: "2026-12-16" });
      assert.deepEqual(
        filtered.service.cycles.flatMap((cycle) => cycle.milestones).map((row) => row.spaceId),
        [lateRoom.id],
      );
      const prior = milestones(
        (await loadOperationalReviewDay({
          client: db,
          facilityId: facility.id,
          serviceDate: PRIOR,
          departmentId: dietary.id,
          now: NOW,
        })).model,
      );
      assert.equal(prior.length, 1);
      assert.equal(prior[0]?.cycleVersion, 3);
      assert.equal(prior[0]?.expectedTimeLocal, "11:45");
      const evsRows = milestones(first.evsDay.model);
      assert.equal(evsRows.length, 1);
      assert.equal(evsRows[0]?.spaceId, lateRoom.id);
      assert.equal(evsRows[0]?.actualOccurredAt ?? null, null);
      assert.notEqual(evsRows[0]?.occurrenceKey, late?.occurrenceKey);
      assert.equal(evsRows[0]?.occurrenceKey, `key-point:${DAY}:${evsExpectation.id}`);
      const facilityRows = milestones(first.facilityDay.model).filter((row) => row.spaceId === lateRoom.id);
      assert.equal(facilityRows.length, 2);
      assert.equal(facilityRows.filter((row) => row.actualOccurredAt).length, 1);
      assert.equal(first.range.ok, true);
      if (first.range.ok) {
        assert.equal(first.range.model.totals.serviceRecorded, 17);
        assert.equal(first.range.model.totals.serviceNotRecorded, 1);
        assert.equal(first.range.model.totals.serviceLate, 1);
        const ranged = first.range.model.days
          .flatMap((day) => day.milestones.items)
          .find((row) => row.spaceId === lateRoom.id && row.occurrenceKey === late?.occurrenceKey);
        assert.equal(ranged?.expectedTimeLocal, "12:00");
      }
      const lateTiming = first.timing.find((row) => row.locationId === lateRoom.id && row.serviceDate === DAY);
      assert.equal(lateTiming?.cycleVersion, 4);
      assert.equal(lateTiming?.actual, "12:03");
      assert.equal(lateTiming?.enteredLocal, "12:06");
      assert.equal(lateTiming?.locationLabel, "Front Park");
      assert.equal(first.roomTiming.some((row) => row.keyPointStableKey === "department_ready"), false);
      assert.equal(first.roomTiming.some((row) => row.locationId === null), false);
      assert.equal(second.timing.find((row) => row.locationId === lateRoom.id)?.actual, "12:03");
      assert.deepEqual(await counts(), before);

      if (process.env.TL02F_BROWSER_SEED === "1") {
        writeFileSync(
          "/tmp/tl02f-audit-browser.json",
          JSON.stringify({
            databaseName,
            managerEmail,
            evsEmail,
            staffEmail,
            password: PASSWORD,
            facilityId: facility.id,
            dietaryDepartmentId: dietary.id,
            evsDepartmentId: evs.id,
            lateSpaceId: lateRoom.id,
            correctedSpaceId: correctedRoom.id,
            missedSpaceId: missedRoom.id,
            serviceDate: DAY,
            priorDate: PRIOR,
          }),
        );
        facilityIds.length = 0;
      }
    } finally {
      for (const facilityId of facilityIds) await removeFacility(facilityId);
      await db.$disconnect();
    }
  },
);

test(
  "a department point, a moved room, a tied correction, and legacy Ready stay one result each",
  { skip },
  async () => {
    sameDisposableTarget();
    const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const suffix = randomBytes(4).toString("hex");
    const date = (key: string) => new Date(`${key}T00:00:00.000Z`);
    let facilityId = "";
    let organizationId = "";
    try {
      const organization = await db.organization.create({
        data: { name: `TL-02F Scope ${suffix}`, organizationType: "LONG_TERM_CARE" },
        select: { id: true },
      });
      organizationId = organization.id;
      const facility = await db.facility.create({
        data: { organizationId, displayName: `TL-02F Scope ${suffix}`, timezone: "America/New_York", onboardingCompletedAt: NOW },
        select: { id: true },
      });
      facilityId = facility.id;
      const department = await db.department.create({
        data: { facilityId, key: "DIETARY", name: "Food and Nutrition", isActive: true },
        select: { id: true },
      });
      const unit = await db.unit.create({
        data: { facilityId, name: "Neighborhood", unitType: "RESIDENT_AREA" },
        select: { id: true },
      });
      const roomC = await db.unitSpace.create({
        data: { facilityId, unitId: unit.id, name: "2C", spaceType: "PATIENT_ROOM" },
        select: { id: true },
      });
      const roomD = await db.unitSpace.create({
        data: { facilityId, unitId: unit.id, name: "2D", spaceType: "PATIENT_ROOM" },
        select: { id: true },
      });
      await db.unitSpaceResponsibility.createMany({
        data: [roomC, roomD].map((room) => ({ spaceId: room.id, departmentId: department.id })),
      });

      async function cycle(input: {
        stableKey: string;
        label: string;
        version: number;
        status: "PUBLISHED" | "RETIRED";
        grain: "DEPARTMENT" | "LOCATION";
        nodeKind?: "KEY_TIME" | "PERIOD";
        dueLocal?: string;
        spaceIds?: string[];
        milestones?: Array<"READY" | "SERVICE_STARTED">;
        mealType?: "LUNCH";
      }) {
        const row = await db.departmentOperationalCycle.create({
          data: {
            facilityId,
            departmentId: department.id,
            stableKey: input.stableKey,
            version: input.version,
            label: input.label,
            cycleType: "SERVICE",
            nodeKind: input.nodeKind ?? "KEY_TIME",
            occurrenceTracking: "REQUIRED",
            keyPointGrain: input.grain,
            mealType: input.mealType ?? null,
            startLocal: input.nodeKind === "PERIOD" ? "11:30" : null,
            endLocal: input.nodeKind === "PERIOD" ? "13:00" : null,
            applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
            effectiveFrom: date("2026-12-01"),
            effectiveTo: input.status === "RETIRED" ? date(DAY) : null,
            status: input.status,
            publishedAt: NOW,
            retiredAt: input.status === "RETIRED" ? NOW : null,
            locationMode: "ALL_DEPARTMENT_UNITS",
            expectedMilestones: input.milestones ?? [],
          },
          select: { id: true },
        });
        if (input.dueLocal) {
          await db.departmentOperationalCycleKeyTimeGroup.create({
            data: {
              cycleId: row.id,
              dueLocal: input.dueLocal,
              ...(input.spaceIds && input.spaceIds.length > 0
                ? { rooms: { create: input.spaceIds.map((spaceId) => ({ cycleId: row.id, spaceId })) } }
                : {}),
            },
          });
        }
        return row.id;
      }

      const departmentPoint = await cycle({
        stableKey: "department_ready",
        label: "Department ready",
        version: 1,
        status: "PUBLISHED",
        grain: "DEPARTMENT",
        dueLocal: "12:00",
      });
      const published = await loadPublishedCyclesForDate(facilityId, department.id, DAY, db, { includeKeyTimes: true });
      assert.deepEqual(planKeyTimeDayExpectations({ cycles: published.filter((row) => row.id === departmentPoint) }), []);
      await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId,
          departmentId: department.id,
          serviceDate: date(DAY),
          cycleId: departmentPoint,
          cycleStableKey: "department_ready",
          cycleVersion: 1,
          spaceId: null,
          actualLocal: "12:03",
          recordedAt: new Date("2026-12-14T17:06:00.000Z"),
        },
      });

      const earlier = await cycle({
        stableKey: "lunch_service_started",
        label: "Lunch",
        version: 3,
        status: "RETIRED",
        grain: "LOCATION",
        dueLocal: "12:00",
        spaceIds: [roomC.id],
      });
      const moved = await cycle({
        stableKey: "lunch_service_started",
        label: "Lunch",
        version: 4,
        status: "PUBLISHED",
        grain: "LOCATION",
        dueLocal: "12:00",
        spaceIds: [roomD.id],
      });
      const movedGroup = await db.departmentOperationalCycleKeyTimeGroup.findFirstOrThrow({
        where: { cycleId: moved },
        select: { id: true },
      });
      const earlierGroup = await db.departmentOperationalCycleKeyTimeGroup.findFirstOrThrow({
        where: { cycleId: earlier },
        select: { id: true },
      });
      await db.operationalCycleKeyTimeDayExpectation.create({
        data: {
          facilityId, departmentId: department.id, serviceDate: date(DAY), cycleId: earlier,
          cycleStableKey: "lunch_service_started", cycleVersion: 3, cycleLabel: "Lunch", displayPath: "Lunch",
          keyTimeGroupId: earlierGroup.id, spaceId: roomC.id, configuredDueLocal: "12:00",
        },
      });
      await db.operationalCycleKeyTimeDayExpectation.create({
        data: {
          facilityId, departmentId: department.id, serviceDate: date(DAY), cycleId: moved,
          cycleStableKey: "lunch_service_started", cycleVersion: 4, cycleLabel: "Lunch", displayPath: "Lunch",
          keyTimeGroupId: movedGroup.id, spaceId: roomD.id, configuredDueLocal: "12:00",
        },
      });
      await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId, departmentId: department.id, serviceDate: date(DAY), cycleId: earlier,
          cycleStableKey: "lunch_service_started", cycleVersion: 3, spaceId: roomC.id,
          actualLocal: "12:03", recordedAt: new Date("2026-12-14T17:03:00.000Z"),
        },
      });

      const side = await cycle({
        stableKey: "second_side",
        label: "Second side",
        version: 1,
        status: "PUBLISHED",
        grain: "LOCATION",
        dueLocal: "12:00",
        spaceIds: [roomC.id],
      });
      const sideGroup = await db.departmentOperationalCycleKeyTimeGroup.findFirstOrThrow({
        where: { cycleId: side },
        select: { id: true },
      });
      await db.operationalCycleKeyTimeDayExpectation.create({
        data: {
          facilityId, departmentId: department.id, serviceDate: date(DAY), cycleId: side,
          cycleStableKey: "second_side", cycleVersion: 1, cycleLabel: "Second side", displayPath: "Second side",
          keyTimeGroupId: sideGroup.id, spaceId: roomC.id, configuredDueLocal: "12:00",
        },
      });
      const tiedAt = new Date("2026-12-14T17:06:00.000Z");
      const original = await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId, departmentId: department.id, serviceDate: date(DAY), cycleId: side,
          cycleStableKey: "second_side", cycleVersion: 1, spaceId: roomC.id,
          actualLocal: "12:10", recordedAt: tiedAt,
        },
        select: { id: true },
      });
      await db.operationalCycleKeyPointActual.create({
        data: {
          facilityId, departmentId: department.id, serviceDate: date(DAY), cycleId: side,
          cycleStableKey: "second_side", cycleVersion: 1, spaceId: roomC.id,
          actualLocal: "12:00", recordedAt: tiedAt, correctsActualId: original.id,
          correctionReason: "The service minute was noon",
        },
      });

      await cycle({
        stableKey: "lunch",
        label: "Lunch",
        version: 1,
        status: "PUBLISHED",
        grain: "LOCATION",
        nodeKind: "PERIOD",
        mealType: "LUNCH",
        milestones: ["READY", "SERVICE_STARTED"],
      });

      async function ownerCounts() {
        const [expectations, actuals, cycles] = await Promise.all([
          db.operationalCycleKeyTimeDayExpectation.count({ where: { facilityId } }),
          db.operationalCycleKeyPointActual.count({ where: { facilityId } }),
          db.departmentOperationalCycle.count({ where: { facilityId } }),
        ]);
        return { expectations, actuals, cycles };
      }
      const before = await ownerCounts();
      const loaded = await loadOperationalReviewDay({
        client: db, facilityId, serviceDate: DAY, departmentId: department.id, now: NOW,
      });
      const ranged = await loadOperationalReviewRange({
        client: db, facilityId, startServiceDate: PRIOR, endServiceDate: DAY, departmentId: department.id, now: NOW,
      });
      assert.equal(ranged.ok, true);
      if (!ranged.ok) return;
      const day = presentOperationalReviewDay(loaded.model, { todayKey: "2026-12-16" });
      const roomDay = presentOperationalReviewDay(loaded.model, { spaceId: roomC.id, todayKey: "2026-12-16" });
      const roomRange = presentOperationalReviewRange(ranged.model, { spaceId: roomC.id });
      const labels = loaded.model.milestones.items.map((row) => `${row.kind}:${row.cycleStableKey}:${row.spaceId ?? ""}`);
      assert.equal(labels.filter((label) => label.startsWith("KEY_TIME:department_ready:")).length, 1);
      assert.equal(labels.includes("SERVERY_READY:lunch:"), true);
      assert.equal(labels.some((label) => label.startsWith("MEAL_SERVICE_STARTED:")), false);
      const departmentRow = loaded.model.milestones.items.find((row) => row.cycleStableKey === "department_ready");
      assert.equal(departmentRow?.expectedTimeLocal, "12:00");
      assert.equal(departmentRow?.occurrenceKey ?? null, null);
      assert.equal(
        day.service.cycles.find((item) => item.stableKey === "department_ready")?.milestones[0]?.varianceLabel,
        "3 min late",
      );
      const kept = loaded.model.milestones.items.find((row) => row.spaceId === roomC.id && row.cycleStableKey === "lunch_service_started");
      const successor = loaded.model.milestones.items.find((row) => row.spaceId === roomD.id);
      assert.equal(kept?.occurrenceKey ?? null, null);
      assert.equal(Boolean(kept?.actualOccurredAt), true);
      assert.equal(successor?.actualOccurredAt ?? null, null);
      assert.equal(successor?.required, true);
      const sideRow = day.service.cycles.flatMap((item) => item.milestones).find((row) => row.spaceId === roomC.id && row.occurrenceKey);
      assert.equal(sideRow?.actualTimeLabel, "12:00 PM");
      assert.equal(sideRow?.varianceLabel, "On time");
      const roomLate = (view: { summaryItems: Array<{ id: string }> }) => view.summaryItems.some((item) => item.id === "service-late");
      assert.equal(roomLate(roomDay), false);
      assert.equal(roomLate(roomRange), false);
      assert.deepEqual(await ownerCounts(), before);
      const again = await loadOperationalReviewDay({
        client: db, facilityId, serviceDate: DAY, departmentId: department.id, now: NOW,
      });
      assert.equal(again.model.milestones.items.length, loaded.model.milestones.items.length);
      assert.deepEqual(await ownerCounts(), before);
    } finally {
      if (facilityId) {
        await db.operationalCycleKeyPointActual.deleteMany({ where: { facilityId } });
        await db.operationalCycleTimingAdjustment.deleteMany({ where: { facilityId } });
        await db.operationalCycleKeyTimeDayExpectation.deleteMany({ where: { facilityId } });
        await db.departmentOperationalCycle.deleteMany({ where: { facilityId } });
        await db.unitSpace.deleteMany({ where: { facilityId } });
        await db.unit.deleteMany({ where: { facilityId } });
        await db.department.deleteMany({ where: { facilityId } });
        await db.facility.delete({ where: { id: facilityId } });
      }
      if (organizationId) await db.organization.delete({ where: { id: organizationId } }).catch(() => undefined);
      await db.$disconnect();
    }
  },
);
