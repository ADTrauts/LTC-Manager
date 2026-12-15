/**
 * One Coverage need, and an explicit cycle's rooms, agree in the database.
 * Opt in via VERIFY_DATABASE_URL (a disposable migrated database).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { PrismaClient, RoleKey } from "@prisma/client";

import { facilityLocalDateToServiceDate, parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";
import { loadPlanningCoverageDay } from "@/lib/scheduling/coverage-expectations/load-planning-day";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

import { loadCoverageSlotSnapshot } from "./observe";

const databaseUrl = process.env.VERIFY_DATABASE_URL;
if (databaseUrl) assertDisposableDatabaseUrl(databaseUrl);
const skip = databaseUrl ? false : "set VERIFY_DATABASE_URL to a disposable migrated database to run these";

test("overlapping requirements and an explicit Lunch room stay one snapshot", { skip }, async () => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const zone = "America/New_York";
  const serviceDateKey = "2026-12-14";
  const serviceDate = facilityLocalDateToServiceDate(serviceDateKey);
  const during = parseFacilityLocalScheduledStartOnDate("12:00", serviceDateKey, zone)!;
  const ends = parseFacilityLocalScheduledStartOnDate("14:00", serviceDateKey, zone)!;
  const userIds: string[] = [];
  try {
    for (const key of Object.values(RoleKey)) {
      await db.role.upsert({ where: { key }, create: { key, name: key }, update: { isActive: true } });
    }
    const staffRole = await db.role.findUniqueOrThrow({ where: { key: RoleKey.STAFF } });
    const org = await db.organization.create({ data: { name: `Grain ${suffix}` } });
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: `Grain ${suffix}`, timezone: zone },
    });
    const dietary = await db.department.create({
      data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition" },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `Neighborhood ${suffix}`, unitType: "RESIDENT_AREA", hierarchyRole: "NEIGHBORHOOD" },
    });
    const roomC = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `2C ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    const roomD = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `2D ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    await db.unitSpaceResponsibility.create({ data: { spaceId: roomC.id, departmentId: dietary.id } });
    await db.unitSpaceResponsibility.create({ data: { spaceId: roomD.id, departmentId: dietary.id } });
    await db.departmentOperationalCycle.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        stableKey: "lunch",
        label: "Lunch",
        cycleType: "SERVICE",
        startLocal: "11:00",
        endLocal: "13:00",
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: facilityLocalDateToServiceDate("2026-01-01"),
        status: "PUBLISHED",
        locationMode: "EXPLICIT_UNITS",
        locations: { create: [{ spaceId: roomC.id }] },
      },
    });
    const template = await db.operationalAssignmentTemplate.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        stableKey: `grain-${suffix}`,
        name: "Lunch coverage",
        status: "PUBLISHED",
        isActive: true,
        items: {
          create: [
            {
              roleKey: "SERVER",
              roleLabel: "Server",
              requiredCount: 1,
              spaceId: roomC.id,
              sortOrder: 0,
              applicableOperationalCycleStableKeys: ["lunch"],
            },
            {
              roleKey: "SERVER",
              roleLabel: "Server",
              requiredCount: 2,
              spaceId: roomC.id,
              sortOrder: 1,
              applicableOperationalCycleStableKeys: ["lunch"],
            },
            {
              roleKey: "SERVER",
              roleLabel: "Server",
              requiredCount: 1,
              unitId: unit.id,
              sortOrder: 2,
              applicableOperationalCycleStableKeys: ["lunch"],
            },
          ],
        },
      },
    });
    const plan = await db.operationalAssignmentPlan.create({
      data: { facilityId: facility.id, departmentId: dietary.id, serviceDate, status: "CONFIRMED" },
    });
    const user = await db.user.create({
      data: {
        email: `grain-${suffix}@example.test`,
        displayName: "Server A",
        facilityId: facility.id,
        roleId: staffRole.id,
        passwordHash: "hash",
        emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    userIds.push(user.id);
    const access = await db.userFacilityAccess.create({
      data: { userId: user.id, facilityId: facility.id, isActive: true },
    });
    await db.userFacilityRolePeriod.create({
      data: { userFacilityAccessId: access.id, roleKey: RoleKey.STAFF, startsAt: new Date("2026-01-01T00:00:00.000Z") },
    });
    const employee = await db.employee.create({
      data: {
        facilityId: facility.id,
        userId: user.id,
        firstName: "Server",
        lastName: "A",
        roleType: RoleKey.STAFF,
        primaryDepartmentId: dietary.id,
      },
    });
    const assignment = await db.operationalAssignment.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        planId: plan.id,
        employeeId: employee.id,
        serviceDate,
        roleKey: "SERVER",
        roleLabel: "Server",
        status: "ACTIVE",
        unitId: unit.id,
        startsAt: during,
        endsAt: ends,
      },
    });
    await db.operationalAssignmentLocation.create({
      data: { assignmentId: assignment.id, unitSpaceId: roomC.id, unitId: unit.id, labelSnapshot: "2C" },
    });

    const scope = { facilityId: facility.id, departmentId: dietary.id, serviceDateKey };
    const beforeEpisodes = await db.coverageEpisode.count({ where: { facilityId: facility.id } });
    const snapshot = await loadCoverageSlotSnapshot(db, scope);
    const planning = await loadPlanningCoverageDay(db, scope);
    const afterEpisodes = await db.coverageEpisode.count({ where: { facilityId: facility.id } });
    const observed = [...snapshot.values()];
    const plannedRooms = planning.locations.filter((location) => location.expectations.length).map((location) => location.space.id);
    assert.deepEqual(observed.map((row) => row.spaceId), [roomC.id]);
    assert.deepEqual(plannedRooms, [roomC.id]);
    assert.equal(observed.length, 1);
    assert.equal(observed[0]?.state, "AT_RISK");
    assert.equal(observed[0]?.sourceItemIds.length, 3);
    assert.equal(afterEpisodes, beforeEpisodes);
    assert.ok(template.id);
  } finally {
    const facilities = await db.facility.findMany({
      where: { displayName: `Grain ${suffix}` },
      select: { id: true },
    });
    const facilityIds = facilities.map((row) => row.id);
    await db.coverageEpisodeTransition.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.coverageEpisode.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.operationalAssignmentLocation.deleteMany({ where: { assignment: { facilityId: { in: facilityIds } } } });
    await db.operationalAssignment.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.operationalAssignmentPlan.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.operationalAssignmentTemplate.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.departmentOperationalCycle.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.unitSpaceResponsibility.deleteMany({ where: { space: { facilityId: { in: facilityIds } } } });
    await db.unitSpace.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.unit.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.employee.deleteMany({ where: { facilityId: { in: facilityIds } } });
    if (userIds.length > 0) {
      await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { userId: { in: userIds } } } });
      await db.userFacilityAccess.deleteMany({ where: { userId: { in: userIds } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await db.department.deleteMany({ where: { facilityId: { in: facilityIds } } });
    await db.facility.deleteMany({ where: { id: { in: facilityIds } } });
    await db.organization.deleteMany({ where: { name: `Grain ${suffix}` } });
    await db.$disconnect();
  }
});
