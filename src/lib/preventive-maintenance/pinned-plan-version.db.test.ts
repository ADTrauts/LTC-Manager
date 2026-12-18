/**
 * Real Preventive Maintenance selections on a fresh disposable database.
 * DATABASE_URL, DIRECT_URL, and VERIFY_DATABASE_URL must name that same database
 * before any fixture write. Reads must not change owner counts.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { PrismaClient, type RoleKey } from "@prisma/client";
import bcrypt from "bcryptjs";

import { hasAtLeastRole } from "@/lib/access";
import type { FacilitySession } from "@/lib/auth";
import { ensureUserFacilityAccessGrant } from "@/lib/facility-access/assert-user-facility-access";
import { presentPmRepairDetail } from "@/lib/preventive-maintenance/pm-context";
import { loadPmOccurrenceDetail, loadPmRunBoard } from "@/lib/preventive-maintenance/run-load";
import type { PmRunRowInput } from "@/lib/preventive-maintenance/run-board";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

const ZONE = "America/New_York";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const UNAVAILABLE = "Pinned check unavailable";
const PASSWORD = "PmPinBrief1!";

const databaseUrl = process.env.VERIFY_DATABASE_URL?.trim() || "";
const skip = databaseUrl
  ? false
  : "set VERIFY_DATABASE_URL to a disposable migrated database to run these";

function sameDisposableTarget() {
  const keys = ["DATABASE_URL", "DIRECT_URL", "VERIFY_DATABASE_URL"] as const;
  const targets = keys.map((key) => {
    const raw = process.env[key];
    const target = assertDisposableDatabaseUrl(raw);
    const url = new URL(raw!);
    return { key, ...target, port: url.port || "5432", schema: url.searchParams.get("schema") ?? "public" };
  });
  const [first] = targets;
  assert.ok(first);
  for (const target of targets) {
    assert.equal(target.databaseName, first.databaseName, `${target.key} names a different database`);
    assert.equal(target.host, first.host, `${target.key} names a different host`);
    assert.equal(target.port, first.port, `${target.key} names a different port`);
    assert.equal(target.schema, first.schema, `${target.key} names a different schema`);
  }
  return first.databaseName;
}

function session(input: {
  facilityId: string;
  userId: string;
  departmentId: string | null;
  role: "MANAGER" | "STAFF";
  email: string;
}): FacilitySession {
  return {
    uid: input.userId,
    authKind: "user",
    authMethod: "PASSWORD",
    scopeKind: "facility",
    role: input.role,
    name: input.email,
    email: input.email,
    facilityId: input.facilityId,
    primaryDepartmentId: input.departmentId,
    sessionVersion: 1,
  } as FacilitySession;
}

function storedRows(grouped: { [key: string]: unknown }): PmRunRowInput[] {
  return Object.values(grouped).filter(Array.isArray).flat().filter((row) => row.occurrenceId);
}

const repairVersionSelect = {
  id: true,
  planId: true,
  status: true,
  name: true,
  maintenanceCategory: { select: { label: true } },
  procedureVersion: {
    select: { version: true, title: true, article: { select: { title: true } } },
  },
  recordRequirements: {
    select: { templateName: true },
    orderBy: { sortOrder: "asc" as const },
  },
};

test("stored plan version reads keep the check and write nothing", { skip }, async () => {
  sameDisposableTarget();
  assert.equal(process.env.SCHEDULED_EVALUATION_ENABLED ?? "false", "false");
  assert.equal(process.env.WEB_PUSH_SENDING_ENABLED ?? "false", "false");
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const facilityName = `Front Park ${suffix}`;
  const userIds: string[] = [];
  let otherOrgId: string | null = null;
  let otherUserId: string | null = null;
  try {
    for (const key of ["MANAGER", "STAFF"] as const) {
      await db.role.upsert({ where: { key }, create: { key, name: key }, update: { isActive: true } });
    }
    const managerRole = await db.role.findUniqueOrThrow({ where: { key: "MANAGER" } });
    const staffRole = await db.role.findUniqueOrThrow({ where: { key: "STAFF" } });
    const org = await db.organization.create({ data: { name: `PM pin ${suffix}` } });
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: facilityName, timezone: ZONE },
    });
    const plant = await db.department.create({
      data: { facilityId: facility.id, key: "PLANT", name: "Plant Operations", isActive: true, showInEmployeeApp: true },
    });
    const dietary = await db.department.create({
      data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition", isActive: true, showInEmployeeApp: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `North ${suffix}`, unitType: "RESIDENT_AREA", hierarchyRole: "NEIGHBORHOOD" },
    });
    const room = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: "Front Park", spaceType: "PATIENT_ROOM" },
    });
    await db.unitSpaceResponsibility.createMany({
      data: [plant.id, dietary.id].map((departmentId) => ({ spaceId: room.id, departmentId })),
    });
    const cooler = await db.asset.create({
      data: {
        assetCode: `COOLER-${suffix}`,
        name: "Cooler",
        equipmentType: "REFRIGERATION",
        unitId: unit.id,
        spaceId: room.id,
        departmentId: plant.id,
        status: "OPERATIONAL",
      },
    });
    const cooling = await db.maintenanceCategory.create({
      data: { facilityId: facility.id, key: `cooling-${suffix}`, label: "Cooling" },
    });
    const secret = await db.maintenanceCategory.create({
      data: { facilityId: facility.id, key: `secret-${suffix}`, label: "Secret category" },
    });
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    async function account(email: string, roleId: string, roleKey: RoleKey, departmentId: string) {
      const user = await db.user.create({
        data: {
          email,
          displayName: email,
          passwordHash,
          facilityId: facility.id,
          roleId,
          primaryDepartmentId: departmentId,
          emailVerifiedAt: NOW,
          isActive: true,
        },
        select: { id: true },
      });
      userIds.push(user.id);
      await ensureUserFacilityAccessGrant(db, { userId: user.id, facilityId: facility.id, roleKey });
      const employee = await db.employee.create({
        data: {
          facilityId: facility.id,
          firstName: "Front",
          lastName: roleKey,
          userId: user.id,
          primaryDepartmentId: departmentId,
          roleType: roleKey,
          status: "ACTIVE",
        },
        select: { id: true },
      });
      await db.employeeDepartment.create({
        data: { employeeId: employee.id, departmentId, roleType: roleKey },
      });
      return user.id;
    }

    const plantEmail = `pm-pin-plant-${suffix}@example.invalid`;
    const dietaryEmail = `pm-pin-dietary-${suffix}@example.invalid`;
    const staffEmail = `pm-pin-staff-${suffix}@example.invalid`;
    const plantUserId = await account(plantEmail, managerRole.id, "MANAGER", plant.id);
    const plantEmployee = await db.employee.findFirstOrThrow({ where: { userId: plantUserId }, select: { id: true } });
    const dietaryUserId = await account(dietaryEmail, managerRole.id, "MANAGER", dietary.id);
    const staffUserId = await account(staffEmail, staffRole.id, "STAFF", plant.id);
    const manager = session({
      facilityId: facility.id,
      userId: plantUserId,
      departmentId: plant.id,
      role: "MANAGER",
      email: plantEmail,
    });
    const requester = session({
      facilityId: facility.id,
      userId: dietaryUserId,
      departmentId: dietary.id,
      role: "MANAGER",
      email: dietaryEmail,
    });
    const staff = session({
      facilityId: facility.id,
      userId: staffUserId,
      departmentId: plant.id,
      role: "STAFF",
      email: staffEmail,
    });

    const plan = await db.preventiveMaintenancePlan.create({
      data: { facilityId: facility.id, departmentId: plant.id, assetId: cooler.id, status: "PUBLISHED" },
    });
    const pinned = await db.preventiveMaintenancePlanVersion.create({
      data: {
        planId: plan.id,
        version: 1,
        status: "SUPERSEDED",
        name: "Inspect cooler motor",
        intervalMonths: 1,
        anchorDate: new Date("2026-12-14T00:00:00.000Z"),
        effectiveDate: new Date("2026-11-01T00:00:00.000Z"),
        generationLeadDays: 2,
        maintenanceCategoryId: cooling.id,
        recordRequirements: { create: [{ templateName: "Checklist motor", sortOrder: 0 }] },
      },
    });
    await db.preventiveMaintenancePlanVersion.create({
      data: {
        planId: plan.id,
        version: 2,
        status: "PUBLISHED",
        name: "New successor motor",
        intervalMonths: 1,
        anchorDate: new Date("2026-12-16T00:00:00.000Z"),
        effectiveDate: new Date("2026-12-16T00:00:00.000Z"),
        maintenanceCategoryId: cooling.id,
        createdFromVersionId: pinned.id,
        recordRequirements: { create: [{ templateName: "Successor checklist", sortOrder: 0 }] },
      },
    });
    const draft = await db.preventiveMaintenancePlanVersion.create({
      data: {
        planId: plan.id,
        version: 3,
        status: "DRAFT",
        name: "Probe draft",
        anchorDate: new Date("2026-12-13T00:00:00.000Z"),
        maintenanceCategoryId: secret.id,
        recordRequirements: { create: [{ templateName: "Checklist draft", sortOrder: 0 }] },
      },
    });
    const otherPlan = await db.preventiveMaintenancePlan.create({
      data: { facilityId: facility.id, departmentId: dietary.id, assetId: cooler.id, status: "PUBLISHED" },
    });
    const otherVersion = await db.preventiveMaintenancePlanVersion.create({
      data: {
        planId: otherPlan.id,
        version: 1,
        status: "PUBLISHED",
        name: "Probe other plan",
        anchorDate: new Date("2026-12-12T00:00:00.000Z"),
        effectiveDate: new Date("2026-11-01T00:00:00.000Z"),
        maintenanceCategoryId: secret.id,
        recordRequirements: { create: [{ templateName: "Checklist other plan", sortOrder: 0 }] },
      },
    });

    async function occurrence(versionId: string, date: string) {
      return db.preventiveMaintenanceOccurrence.create({
        data: {
          planId: plan.id,
          planVersionId: versionId,
          scheduledDate: new Date(`${date}T00:00:00.000Z`),
          status: "OPEN",
        },
      });
    }
    const motor = await occurrence(pinned.id, "2026-12-14");
    const draftOccurrence = await occurrence(draft.id, "2026-12-13");
    const otherOccurrence = await occurrence(otherVersion.id, "2026-12-12");

    async function repair(id: string, occurrenceId: string, title: string) {
      return db.repair.create({
        data: {
          id,
          repairCode: `WO-${suffix}-${id.slice(-4)}`,
          unitId: unit.id,
          spaceId: room.id,
          title,
          description: "Verified repair text",
          status: "ASSIGNED",
          workOrderKind: "PREVENTIVE",
          pmOccurrenceId: occurrenceId,
          responsibleDepartmentId: plant.id,
          requestingDepartmentId: dietary.id,
          assetId: cooler.id,
        },
      });
    }
    const motorRepair = await repair(`c${suffix}motor`.slice(0, 25), motor.id, "Service motor");
    const draftRepair = await repair(`c${suffix}draft`.slice(0, 25), draftOccurrence.id, "Service draft");
    const otherRepair = await repair(`c${suffix}other`.slice(0, 25), otherOccurrence.id, "Service other");
    const upcoming = await occurrence(draft.id, "2026-12-17");
    const upcomingRepair = await repair(`c${suffix}soon`.slice(0, 25), upcoming.id, "Service upcoming");
    await db.repair.update({
      where: { id: upcomingRepair.id },
      data: { assignedEmployeeId: plantEmployee.id, status: "ASSIGNED" },
    });

    async function ownerCounts() {
      const [users, organizations, facilities, employees, occurrences, repairs, plans, versions, notifications] = await Promise.all([
        db.user.count({ where: { facilityId: facility.id } }),
        db.organization.count({ where: { id: org.id } }),
        db.facility.count({ where: { organizationId: org.id } }),
        db.employee.count({ where: { facilityId: facility.id } }),
        db.preventiveMaintenanceOccurrence.count({ where: { plan: { facilityId: facility.id } } }),
        db.repair.count({ where: { unit: { facilityId: facility.id } } }),
        db.preventiveMaintenancePlan.count({ where: { facilityId: facility.id } }),
        db.preventiveMaintenancePlanVersion.count({ where: { plan: { facilityId: facility.id } } }),
        db.notification.count({ where: { facilityId: facility.id } }),
      ]);
      return { users, organizations, facilities, employees, occurrences, repairs, plans, versions, notifications };
    }
    const pinsBefore = await db.preventiveMaintenanceOccurrence.findMany({
      where: { plan: { facilityId: facility.id } },
      orderBy: { id: "asc" },
      select: { id: true, planVersionId: true, scheduledDate: true, status: true },
    });
    const before = await ownerCounts();

    const input = { facilityId: facility.id, departmentId: plant.id, now: NOW, client: db };
    const board = await loadPmRunBoard(manager, input);
    const stored = storedRows(board.grouped);
    const valid = await loadPmOccurrenceDetail(manager, { ...input, occurrenceId: motor.id });
    const drafted = await loadPmOccurrenceDetail(manager, { ...input, occurrenceId: draftOccurrence.id });
    const other = await loadPmOccurrenceDetail(manager, { ...input, occurrenceId: otherOccurrence.id });

    assert.equal(valid.authority.canView, true);
    assert.equal(valid.row?.planName, "Inspect cooler motor");
    assert.equal(valid.row?.categoryLabel, "Cooling");
    assert.equal(valid.row?.occurrenceId, motor.id);
    assert.equal(valid.row?.scheduledDate, "2026-12-14");
    assert.equal(valid.row?.occurrenceStatus, "OPEN");
    assert.match(valid.row?.locationLabel ?? "", /Front Park/);
    assert.equal(valid.versionNumber, 1);
    assert.equal(valid.cadenceSummary, "Monthly");
    assert.ok(valid.planHref);
    assert.equal(drafted.row?.planName, UNAVAILABLE);
    assert.equal(drafted.row?.categoryLabel, null);
    assert.equal(drafted.row?.procedureLabel, null);
    assert.equal(drafted.planHref, null);
    assert.equal(drafted.versionNumber, null);
    assert.equal(drafted.row?.occurrenceId, draftOccurrence.id);
    assert.equal(drafted.row?.scheduledDate, "2026-12-13");
    assert.match(drafted.row?.locationLabel ?? "", /Front Park/);
    assert.equal(other.row?.planName, UNAVAILABLE);
    assert.equal(other.planHref, null);
    assert.equal(other.row?.occurrenceId, otherOccurrence.id);
    assert.deepEqual(
      board.grouped.overdue.map((row) => row.occurrenceId).sort(),
      [motor.id, draftOccurrence.id, otherOccurrence.id].sort(),
    );
    assert.equal(board.counts.overdue, 3);
    assert.equal(board.counts.dueSoon, 0);
    assert.equal(board.grouped.dueSoon.some((row) => row.occurrenceId === upcoming.id), false);
    assert.equal(board.grouped.unverifiable?.some((row) => row.occurrenceId === upcoming.id && row.planName === UNAVAILABLE), true);
    const upcomingDetail = await loadPmOccurrenceDetail(manager, { ...input, occurrenceId: upcoming.id });
    assert.equal(upcomingDetail.row?.timeline?.entry.ownerStatusLabel, "Scheduled");
    assert.equal(upcomingDetail.row?.scheduledDate, "2026-12-17");
    assert.deepEqual(upcomingDetail.row?.workOrders.map((row) => row.id), [upcomingRepair.id]);
    assert.equal(new Set(stored.map((row) => row.occurrenceId)).size, 4);
    assert.equal(stored.some((row) => row.planName === "New successor motor"), false);
    assert.equal(stored.some((row) => row.planName === "Probe draft"), false);
    assert.equal(stored.some((row) => row.planName === "Probe other plan"), false);

    async function presented(repairId: string) {
      const row = await db.repair.findFirst({
        where: { id: repairId, unit: { facilityId: facility.id } },
        select: {
          id: true,
          title: true,
          repairCode: true,
          status: true,
          workOrderKind: true,
          unitId: true,
          spaceId: true,
          space: { select: { id: true, name: true } },
          pmOccurrence: {
            select: {
              id: true,
              planId: true,
              scheduledDate: true,
              status: true,
              planVersionId: true,
              completedAt: true,
              skippedAt: true,
              planVersion: { select: repairVersionSelect },
            },
          },
        },
      });
      assert.ok(row?.pmOccurrence);
      assert.equal(row.pmOccurrence.planVersion?.id, row.pmOccurrence.planVersionId);
      return {
        row,
        context: presentPmRepairDetail({
          now: NOW,
          timeZone: ZONE,
          departmentId: plant.id,
          repair: row,
          occurrence: row.pmOccurrence,
          authorizedRepairs: [{ id: row.id, status: row.status, spaceId: row.spaceId, unitId: row.unitId }],
        }),
      };
    }

    const validRepair = await presented(motorRepair.id);
    assert.equal(validRepair.row.pmOccurrence?.planVersion?.status, "SUPERSEDED");
    assert.equal(validRepair.row.pmOccurrence?.planVersion?.planId, plan.id);
    assert.equal(validRepair.context?.planName, "Inspect cooler motor");
    assert.deepEqual(validRepair.context?.requirementLabels, ["Checklist motor"]);
    assert.equal(validRepair.context?.categoryLabel, "Cooling");
    assert.equal(validRepair.row.title, "Service motor");

    const draftView = await presented(draftRepair.id);
    assert.equal(draftView.row.pmOccurrence?.planVersion?.status, "DRAFT");
    assert.equal(draftView.context?.planName, UNAVAILABLE);
    assert.deepEqual(draftView.context?.requirementLabels, []);
    assert.equal(draftView.context?.categoryLabel, null);
    assert.equal(draftView.context?.detailsWithheld, true);
    assert.equal(draftView.row.title, "Service draft");
    assert.equal(JSON.stringify(draftView.context).includes("Probe draft"), false);
    assert.equal(JSON.stringify(draftView.context).includes("Checklist draft"), false);
    assert.equal(JSON.stringify(draftView.context).includes("Secret category"), false);
    assert.equal(JSON.stringify(draftView.context).includes("New successor motor"), false);
    assert.deepEqual(draftView.context?.timeline?.relatedRepairIds, [draftRepair.id]);

    const otherView = await presented(otherRepair.id);
    assert.equal(otherView.row.pmOccurrence?.planVersion?.planId, otherPlan.id);
    assert.notEqual(otherView.row.pmOccurrence?.planId, otherPlan.id);
    assert.equal(otherView.context?.planName, UNAVAILABLE);
    assert.equal(JSON.stringify(otherView.context).includes("Probe other plan"), false);
    assert.equal(otherView.row.title, "Service other");

    const requesterRepair = await db.repair.findFirst({
      where: { id: draftRepair.id, unit: { facilityId: requester.facilityId } },
      select: { id: true, title: true, requestingDepartmentId: true },
    });
    assert.equal(requesterRepair?.title, "Service draft");
    assert.equal(requesterRepair?.requestingDepartmentId, dietary.id);
    const requesterSchedule = await loadPmOccurrenceDetail(requester, { ...input, occurrenceId: draftOccurrence.id });
    assert.equal(JSON.stringify(requesterSchedule).includes("Probe draft"), false);
    assert.equal(JSON.stringify(requesterSchedule).includes("Checklist draft"), false);
    if (requesterSchedule.authority.canView) {
      assert.equal(requesterSchedule.row?.occurrenceId, draftOccurrence.id);
      assert.equal(requesterSchedule.row?.planName, UNAVAILABLE);
      assert.equal(requesterSchedule.planHref, null);
    } else {
      assert.equal(requesterSchedule.row, null);
      assert.equal(requesterSchedule.planHref, null);
    }

    assert.equal(hasAtLeastRole(staff.role, "SUPERVISOR"), false);
    const staffSchedule = await loadPmOccurrenceDetail(staff, { ...input, occurrenceId: draftOccurrence.id });
    assert.equal(JSON.stringify(staffSchedule).includes("Probe draft"), false);
    assert.equal(JSON.stringify(staffSchedule).includes("New successor motor"), false);
    if (staffSchedule.authority.canView) {
      assert.equal(staffSchedule.row?.planName, UNAVAILABLE);
      assert.equal(staffSchedule.planHref, null);
      assert.equal(staffSchedule.row?.occurrenceId, draftOccurrence.id);
    } else {
      assert.equal(staffSchedule.row, null);
    }
    const staffRepair = await db.repair.findFirst({
      where: { id: motorRepair.id, unit: { facilityId: staff.facilityId } },
      select: { id: true, title: true },
    });
    assert.equal(staffRepair?.title, "Service motor");

    const outsider = await loadPmOccurrenceDetail(
      { ...manager, facilityId: "other-facility" },
      { ...input, occurrenceId: motor.id },
    );
    assert.equal(outsider.authority.canView, false);
    assert.equal(outsider.row, null);
    assert.equal(outsider.planHref, null);
    assert.equal(JSON.stringify(outsider).includes("Inspect cooler motor"), false);
    const outsiderRepair = await db.repair.findFirst({
      where: { id: motorRepair.id, unit: { facilityId: "other-facility" } },
    });
    assert.equal(outsiderRepair, null);

    const otherDb = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    try {
      const otherOrg = await otherDb.organization.create({ data: { name: `Other pin ${suffix}` } });
      otherOrgId = otherOrg.id;
      const otherFacility = await otherDb.facility.create({
        data: { organizationId: otherOrg.id, displayName: `Other Park ${suffix}`, timezone: ZONE },
      });
      const otherUser = await otherDb.user.create({
        data: {
          email: `other-pin-${suffix}@example.invalid`,
          displayName: "Other",
          passwordHash,
          facilityId: otherFacility.id,
          roleId: managerRole.id,
          emailVerifiedAt: NOW,
          isActive: true,
        },
        select: { id: true },
      });
      otherUserId = otherUser.id;
      await otherDb.employee.create({
        data: {
          facilityId: otherFacility.id,
          firstName: "Other",
          lastName: "Person",
          userId: otherUser.id,
          roleType: "STAFF",
          status: "ACTIVE",
        },
      });
      assert.deepEqual(await ownerCounts(), before);
    } finally {
      await otherDb.$disconnect();
    }
    const insider = await db.employee.create({
      data: {
        facilityId: facility.id,
        firstName: "Inside",
        lastName: "Person",
        roleType: "STAFF",
        status: "ACTIVE",
      },
      select: { id: true },
    });
    assert.equal((await ownerCounts()).employees, before.employees + 1);
    await db.employee.delete({ where: { id: insider.id } });

    assert.deepEqual(await ownerCounts(), before);
    assert.deepEqual(await db.preventiveMaintenanceOccurrence.findMany({
      where: { plan: { facilityId: facility.id } },
      orderBy: { id: "asc" },
      select: { id: true, planVersionId: true, scheduledDate: true, status: true },
    }), pinsBefore);
  } finally {
    const where = { facility: { displayName: facilityName } };
    await db.repair.deleteMany({ where: { unit: where } }).catch(() => undefined);
    await db.preventiveMaintenancePlanRecordRequirement.deleteMany({ where: { planVersion: { plan: where } } }).catch(() => undefined);
    await db.preventiveMaintenanceOccurrence.deleteMany({ where: { plan: where } }).catch(() => undefined);
    await db.preventiveMaintenancePlanVersion.deleteMany({ where: { plan: where } }).catch(() => undefined);
    await db.preventiveMaintenancePlan.deleteMany({ where }).catch(() => undefined);
    await db.asset.deleteMany({ where: { unit: where } }).catch(() => undefined);
    await db.unitSpaceResponsibility.deleteMany({ where: { space: where } }).catch(() => undefined);
    await db.unitSpace.deleteMany({ where }).catch(() => undefined);
    await db.unit.deleteMany({ where }).catch(() => undefined);
    await db.employeeDepartment.deleteMany({ where: { employee: where } }).catch(() => undefined);
    await db.employee.deleteMany({ where }).catch(() => undefined);
    await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { userId: { in: userIds } } } }).catch(() => undefined);
    await db.userFacilityAccess.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    await db.maintenanceCategory.deleteMany({ where }).catch(() => undefined);
    await db.department.deleteMany({ where }).catch(() => undefined);
    await db.facility.deleteMany({ where: { displayName: facilityName } }).catch(() => undefined);
    if (otherUserId) {
      await db.employee.deleteMany({ where: { userId: otherUserId } }).catch(() => undefined);
      await db.user.deleteMany({ where: { id: otherUserId } }).catch(() => undefined);
    }
    if (otherOrgId) {
      await db.facility.deleteMany({ where: { organizationId: otherOrgId } }).catch(() => undefined);
      await db.organization.deleteMany({ where: { id: otherOrgId } }).catch(() => undefined);
    }
    await db.organization.deleteMany({ where: { name: { contains: suffix } } }).catch(() => undefined);
    await db.$disconnect();
  }
});
