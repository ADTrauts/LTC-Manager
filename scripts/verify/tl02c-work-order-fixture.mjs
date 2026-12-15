/**
 * Signed-in Work Order check for TL-02C. Disposable VERIFY_DATABASE_URL only.
 * One assigned cooler repair. Hold, resume, reassignment, and closeout stay in the browser.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

import { assertDisposableDatabaseUrl } from "./lib/database-target.mjs";
import { activateFixtureAccount, linkFixtureAccount } from "./fixture-account.mjs";

const PASSWORD = process.env.TL02C_FIXTURE_PASSWORD;
if (!PASSWORD) {
  console.error("TL02C_FIXTURE_PASSWORD is required");
  process.exit(1);
}
const url = process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL;
const target = assertDisposableDatabaseUrl(url);
const outPath = process.env.TL02C_FIXTURE_PATH;
if (!outPath) {
  console.error("TL02C_FIXTURE_PATH is required");
  process.exit(1);
}

const db = new PrismaClient({ datasources: { db: { url } } });
const dueAt = new Date(Date.now() - 60_000);
const suffix = randomBytes(3).toString("hex");

for (const key of ["SUPERVISOR", "STAFF"]) {
  await db.role.upsert({ where: { key }, update: { isActive: true }, create: { key, name: key } });
}

const organization = await db.organization.create({ data: { name: "TL02C Front Park" } });
const facility = await db.facility.create({
  data: {
    organizationId: organization.id,
    displayName: "TL02C Front Park",
    timezone: "America/New_York",
    onboardingCompletedAt: new Date(),
    onboardingCurrentStep: "complete",
  },
});
const plant = await db.department.create({
  data: { facilityId: facility.id, key: "PLANT", name: "Plant Operations", isActive: true, showInEmployeeApp: true },
});
const dietary = await db.department.create({
  data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition", isActive: true, showInEmployeeApp: true },
});
const unit = await db.unit.create({
  data: { facilityId: facility.id, name: "Front Park", unitType: "SERVERY", hierarchyRole: "NEIGHBORHOOD" },
});
const room = await db.unitSpace.create({
  data: { facilityId: facility.id, unitId: unit.id, name: "2C Front Park", spaceType: "SERVICE_AREA" },
});
await db.unitSpaceResponsibility.create({ data: { spaceId: room.id, departmentId: plant.id } });
await db.unitSpaceResponsibility.create({ data: { spaceId: room.id, departmentId: dietary.id } });
const cooler = await db.asset.create({
  data: {
    assetCode: `TL02C-COOLER-${suffix}`,
    name: "Front Park servery cooler",
    equipmentType: "REFRIGERATION",
    unitId: unit.id,
    spaceId: room.id,
    departmentId: plant.id,
    status: "OPERATIONAL",
  },
});

async function account({ email, displayName, roleKey, firstName, lastName, departmentId }) {
  const role = await db.role.findUniqueOrThrow({ where: { key: roleKey } });
  const user = await db.user.create({
    data: {
      email,
      displayName,
      facilityId: facility.id,
      roleId: role.id,
      primaryDepartmentId: departmentId,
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
      roleType: roleKey === "SUPERVISOR" ? "SUPERVISOR" : "STAFF",
      primaryDepartmentId: departmentId,
      primaryUnitId: unit.id,
    },
  });
  await linkFixtureAccount(db, user, employee, { facilityId: facility.id, roleKey });
  return { user, employee };
}

const supervisor = await account({
  email: `tl02c-supervisor-${suffix}@example.test`,
  displayName: "Plant Supervisor",
  roleKey: "SUPERVISOR",
  firstName: "Plant",
  lastName: "Supervisor",
  departmentId: plant.id,
});
const tech = await account({
  email: `tl02c-tech-${suffix}@example.test`,
  displayName: "Technician One",
  roleKey: "STAFF",
  firstName: "Technician",
  lastName: "One",
  departmentId: plant.id,
});
const other = await account({
  email: `tl02c-tech-two-${suffix}@example.test`,
  displayName: "Technician Two",
  roleKey: "STAFF",
  firstName: "Technician",
  lastName: "Two",
  departmentId: plant.id,
});
const requester = await account({
  email: `tl02c-dietary-${suffix}@example.test`,
  displayName: "Dietary Requester",
  roleKey: "STAFF",
  firstName: "Dietary",
  lastName: "Requester",
  departmentId: dietary.id,
});

const repair = await db.repair.create({
  data: {
    repairCode: `R-TL02C-${suffix}`,
    title: "Repair cooler",
    description: "Front Park servery cooler",
    unitId: unit.id,
    spaceId: room.id,
    assetId: cooler.id,
    status: "ASSIGNED",
    priority: "MEDIUM",
    dueAt,
    assignedEmployeeId: tech.employee.id,
    responsibleDepartmentId: plant.id,
    requestingDepartmentId: dietary.id,
  },
});

writeFileSync(
  outPath,
  JSON.stringify(
    {
      database: target.databaseName,
      facilityId: facility.id,
      plantDepartmentId: plant.id,
      dietaryDepartmentId: dietary.id,
      unitId: unit.id,
      assetId: cooler.id,
      repairId: repair.id,
      dueAt: dueAt.toISOString(),
      users: {
        supervisor: supervisor.user.email,
        tech: tech.user.email,
        other: other.user.email,
        requester: requester.user.email,
      },
      otherEmployeeId: other.employee.id,
    },
    null,
    2,
  ),
);
console.log(`tl02c fixture: ${target.databaseName} repair ${repair.id}`);
await db.$disconnect();
