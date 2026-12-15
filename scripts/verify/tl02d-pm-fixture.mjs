/**
 * Signed-in Preventive Maintenance check for TL-02D. Disposable VERIFY_DATABASE_URL only.
 * Seed creates the cooler obligation. `replace` cancels that Work Order and generates the next one
 * through the existing owners. Closeout and skip stay in the browser.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

import { assertDisposableDatabaseUrl } from "./lib/database-target.mjs";
import { activateFixtureAccount, linkFixtureAccount } from "./fixture-account.mjs";

const PASSWORD = process.env.TL02D_FIXTURE_PASSWORD;
if (!PASSWORD) {
  console.error("TL02D_FIXTURE_PASSWORD is required");
  process.exit(1);
}
const url = process.env.VERIFY_DATABASE_URL;
const target = assertDisposableDatabaseUrl(url);
if (process.env.DATABASE_URL !== url || process.env.DIRECT_URL !== url) {
  console.error("DATABASE_URL and DIRECT_URL must name the same disposable database");
  process.exit(1);
}
const outPath = process.env.TL02D_FIXTURE_PATH;
if (!outPath) {
  console.error("TL02D_FIXTURE_PATH is required");
  process.exit(1);
}

const db = new PrismaClient({ datasources: { db: { url } } });
const mode = process.argv[2] ?? "seed";

if (mode === "replace") {
  const fixture = JSON.parse(readFileSync(outPath, "utf8"));
  const { updateWorkOrderStatus } = await import("../../src/lib/asset-operations/work-order-service.ts");
  const { createPreventiveWorkOrderForOccurrence } = await import("../../src/lib/preventive-maintenance/work-order-create.ts");
  const supervisor = await db.user.findUniqueOrThrow({
    where: { email: fixture.users.supervisor },
    include: { role: true },
  });
  const session = {
    uid: supervisor.id,
    authKind: "user",
    authMethod: "PASSWORD",
    scopeKind: "facility",
    role: "SUPERVISOR",
    name: supervisor.displayName,
    email: supervisor.email,
    facilityId: fixture.facilityId,
    primaryDepartmentId: fixture.plantDepartmentId,
    sessionVersion: supervisor.sessionVersion,
  };
  const now = new Date();
  await updateWorkOrderStatus(session, {
    facilityId: fixture.facilityId,
    departmentId: fixture.plantDepartmentId,
    repairId: fixture.repairId,
    toStatus: "CANCELLED",
    comment: "Cooler check needs a replacement Work Order",
    client: db,
    now,
  });
  const replacement = await createPreventiveWorkOrderForOccurrence({
    occurrenceId: fixture.occurrenceId,
    client: db,
    now,
  });
  fixture.cancelledRepairId = fixture.repairId;
  fixture.repairId = replacement.repair.id;
  fixture.replacementCreated = replacement.created;
  writeFileSync(outPath, JSON.stringify(fixture, null, 2));
  console.log(`tl02d fixture: replaced ${fixture.cancelledRepairId} with ${fixture.repairId}`);
  await db.$disconnect();
} else if (mode === "seed") {
  const suffix = randomBytes(3).toString("hex");
  for (const key of ["SUPERVISOR", "STAFF"]) {
    await db.role.upsert({ where: { key }, update: { isActive: true }, create: { key, name: key } });
  }
  const organization = await db.organization.create({ data: { name: "TL02D Front Park" } });
  const facility = await db.facility.create({
    data: {
      organizationId: organization.id,
      displayName: "TL02D Front Park",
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
  const roomC = await db.unitSpace.create({
    data: { facilityId: facility.id, unitId: unit.id, name: "2C", spaceType: "SERVICE_AREA" },
  });
  const roomD = await db.unitSpace.create({
    data: { facilityId: facility.id, unitId: unit.id, name: "2D", spaceType: "SERVICE_AREA" },
  });
  await db.unitSpaceResponsibility.create({ data: { spaceId: roomC.id, departmentId: plant.id } });
  await db.unitSpaceResponsibility.create({ data: { spaceId: roomD.id, departmentId: plant.id } });
  const category = await db.maintenanceCategory.create({
    data: { facilityId: facility.id, key: `cooling-${suffix}`, label: "Cooling" },
  });
  const cooler = await db.asset.create({
    data: {
      assetCode: `TL02D-COOLER-${suffix}`,
      name: "Front Park cooler",
      equipmentType: "REFRIGERATION",
      unitId: unit.id,
      spaceId: roomD.id,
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
    email: `tl02d-supervisor-${suffix}@example.test`,
    displayName: "Plant Supervisor",
    roleKey: "SUPERVISOR",
    firstName: "Plant",
    lastName: "Supervisor",
    departmentId: plant.id,
  });
  const tech = await account({
    email: `tl02d-tech-${suffix}@example.test`,
    displayName: "Technician One",
    roleKey: "STAFF",
    firstName: "Technician",
    lastName: "One",
    departmentId: plant.id,
  });
  const dietaryUser = await account({
    email: `tl02d-dietary-${suffix}@example.test`,
    displayName: "Dietary Staff",
    roleKey: "STAFF",
    firstName: "Dietary",
    lastName: "Staff",
    departmentId: dietary.id,
  });

  const plan = await db.preventiveMaintenancePlan.create({
    data: { facilityId: facility.id, departmentId: plant.id, assetId: cooler.id, status: "PUBLISHED" },
  });
  const version = await db.preventiveMaintenancePlanVersion.create({
    data: {
      planId: plan.id,
      version: 1,
      status: "PUBLISHED",
      name: "Check cooler",
      intervalMonths: 1,
      anchorDate: new Date("2026-01-15T00:00:00.000Z"),
      effectiveDate: new Date("2026-01-01T00:00:00.000Z"),
      generationLeadDays: 7,
      maintenanceCategoryId: category.id,
      procedureVersionId: null,
    },
  });
  const occurrence = await db.preventiveMaintenanceOccurrence.create({
    data: {
      planId: plan.id,
      planVersionId: version.id,
      scheduledDate: new Date("2026-12-15T00:00:00.000Z"),
      status: "OPEN",
    },
  });
  const issue = await db.assetIssue.create({
    data: {
      issueCode: `AI-TL02D-${suffix}`,
      facilityId: facility.id,
      departmentId: plant.id,
      unitId: unit.id,
      spaceId: roomC.id,
      assetId: cooler.id,
      summary: "Cooler will not hold temperature",
      description: "Linked issue",
      status: "TRIAGED",
      observedAt: new Date(),
    },
  });
  const repair = await db.repair.create({
    data: {
      repairCode: `R-TL02D-${suffix}`,
      title: "Check cooler",
      description: "Preventive maintenance",
      unitId: unit.id,
      spaceId: roomC.id,
      assetId: cooler.id,
      issueId: issue.id,
      pmOccurrenceId: occurrence.id,
      workOrderKind: "PREVENTIVE",
      status: "ASSIGNED",
      priority: "MEDIUM",
      dueAt: new Date("2026-12-16T05:00:00.000Z"),
      assignedEmployeeId: tech.employee.id,
      responsibleDepartmentId: plant.id,
    },
  });
  const skipPlan = await db.preventiveMaintenancePlan.create({
    data: { facilityId: facility.id, departmentId: plant.id, assetId: cooler.id, status: "PUBLISHED" },
  });
  const skipVersion = await db.preventiveMaintenancePlanVersion.create({
    data: {
      planId: skipPlan.id,
      version: 1,
      status: "PUBLISHED",
      name: "Filter check",
      intervalMonths: 1,
      anchorDate: new Date("2026-01-10T00:00:00.000Z"),
      effectiveDate: new Date("2026-01-01T00:00:00.000Z"),
      generationLeadDays: 7,
      maintenanceCategoryId: category.id,
    },
  });
  const skipOccurrence = await db.preventiveMaintenanceOccurrence.create({
    data: {
      planId: skipPlan.id,
      planVersionId: skipVersion.id,
      scheduledDate: new Date("2026-11-10T00:00:00.000Z"),
      status: "OPEN",
    },
  });

  writeFileSync(
    outPath,
    JSON.stringify(
      {
        database: target.databaseName,
        facilityId: facility.id,
        plantDepartmentId: plant.id,
        unitId: unit.id,
        roomCId: roomC.id,
        roomDId: roomD.id,
        occurrenceId: occurrence.id,
        skipOccurrenceId: skipOccurrence.id,
        repairId: repair.id,
        users: {
          supervisor: supervisor.user.email,
          tech: tech.user.email,
          dietary: dietaryUser.user.email,
        },
        techEmployeeId: tech.employee.id,
      },
      null,
      2,
    ),
  );
  console.log(`tl02d fixture: ${target.databaseName} occurrence ${occurrence.id}`);
  await db.$disconnect();
} else {
  console.error("use seed or replace");
  process.exit(1);
}
