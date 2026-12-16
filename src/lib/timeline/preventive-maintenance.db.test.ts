/**
 * Preventive Maintenance reads on a disposable database.
 * Opt in via VERIFY_DATABASE_URL. DATABASE_URL and DIRECT_URL must name that same database.
 * Reads must not create occurrences, repairs, evidence, notifications, or schedule rows.
 * Generation and replacement run only in the explicit owner test.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { PrismaClient, RoleKey } from "@prisma/client";

import { addWorkOrderLabor } from "@/lib/asset-operations/work-order-closeout";
import { completeWorkOrder, updateWorkOrderStatus } from "@/lib/asset-operations/work-order-service";
import type { FacilitySession } from "@/lib/auth";
import { composeJobFlowItems } from "@/lib/employee-runtime-flow/job-flow-item";
import { loadAssignedWorkOrdersForJobFlow } from "@/lib/employee-runtime-flow/load-canonical-contributors";
import { resolveEmployeeNextAction } from "@/lib/employee-runtime-flow/next-action";
import { getFacilityLocalTodayWindow } from "@/lib/operational-time";
import { loadPmOccurrenceDetail, loadPmRunBoard } from "@/lib/preventive-maintenance/run-load";
import { skipPmOccurrence } from "@/lib/preventive-maintenance/skip";
import { createPreventiveWorkOrderForOccurrence } from "@/lib/preventive-maintenance/work-order-create";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

const databaseUrl = process.env.VERIFY_DATABASE_URL;
if (databaseUrl) {
  const verify = assertDisposableDatabaseUrl(databaseUrl);
  const database = assertDisposableDatabaseUrl(process.env.DATABASE_URL);
  const direct = assertDisposableDatabaseUrl(process.env.DIRECT_URL);
  assert.equal(database.databaseName, verify.databaseName);
  assert.equal(database.host, verify.host);
  assert.equal(direct.databaseName, verify.databaseName);
  assert.equal(direct.host, verify.host);
}
const skip = databaseUrl ? false : "set VERIFY_DATABASE_URL to a disposable migrated database to run these";

function session(facilityId: string, userId: string, departmentId: string, role: "SUPERVISOR" | "STAFF" | "MANAGER"): FacilitySession {
  return {
    uid: userId,
    authKind: "user",
    authMethod: "PASSWORD",
    scopeKind: "facility",
    role,
    name: role,
    email: `${role.toLowerCase()}@tl02d.test`,
    facilityId,
    primaryDepartmentId: departmentId,
    sessionVersion: 1,
  } as FacilitySession;
}

test("preventive maintenance reads keep the obligation and write nothing", { skip }, async () => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const zone = "America/New_York";
  const now = new Date("2026-12-15T17:00:00.000Z");
  const window = getFacilityLocalTodayWindow(zone, now);
  try {
    for (const key of Object.values(RoleKey)) {
      await db.role.upsert({ where: { key }, create: { key, name: key }, update: { isActive: true } });
    }
    const supervisorRole = await db.role.findUniqueOrThrow({ where: { key: RoleKey.SUPERVISOR } });
    const staffRole = await db.role.findUniqueOrThrow({ where: { key: RoleKey.STAFF } });
    const org = await db.organization.create({ data: { name: `TL02D ${suffix}` } });
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: `Front Park ${suffix}`, timezone: zone },
    });
    const plant = await db.department.create({
      data: { facilityId: facility.id, key: "PLANT", name: "Plant Operations", isActive: true },
    });
    const dietary = await db.department.create({
      data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition", isActive: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `Front Park ${suffix}`, unitType: "SERVERY", hierarchyRole: "NEIGHBORHOOD" },
    });
    const roomC = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `2C ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    const roomD = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `2D ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    const category = await db.maintenanceCategory.create({
      data: { facilityId: facility.id, key: `cooling-${suffix}`, label: "Cooling" },
    });
    const archived = await db.maintenanceCategory.create({
      data: { facilityId: facility.id, key: `archived-${suffix}`, label: "Archived cooling", archivedAt: now },
    });
    const cooler = await db.asset.create({
      data: {
        assetCode: `COOLER-${suffix}`,
        name: "Front Park cooler",
        equipmentType: "REFRIGERATION",
        unitId: unit.id,
        spaceId: roomD.id,
        departmentId: plant.id,
        status: "OPERATIONAL",
      },
    });
    const supervisorUser = await db.user.create({
      data: {
        email: `tl02d-sup-${suffix}@example.test`,
        displayName: "Plant Supervisor",
        facilityId: facility.id,
        roleId: supervisorRole.id,
        primaryDepartmentId: plant.id,
        isActive: true,
      },
    });
    const techUser = await db.user.create({
      data: {
        email: `tl02d-tech-${suffix}@example.test`,
        displayName: "Technician One",
        facilityId: facility.id,
        roleId: staffRole.id,
        primaryDepartmentId: plant.id,
        isActive: true,
      },
    });
    const tech = await db.employee.create({
      data: {
        facilityId: facility.id,
        firstName: "Technician",
        lastName: "One",
        status: "ACTIVE",
        roleType: "STAFF",
        primaryDepartmentId: plant.id,
        userId: techUser.id,
      },
    });
    const issue = await db.assetIssue.create({
      data: {
        issueCode: `AI-${suffix}`,
        facilityId: facility.id,
        departmentId: plant.id,
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        summary: "Cooler will not hold temperature",
        description: "Linked issue",
        status: "TRIAGED",
        observedAt: now,
      },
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
    const repair = await db.repair.create({
      data: {
        repairCode: `R-PM-${suffix}`,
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
        assignedEmployeeId: tech.id,
        responsibleDepartmentId: plant.id,
      },
    });
    const retiredPlan = await db.preventiveMaintenancePlan.create({
      data: { facilityId: facility.id, departmentId: plant.id, assetId: cooler.id, status: "RETIRED", retiredAt: now },
    });
    const retiredVersion = await db.preventiveMaintenancePlanVersion.create({
      data: {
        planId: retiredPlan.id,
        version: 1,
        status: "SUPERSEDED",
        name: "Retired cooler check",
        anchorDate: new Date("2026-01-15T00:00:00.000Z"),
        effectiveDate: new Date("2026-01-01T00:00:00.000Z"),
        maintenanceCategoryId: category.id,
      },
    });
    const retiredOccurrence = await db.preventiveMaintenanceOccurrence.create({
      data: {
        planId: retiredPlan.id,
        planVersionId: retiredVersion.id,
        scheduledDate: new Date("2026-12-01T00:00:00.000Z"),
        status: "OPEN",
      },
    });
    await db.repair.create({
      data: {
        repairCode: `R-OLD-${suffix}`,
        title: "Retired plan check",
        description: "Open history",
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        pmOccurrenceId: retiredOccurrence.id,
        workOrderKind: "PREVENTIVE",
        status: "OPEN",
        responsibleDepartmentId: plant.id,
      },
    });
    const blockedPlan = await db.preventiveMaintenancePlan.create({
      data: { facilityId: facility.id, departmentId: plant.id, assetId: cooler.id, status: "PUBLISHED" },
    });
    const blockedVersion = await db.preventiveMaintenancePlanVersion.create({
      data: {
        planId: blockedPlan.id,
        version: 1,
        status: "PUBLISHED",
        name: "Archived category check",
        anchorDate: new Date("2026-01-15T00:00:00.000Z"),
        effectiveDate: new Date("2026-01-01T00:00:00.000Z"),
        maintenanceCategoryId: archived.id,
      },
    });
    await db.preventiveMaintenanceOccurrence.create({
      data: {
        planId: blockedPlan.id,
        planVersionId: blockedVersion.id,
        scheduledDate: new Date("2026-12-16T00:00:00.000Z"),
        status: "OPEN",
      },
    });

    const before = {
      occurrences: await db.preventiveMaintenanceOccurrence.count({ where: { plan: { facilityId: facility.id } } }),
      repairs: await db.repair.count({ where: { unit: { facilityId: facility.id } } }),
      evidence: await db.operationalEvidenceRecord.count({ where: { facilityId: facility.id } }),
      notifications: await db.notification.count({ where: { facilityId: facility.id } }),
      schedules: await db.scheduleEntry.count({ where: { employeeId: tech.id } }),
      issue: (await db.assetIssue.findUniqueOrThrow({ where: { id: issue.id } })).status,
      asset: (await db.asset.findUniqueOrThrow({ where: { id: cooler.id } })).status,
    };

    const supervisor = session(facility.id, supervisorUser.id, plant.id, "SUPERVISOR");
    const board = await loadPmRunBoard(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      now,
      client: db,
    });
    assert.equal(board.authority.canView, true, board.authority.reason ?? "view");
    const due = board.grouped.dueToday.find((item) => item.occurrenceId === occurrence.id);
    assert.ok(due);
    assert.equal(due.timeline?.entry.identity.occurrenceKey, `pm:${occurrence.id}`);
    assert.equal(due.timeline?.entry.identity.sourceRevision, version.id);
    assert.equal(due.timeline?.entry.executionOpen, false);
    assert.equal(due.timeline?.entry.acceptsCompletion, false);
    assert.equal(due.locationIsPreview, false);
    assert.match(due.locationLabel, /2C/);
    assert.equal(due.procedureLabel, null);
    assert.equal(due.spaceId, roomC.id);
    const preview = board.grouped.projected.find((item) => item.scheduledDate === "2027-01-15");
    assert.equal(preview?.locationIsPreview, true);
    assert.match(preview?.locationLabel ?? "", /2D/);
    assert.equal(preview?.timeline?.entry.identity.occurrenceId, null);
    assert.equal(preview?.timeline?.entry.acceptsCompletion, false);
    assert.equal(board.grouped.projected.some((item) => item.scheduledDate === "2026-12-15"), false);
    const retiredRow = [...board.grouped.overdue, ...board.grouped.dueToday].find(
      (item) => item.occurrenceId === retiredOccurrence.id,
    );
    assert.equal(retiredRow?.planStatus, "RETIRED");
    assert.equal(retiredRow?.timeline?.entry.identity.occurrenceKey, `pm:${retiredOccurrence.id}`);
    assert.ok(board.grouped.needsConfiguration.some((item) => item.planName === "Archived category check"));

    const roomCBoard = await loadPmRunBoard(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      now,
      client: db,
      spaceIdFilter: new Set([roomC.id]),
    });
    assert.equal(roomCBoard.grouped.dueToday.some((item) => item.occurrenceId === occurrence.id), true);
    assert.equal(roomCBoard.grouped.projected.some((item) => item.scheduledDate === "2027-01-15"), false);
    const roomDBoard = await loadPmRunBoard(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      now,
      client: db,
      spaceIdFilter: new Set([roomD.id]),
    });
    assert.equal(roomDBoard.grouped.dueToday.some((item) => item.occurrenceId === occurrence.id), false);
    assert.ok(roomDBoard.grouped.projected.some((item) => item.scheduledDate === "2027-01-15"));
    const emptyRooms = await loadPmRunBoard(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      now,
      client: db,
      spaceIdFilter: new Set(),
    });
    assert.equal(emptyRooms.counts.dueToday, 0);
    assert.equal(emptyRooms.publishedPlanCount > 0, true);
    const otherDepartment = await loadPmRunBoard(supervisor, {
      facilityId: facility.id,
      departmentId: dietary.id,
      now,
      client: db,
    });
    assert.equal(
      [...otherDepartment.grouped.dueToday, ...otherDepartment.grouped.overdue, ...otherDepartment.grouped.projected].some(
        (item) => item.occurrenceId === occurrence.id,
      ),
      false,
    );

    const detail = await loadPmOccurrenceDetail(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      occurrenceId: occurrence.id,
      now,
      client: db,
    });
    assert.equal(detail.row?.timeline?.entry.identity.occurrenceKey, due.timeline?.entry.identity.occurrenceKey);
    assert.match(JSON.stringify(detail.row?.workOrders), new RegExp(repair.repairCode));
    await loadPmRunBoard(supervisor, { facilityId: facility.id, departmentId: plant.id, now, client: db });
    await loadPmOccurrenceDetail(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      occurrenceId: occurrence.id,
      now,
      client: db,
    });

    const denied = await loadPmOccurrenceDetail(session("other-facility", supervisorUser.id, plant.id, "SUPERVISOR"), {
      facilityId: facility.id,
      departmentId: plant.id,
      occurrenceId: occurrence.id,
      now,
      client: db,
    });
    assert.equal(denied.authority.canView, false);
    assert.equal(denied.row, null);
    assert.equal(denied.planHref, null);
    assert.equal(JSON.stringify(denied).includes(roomC.id), false);
    assert.equal(JSON.stringify(denied).includes("Check cooler"), false);

    const assigned = await loadAssignedWorkOrdersForJobFlow({
      facilityId: facility.id,
      departmentId: plant.id,
      employeeId: tech.id,
      serviceDayStartsAt: window.start,
      serviceDayEndsAt: window.end,
    });
    const items = composeJobFlowItems({
      workOrders: assigned,
      preventiveMaintenance: [],
      evaluatedAt: now,
      timeZone: zone,
    });
    assert.equal(items.filter((item) => item.ownerKind === "PREVENTIVE_MAINTENANCE").length, 0);
    const next = resolveEmployeeNextAction({
      items,
      evaluatedAt: now,
      currentAssignment: null,
      upcomingAssignment: null,
      locationNext: null,
    });
    assert.equal(next.sourceId, repair.id);

    const after = {
      occurrences: await db.preventiveMaintenanceOccurrence.count({ where: { plan: { facilityId: facility.id } } }),
      repairs: await db.repair.count({ where: { unit: { facilityId: facility.id } } }),
      evidence: await db.operationalEvidenceRecord.count({ where: { facilityId: facility.id } }),
      notifications: await db.notification.count({ where: { facilityId: facility.id } }),
      schedules: await db.scheduleEntry.count({ where: { employeeId: tech.id } }),
      issue: (await db.assetIssue.findUniqueOrThrow({ where: { id: issue.id } })).status,
      asset: (await db.asset.findUniqueOrThrow({ where: { id: cooler.id } })).status,
    };
    assert.deepEqual(after, before);
  } finally {
    await db.$disconnect();
  }
});

test("replacement and skip stay with the existing owners", { skip }, async () => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const now = new Date("2026-12-15T17:00:00.000Z");
  try {
    for (const key of Object.values(RoleKey)) {
      await db.role.upsert({ where: { key }, create: { key, name: key }, update: { isActive: true } });
    }
    const supervisorRole = await db.role.findUniqueOrThrow({ where: { key: RoleKey.SUPERVISOR } });
    const org = await db.organization.create({ data: { name: `TL02D owner ${suffix}` } });
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: `Owner Park ${suffix}`, timezone: "America/New_York" },
    });
    const plant = await db.department.create({
      data: { facilityId: facility.id, key: "PLANT", name: "Plant Operations", isActive: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `Owner ${suffix}`, unitType: "SERVERY", hierarchyRole: "NEIGHBORHOOD" },
    });
    const roomD = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `2D ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    const category = await db.maintenanceCategory.create({
      data: { facilityId: facility.id, key: `owner-${suffix}`, label: "Cooling" },
    });
    const cooler = await db.asset.create({
      data: {
        assetCode: `OWNER-${suffix}`,
        name: "Owner cooler",
        equipmentType: "REFRIGERATION",
        unitId: unit.id,
        spaceId: roomD.id,
        departmentId: plant.id,
        status: "OPERATIONAL",
      },
    });
    const supervisorUser = await db.user.create({
      data: {
        email: `tl02d-owner-${suffix}@example.test`,
        displayName: "Owner Supervisor",
        facilityId: facility.id,
        roleId: supervisorRole.id,
        primaryDepartmentId: plant.id,
        isActive: true,
      },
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
        anchorDate: new Date("2026-01-15T00:00:00.000Z"),
        effectiveDate: new Date("2026-01-01T00:00:00.000Z"),
        maintenanceCategoryId: category.id,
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
    const roomC = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `2C ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    const original = await db.repair.create({
      data: {
        repairCode: `R-OWN-${suffix}`,
        title: "Check cooler",
        description: "Original",
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        pmOccurrenceId: occurrence.id,
        workOrderKind: "PREVENTIVE",
        status: "ASSIGNED",
        responsibleDepartmentId: plant.id,
      },
    });
    const bare = await db.preventiveMaintenanceOccurrence.create({
      data: {
        planId: plan.id,
        planVersionId: version.id,
        scheduledDate: new Date("2026-11-15T00:00:00.000Z"),
        status: "OPEN",
      },
    });
    const supervisor = session(facility.id, supervisorUser.id, plant.id, "SUPERVISOR");
    await db.repair.update({ where: { id: original.id }, data: { status: "CANCELLED", completedAt: now } });
    const replacement = await createPreventiveWorkOrderForOccurrence({ occurrenceId: occurrence.id, client: db, now });
    assert.equal(replacement.created, true);
    assert.notEqual(replacement.repair.id, original.id);
    assert.equal(replacement.repair.pmOccurrenceId, occurrence.id);
    assert.equal(replacement.repair.spaceId, roomD.id);
    const board = await loadPmRunBoard(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      now,
      client: db,
    });
    const row = [...board.grouped.dueToday, ...board.grouped.overdue, ...board.grouped.unassigned].find(
      (item) => item.occurrenceId === occurrence.id,
    );
    assert.equal(row?.timeline?.entry.identity.occurrenceKey, `pm:${occurrence.id}`);
    assert.equal(row?.timeline?.activeRepairId, replacement.repair.id);
    assert.equal(row?.workOrders.some((item) => item.id === original.id && item.status === "CANCELLED"), true);

    await assert.rejects(
      () =>
        skipPmOccurrence(supervisor, {
          facilityId: facility.id,
          departmentId: plant.id,
          occurrenceId: occurrence.id,
          reason: "Compressor was already replaced this month",
          client: db,
          now,
        }),
      /active Work Order/i,
    );
    await assert.rejects(
      () =>
        skipPmOccurrence(supervisor, {
          facilityId: facility.id,
          departmentId: plant.id,
          occurrenceId: bare.id,
          reason: "short",
          client: db,
          now,
        }),
      /at least/i,
    );
    const skipped = await skipPmOccurrence(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      occurrenceId: bare.id,
      reason: "Compressor was already replaced this month",
      client: db,
      now,
    });
    assert.equal(skipped.status, "SKIPPED");
    assert.equal(skipped.skipReason, "Compressor was already replaced this month");
    const nextDates = await db.preventiveMaintenanceOccurrence.findMany({
      where: { planId: plan.id },
      select: { scheduledDate: true, status: true },
      orderBy: { scheduledDate: "asc" },
    });
    assert.deepEqual(
      nextDates.map((item) => item.scheduledDate.toISOString().slice(0, 10)),
      ["2026-11-15", "2026-12-15"],
    );
    assert.equal(nextDates.find((item) => item.status === "SKIPPED")?.scheduledDate.toISOString().slice(0, 10), "2026-11-15");
  } finally {
    await db.$disconnect();
  }
});

test("a moved asset keeps one scoped repair history through closeout", { skip }, async () => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const zone = "America/New_York";
  const now = new Date("2026-12-15T17:00:00.000Z");
  const window = getFacilityLocalTodayWindow(zone, now);
  try {
    for (const key of Object.values(RoleKey)) {
      await db.role.upsert({ where: { key }, create: { key, name: key }, update: { isActive: true } });
    }
    const supervisorRole = await db.role.findUniqueOrThrow({ where: { key: RoleKey.SUPERVISOR } });
    const org = await db.organization.create({ data: { name: `TL02D scope ${suffix}` } });
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: `Scope Park ${suffix}`, timezone: zone },
    });
    const plant = await db.department.create({
      data: { facilityId: facility.id, key: "PLANT", name: "Plant Operations", isActive: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `Scope ${suffix}`, unitType: "SERVERY", hierarchyRole: "NEIGHBORHOOD" },
    });
    const roomC = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `2C ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    const roomD = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: `2D ${suffix}`, spaceType: "SERVICE_AREA" },
    });
    const category = await db.maintenanceCategory.create({
      data: { facilityId: facility.id, key: `scope-${suffix}`, label: "Cooling" },
    });
    const cooler = await db.asset.create({
      data: {
        assetCode: `SCOPE-${suffix}`,
        name: "Scope cooler",
        equipmentType: "REFRIGERATION",
        unitId: unit.id,
        spaceId: roomC.id,
        departmentId: plant.id,
        status: "OPERATIONAL",
      },
    });
    const supervisorUser = await db.user.create({
      data: {
        email: `tl02d-scope-${suffix}@example.test`,
        displayName: "Scope Supervisor",
        facilityId: facility.id,
        roleId: supervisorRole.id,
        primaryDepartmentId: plant.id,
        isActive: true,
      },
    });
    const tech = await db.employee.create({
      data: {
        facilityId: facility.id,
        firstName: "Scope",
        lastName: "Technician",
        status: "ACTIVE",
        roleType: "STAFF",
        primaryDepartmentId: plant.id,
      },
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
    const original = await db.repair.create({
      data: {
        repairCode: `OLD-${suffix}`,
        title: "Check cooler",
        description: "Original room",
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        pmOccurrenceId: occurrence.id,
        workOrderKind: "PREVENTIVE",
        status: "ASSIGNED",
        responsibleDepartmentId: plant.id,
      },
    });
    const supervisor = session(facility.id, supervisorUser.id, plant.id, "SUPERVISOR");
    const pmKey = `pm:${occurrence.id}`;
    await updateWorkOrderStatus(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: original.id,
      toStatus: "CANCELLED",
      comment: "Cooler check needs a replacement Work Order",
      client: db,
      now,
    });
    await db.asset.update({ where: { id: cooler.id }, data: { spaceId: roomD.id } });

    const args = { facilityId: facility.id, departmentId: plant.id, now, client: db };
    const oldOnly = await loadPmRunBoard(supervisor, { ...args, spaceIdFilter: new Set([roomC.id]) });
    const movedOnly = await loadPmRunBoard(supervisor, { ...args, spaceIdFilter: new Set([roomD.id]) });
    assert.equal(oldOnly.grouped.dueToday.find((item) => item.occurrenceId === occurrence.id)?.timeline?.entry.identity.occurrenceKey, pmKey);
    assert.equal(movedOnly.grouped.dueToday.some((item) => item.occurrenceId === occurrence.id), false);

    const replacement = await createPreventiveWorkOrderForOccurrence({ occurrenceId: occurrence.id, client: db, now });
    assert.equal(replacement.created, true);
    assert.equal(replacement.repair.spaceId, roomD.id);
    await db.repair.update({ where: { id: replacement.repair.id }, data: { assignedEmployeeId: tech.id, status: "ASSIGNED" } });

    const department = await loadPmRunBoard(supervisor, args);
    const oldRoom = await loadPmRunBoard(supervisor, { ...args, spaceIdFilter: new Set([roomC.id]) });
    const newRoom = await loadPmRunBoard(supervisor, { ...args, spaceIdFilter: new Set([roomD.id]) });
    const departmentRow = [...department.grouped.dueToday, ...department.grouped.overdue].find((item) => item.occurrenceId === occurrence.id);
    const scoped = newRoom.grouped.dueToday.find((item) => item.occurrenceId === occurrence.id);
    assert.equal(departmentRow?.timeline?.entry.identity.occurrenceKey, pmKey);
    assert.equal(scoped?.timeline?.entry.identity.occurrenceKey, pmKey);
    assert.equal(departmentRow?.timeline?.activeRepairId, replacement.repair.id);
    assert.deepEqual(departmentRow?.workOrders.map((item) => item.id).sort(), [original.id, replacement.repair.id].sort());
    assert.equal(oldRoom.counts.dueToday, 0);
    assert.deepEqual(scoped?.workOrders.map((item) => item.id), [replacement.repair.id]);
    assert.deepEqual(scoped?.timeline?.relatedRepairIds, [replacement.repair.id]);
    assert.equal(JSON.stringify(newRoom.grouped).includes(original.id), false);
    assert.equal(JSON.stringify(newRoom.grouped).includes(`OLD-${suffix}`), false);

    const assigned = await loadAssignedWorkOrdersForJobFlow({
      facilityId: facility.id,
      departmentId: plant.id,
      employeeId: tech.id,
      serviceDayStartsAt: window.start,
      serviceDayEndsAt: window.end,
    });
    assert.deepEqual(assigned.map((item) => item.id), [replacement.repair.id]);
    const next = resolveEmployeeNextAction({
      items: composeJobFlowItems({ workOrders: assigned, preventiveMaintenance: [], evaluatedAt: now, timeZone: zone }),
      evaluatedAt: now,
      currentAssignment: null,
      upcomingAssignment: null,
      locationNext: null,
    });
    assert.equal(next.sourceId, replacement.repair.id);

    await addWorkOrderLabor(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: replacement.repair.id,
      minutes: 15,
      employeeId: tech.id,
      client: db,
    });
    await completeWorkOrder(supervisor, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: replacement.repair.id,
      workPerformed: "Checked the cooler after the move",
      assetConditionReview: "NO_CHANGE",
      client: db,
      now,
    });
    const counts = async () => ({
      occurrences: await db.preventiveMaintenanceOccurrence.count({ where: { plan: { facilityId: facility.id } } }),
      repairs: await db.repair.count({ where: { unit: { facilityId: facility.id } } }),
    });
    const beforeReads = await counts();
    const closedRoom = await loadPmRunBoard(supervisor, { ...args, spaceIdFilter: new Set([roomD.id]) });
    const closedDepartment = await loadPmRunBoard(supervisor, args);
    await loadPmRunBoard(supervisor, { ...args, spaceIdFilter: new Set([roomD.id]) });
    assert.deepEqual(await counts(), beforeReads);
    const closed = closedRoom.grouped.completed.find((item) => item.occurrenceId === occurrence.id);
    assert.equal(closed?.timeline?.entry.identity.occurrenceKey, pmKey);
    assert.equal(closed?.timeline?.activeRepairId, null);
    assert.deepEqual(closed?.workOrders.map((item) => item.id), [replacement.repair.id]);
    assert.equal(JSON.stringify(closedRoom.grouped).includes(original.id), false);
    assert.deepEqual(
      closedDepartment.grouped.completed.find((item) => item.occurrenceId === occurrence.id)?.workOrders.map((item) => item.id).sort(),
      [original.id, replacement.repair.id].sort(),
    );
  } finally {
    await db.$disconnect();
  }
});
