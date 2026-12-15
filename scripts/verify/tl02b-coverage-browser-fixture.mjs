/**
 * Signed-in Coverage check for TL-02B. Disposable VERIFY_DATABASE_URL only.
 * Seeds the facility, the need, and A's assignment. The call-off and replacement
 * stay for the signed-in session.
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { writeFileSync } from "node:fs";

import { assertDisposableDatabaseUrl } from "./lib/database-target.mjs";
import { activateFixtureAccount, linkFixtureAccount } from "./fixture-account.mjs";

const PASSWORD = process.env.TL02B_FIXTURE_PASSWORD;
if (!PASSWORD) {
  console.error("TL02B_FIXTURE_PASSWORD is required");
  process.exit(1);
}
const url = process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL;
const target = assertDisposableDatabaseUrl(url);

const { getFacilityServiceDate, toServiceDateKey } = await import("../../src/lib/operational-time/service-date.ts");

const db = new PrismaClient({ datasources: { db: { url } } });
const zone = "America/New_York";
const serviceDate = getFacilityServiceDate(zone);
const serviceDateKey = toServiceDateKey(serviceDate);

for (const key of ["SUPERVISOR", "STAFF"]) {
  await db.role.upsert({ where: { key }, update: { isActive: true }, create: { key, name: key } });
}

const organization = await db.organization.create({ data: { name: "TL02B Coverage" } });
const facility = await db.facility.create({
  data: {
    organizationId: organization.id,
    displayName: "TL02B Front Park",
    timezone: zone,
    onboardingCompletedAt: new Date(),
    onboardingCurrentStep: "complete",
  },
});
const department = await db.department.create({
  data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition", showInEmployeeApp: true },
});
const floor = await db.unit.create({
  data: { facilityId: facility.id, name: "Floor 2", unitType: "OTHER", hierarchyRole: "FLOOR" },
});
const neighborhood = await db.unit.create({
  data: {
    facilityId: facility.id,
    name: "Front Park",
    unitType: "SERVERY",
    hierarchyRole: "NEIGHBORHOOD",
    parentUnitId: floor.id,
  },
});
async function room(name) {
  const space = await db.unitSpace.create({
    data: { facilityId: facility.id, unitId: neighborhood.id, name, spaceType: "SERVICE_AREA" },
  });
  await db.unitSpaceResponsibility.create({ data: { departmentId: department.id, spaceId: space.id } });
  return space;
}
const roomC = await room("2C Front Park");
const roomD = await room("2D Garden");
const cycle = await db.departmentOperationalCycle.create({
  data: {
    facilityId: facility.id,
    departmentId: department.id,
    stableKey: "tl02b-service",
    label: "Service",
    nodeKind: "PERIOD",
    cycleType: "SERVICE",
    status: "PUBLISHED",
    publishedAt: new Date("2026-01-01T00:00:00Z"),
    effectiveFrom: new Date("2026-01-01T00:00:00Z"),
    startLocal: "00:00",
    endLocal: "23:59",
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    locationMode: "EXPLICIT_UNITS",
    locations: { create: [{ spaceId: roomC.id }, { spaceId: roomD.id }] },
  },
});
await db.operationalAssignmentTemplate.create({
  data: {
    facilityId: facility.id,
    departmentId: department.id,
    stableKey: "tl02b-server",
    name: "Front Park server",
    status: "PUBLISHED",
    publishedAt: new Date("2026-01-01T00:00:00Z"),
    effectiveFrom: new Date("2026-01-01T00:00:00Z"),
    items: {
      create: [
        {
          roleKey: "SERVER",
          roleLabel: "Server",
          requiredCount: 1,
          spaceId: roomC.id,
          applicableOperationalCycleStableKeys: [cycle.stableKey],
        },
        {
          roleKey: "SERVER",
          roleLabel: "Server",
          requiredCount: 1,
          spaceId: roomD.id,
          applicableOperationalCycleStableKeys: [cycle.stableKey],
        },
      ],
    },
  },
});
const plan = await db.operationalAssignmentPlan.create({
  data: { facilityId: facility.id, departmentId: department.id, serviceDate, status: "CONFIRMED" },
});

async function account({ email, displayName, roleKey, firstName, lastName, roleType }) {
  const role = await db.role.findUniqueOrThrow({ where: { key: roleKey } });
  const user = await db.user.create({
    data: {
      email,
      displayName,
      facilityId: facility.id,
      roleId: role.id,
      primaryDepartmentId: department.id,
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      isActive: true,
    },
  });
  await activateFixtureAccount(db, user, { facilityId: facility.id, roleKey });
  const employee = await db.employee.create({
    data: {
      facilityId: facility.id,
      firstName,
      lastName,
      status: "ACTIVE",
      roleType,
      primaryDepartmentId: department.id,
      primaryUnitId: neighborhood.id,
    },
  });
  await linkFixtureAccount(db, user, employee, { facilityId: facility.id, roleKey });
  await db.employeeOperationalRoleQualification.create({
    data: { facilityId: facility.id, employeeId: employee.id, departmentId: department.id, roleKey: "SERVER" },
  });
  return { user, employee };
}

const supervisor = await account({
  email: "tl02b-supervisor@example.test",
  displayName: "Coverage Supervisor",
  roleKey: "SUPERVISOR",
  firstName: "Coverage",
  lastName: "Supervisor",
  roleType: "SUPERVISOR",
});
const personA = await account({
  email: "tl02b-a@example.test",
  displayName: "Server A",
  roleKey: "STAFF",
  firstName: "Server",
  lastName: "A",
  roleType: "STAFF",
});
const personB = await account({
  email: "tl02b-b@example.test",
  displayName: "Server B",
  roleKey: "STAFF",
  firstName: "Server",
  lastName: "B",
  roleType: "STAFF",
});
const personD = await account({
  email: "tl02b-d@example.test",
  displayName: "Server D",
  roleKey: "STAFF",
  firstName: "Server",
  lastName: "D",
  roleType: "STAFF",
});

async function assign(employeeId, spaceId) {
  return db.operationalAssignment.create({
    data: {
      facilityId: facility.id,
      departmentId: department.id,
      planId: plan.id,
      employeeId,
      serviceDate,
      roleKey: "SERVER",
      roleLabel: "Server",
      status: "ACTIVE",
      unitId: neighborhood.id,
      locations: { create: { unitSpaceId: spaceId, unitId: neighborhood.id, labelSnapshot: "seeded" } },
    },
  });
}

const assignmentA = await assign(personA.employee.id, roomC.id);
const assignmentD = await assign(personD.employee.id, roomD.id);
await db.scheduleEntry.create({
  data: {
    employeeId: personA.employee.id,
    departmentId: department.id,
    date: serviceDate,
    shift: "FULL_DAY",
    plannedStart: "07:00",
    plannedEnd: "15:00",
  },
});
const team = await db.departmentTeam.create({
  data: {
    facilityId: facility.id,
    departmentId: department.id,
    displayName: "2C team",
    roomMemberships: { create: [{ spaceId: roomC.id }] },
  },
});
await db.employeeTeamMembership.create({ data: { employeeId: supervisor.employee.id, teamId: team.id } });

const manifest = {
  databaseName: target.databaseName,
  serviceDateKey,
  facilityId: facility.id,
  departmentId: department.id,
  neighborhoodId: neighborhood.id,
  roomCId: roomC.id,
  roomDId: roomD.id,
  assignmentAId: assignmentA.id,
  assignmentDId: assignmentD.id,
  teamId: team.id,
  password: PASSWORD,
  accounts: {
    supervisor: "tl02b-supervisor@example.test",
    a: "tl02b-a@example.test",
    b: "tl02b-b@example.test",
    d: "tl02b-d@example.test",
  },
};
writeFileSync("tmp/tl02b-coverage-manifest.json", JSON.stringify(manifest, null, 2));
console.log(`tl02b fixture: ${target.databaseName} service ${serviceDateKey} room ${roomC.id}`);
await db.$disconnect();
