/**
 * Work Order reads on a disposable database.
 * Opt in via VERIFY_DATABASE_URL. Reads must not create repairs, episodes, notifications, or evidence.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { PrismaClient, RoleKey } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { loadSupervisorAssetExceptions } from "@/lib/asset-operations/load-runtime-assets";
import { listWorkOrders, queryWorkOrderQueue } from "@/lib/asset-operations/work-order-service";
import { loadAttention, loadMaintenance } from "@/lib/dashboard/cards/load";
import type { DashboardFactPack } from "@/lib/dashboard/facts";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";
import { composeJobFlowItems } from "@/lib/employee-runtime-flow/job-flow-item";
import { loadAssignedWorkOrdersForJobFlow } from "@/lib/employee-runtime-flow/load-canonical-contributors";
import { resolveEmployeeNextAction } from "@/lib/employee-runtime-flow/next-action";
import { getFacilityLocalTodayWindow } from "@/lib/operational-time";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

const databaseUrl = process.env.VERIFY_DATABASE_URL;
if (databaseUrl) assertDisposableDatabaseUrl(databaseUrl);
const skip = databaseUrl ? false : "set VERIFY_DATABASE_URL to a disposable migrated database to run these";

function session(facilityId: string, userId: string, departmentId: string, role: "SUPERVISOR" | "STAFF"): FacilitySession {
  return {
    uid: userId,
    authKind: "user",
    authMethod: "PASSWORD",
    scopeKind: "facility",
    role,
    name: role,
    email: `${role.toLowerCase()}@tl02c.test`,
    facilityId,
    primaryDepartmentId: departmentId,
    sessionVersion: 1,
  } as FacilitySession;
}

test("work order reads keep one repair, the local window, and write nothing", { skip }, async () => {
  assert.ok(databaseUrl);
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const zone = "America/New_York";
  const now = new Date("2026-12-15T17:08:00.000Z");
  const window = getFacilityLocalTodayWindow(zone, now);
  try {
    for (const key of Object.values(RoleKey)) {
      await db.role.upsert({ where: { key }, create: { key, name: key }, update: { isActive: true } });
    }
    const supervisorRole = await db.role.findUniqueOrThrow({ where: { key: RoleKey.SUPERVISOR } });
    const staffRole = await db.role.findUniqueOrThrow({ where: { key: RoleKey.STAFF } });
    const org = await db.organization.create({ data: { name: `TL02C ${suffix}` } });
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
    const cooler = await db.asset.create({
      data: {
        assetCode: `COOLER-${suffix}`,
        name: "Front Park servery cooler",
        equipmentType: "REFRIGERATION",
        unitId: unit.id,
        spaceId: roomC.id,
        departmentId: plant.id,
        status: "OPERATIONAL",
      },
    });
    const supervisorUser = await db.user.create({
      data: {
        email: `tl02c-sup-${suffix}@example.test`,
        displayName: "Plant Supervisor",
        facilityId: facility.id,
        roleId: supervisorRole.id,
        primaryDepartmentId: plant.id,
        isActive: true,
      },
    });
    const techUser = await db.user.create({
      data: {
        email: `tl02c-tech-${suffix}@example.test`,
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
    const other = await db.employee.create({
      data: {
        facilityId: facility.id,
        firstName: "Technician",
        lastName: "Two",
        status: "ACTIVE",
        roleType: "STAFF",
        primaryDepartmentId: plant.id,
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
        name: "Cooler PM",
        anchorDate: new Date("2026-01-01T00:00:00.000Z"),
        effectiveDate: new Date("2026-01-01T00:00:00.000Z"),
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
    const coolerRepair = await db.repair.create({
      data: {
        repairCode: `R-COOL-${suffix}`,
        title: "Repair cooler",
        description: "Front Park servery cooler",
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        status: "ASSIGNED",
        priority: "MEDIUM",
        dueAt: now,
        requestedAt: new Date("2026-12-01T15:00:00.000Z"),
        assignedEmployeeId: tech.id,
        responsibleDepartmentId: plant.id,
        requestingDepartmentId: dietary.id,
      },
    });
    await db.repair.create({
      data: {
        repairCode: `R-LOC-${suffix}`,
        title: "Location only",
        description: "No asset",
        unitId: unit.id,
        spaceId: roomC.id,
        status: "OPEN",
        dueAt: new Date(+now - 60_000),
        responsibleDepartmentId: plant.id,
      },
    });
    const urgent = await db.repair.create({
      data: {
        repairCode: `R-URG-${suffix}`,
        title: "Urgent later",
        description: "Not late",
        unitId: unit.id,
        spaceId: roomC.id,
        status: "ASSIGNED",
        priority: "URGENT",
        responseRequirement: "IMMEDIATE",
        dueAt: new Date(+now + 3_600_000),
        assignedEmployeeId: tech.id,
        responsibleDepartmentId: plant.id,
      },
    });
    const held = await db.repair.create({
      data: {
        repairCode: `R-HOLD-${suffix}`,
        title: "Held",
        description: "On hold",
        unitId: unit.id,
        spaceId: roomC.id,
        status: "ON_HOLD",
        holdReason: "WAITING_FOR_PART",
        dueAt: new Date(+now - 120_000),
        assignedEmployeeId: tech.id,
        responsibleDepartmentId: plant.id,
      },
    });
    await db.repair.create({
      data: {
        repairCode: `R-T1-${suffix}`,
        title: "Same cooler title",
        description: "First",
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        status: "OPEN",
        responsibleDepartmentId: plant.id,
      },
    });
    await db.repair.create({
      data: {
        repairCode: `R-T2-${suffix}`,
        title: "Same cooler title",
        description: "Second",
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        status: "OPEN",
        responsibleDepartmentId: plant.id,
      },
    });
    const linked = await db.repair.create({
      data: {
        repairCode: `R-ISS-${suffix}`,
        title: "Linked repair",
        description: "Issue stays its own row",
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        issueId: issue.id,
        status: "ASSIGNED",
        dueAt: new Date(+now + 120_000),
        assignedEmployeeId: tech.id,
        responsibleDepartmentId: plant.id,
      },
    });
    const generated = await db.repair.create({
      data: {
        repairCode: `R-PM-${suffix}`,
        title: "PM generated",
        description: "Occurrence is not the repair id",
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        pmOccurrenceId: occurrence.id,
        workOrderKind: "PREVENTIVE",
        status: "OPEN",
        responsibleDepartmentId: plant.id,
      },
    });
    const otherRoom = await db.repair.create({
      data: {
        repairCode: `R-2D-${suffix}`,
        title: "2D repair",
        description: "Other room",
        unitId: unit.id,
        spaceId: roomD.id,
        status: "ASSIGNED",
        assignedEmployeeId: other.id,
        responsibleDepartmentId: plant.id,
      },
    });
    await db.repair.create({
      data: {
        repairCode: `R-DONE-${suffix}`,
        title: "Done at midnight",
        description: "Included",
        unitId: unit.id,
        spaceId: roomC.id,
        status: "COMPLETED",
        completedAt: window.start,
        assignedEmployeeId: tech.id,
        responsibleDepartmentId: plant.id,
      },
    });
    await db.repair.create({
      data: {
        repairCode: `R-NEXT-${suffix}`,
        title: "Done next midnight",
        description: "Excluded",
        unitId: unit.id,
        spaceId: roomC.id,
        status: "COMPLETED",
        completedAt: window.end,
        assignedEmployeeId: tech.id,
        responsibleDepartmentId: plant.id,
      },
    });
    await db.repair.createMany({
      data: Array.from({ length: 80 }, (_, index) => ({
        repairCode: `R-OLD-${suffix}-${index}`,
        title: "Newer closed",
        description: "Must not hide the open cooler",
        unitId: unit.id,
        spaceId: roomC.id,
        status: "COMPLETED" as const,
        completedAt: new Date(+now - 86_400_000),
        requestedAt: new Date(+now - index * 1000),
        responsibleDepartmentId: plant.id,
      })),
    });
    await db.repair.createMany({
      data: Array.from({ length: 80 }, (_, index) => ({
        repairCode: `R-BULK-${suffix}-${index}`,
        title: "Later open",
        description: "Beyond the detail page",
        unitId: unit.id,
        spaceId: roomC.id,
        status: "OPEN" as const,
        dueAt: new Date(+now + 86_400_000 + index * 1000),
        requestedAt: new Date("2026-12-14T15:00:00.000Z"),
        responsibleDepartmentId: plant.id,
      })),
    });

    const before = {
      repairs: await db.repair.count({ where: { unit: { facilityId: facility.id } } }),
      episodes: await db.coverageEpisode.count({ where: { facilityId: facility.id } }),
      notifications: await db.notification.count({ where: { facilityId: facility.id } }),
      evidence: await db.operationalEvidenceRecord.count({ where: { facilityId: facility.id } }),
      asset: (await db.asset.findUniqueOrThrow({ where: { id: cooler.id } })).status,
      issue: (await db.assetIssue.findUniqueOrThrow({ where: { id: issue.id } })).status,
    };

    const queue = await queryWorkOrderQueue(db, { facilityId: facility.id, departmentId: plant.id });
    assert.equal(queue.detailIncomplete, true);
    assert.ok(queue.openCount > 80);
    assert.equal(queue.rows.some((row) => row.id === coolerRepair.id), true);
    assert.equal(queue.rows.some((row) => row.status === "COMPLETED"), false);
    const twins = await db.repair.count({
      where: { title: "Same cooler title", responsibleDepartmentId: plant.id, status: { notIn: ["COMPLETED", "CANCELLED"] } },
    });
    assert.equal(twins, 2);

    const roomOnly = await queryWorkOrderQueue(db, {
      facilityId: facility.id,
      departmentId: plant.id,
      spaceIdFilter: new Set([roomC.id]),
    });
    assert.equal(roomOnly.rows.some((row) => row.id === otherRoom.id), false);
    const emptyTeam = await queryWorkOrderQueue(db, {
      facilityId: facility.id,
      departmentId: plant.id,
      spaceIdFilter: new Set(),
    });
    assert.equal(emptyTeam.openCount, 0);

    const plantList = await listWorkOrders(session(facility.id, supervisorUser.id, plant.id, "SUPERVISOR"), {
      facilityId: facility.id,
      departmentId: plant.id,
      client: db,
    });
    assert.equal(plantList.openCount, queue.openCount);
    const dietaryList = await listWorkOrders(session(facility.id, supervisorUser.id, dietary.id, "SUPERVISOR"), {
      facilityId: facility.id,
      departmentId: dietary.id,
      client: db,
    });
    assert.equal(dietaryList.openCount, 0);
    assert.equal(dietaryList.some((row) => row.workOrder.id === coolerRepair.id), true);
    assert.equal(dietaryList.some((row) => row.workOrder.id === otherRoom.id), false);
    await assert.rejects(
      () =>
        listWorkOrders(session(facility.id, techUser.id, dietary.id, "STAFF"), {
          facilityId: facility.id,
          departmentId: dietary.id,
          client: db,
        }),
      /manage|authority|Work Order/i,
    );

    const assigned = await loadAssignedWorkOrdersForJobFlow({
      facilityId: facility.id,
      departmentId: plant.id,
      employeeId: tech.id,
      serviceDayStartsAt: window.start,
      serviceDayEndsAt: window.end,
    });
    assert.equal(assigned.some((row) => row.id === coolerRepair.id), true);
    assert.equal(assigned.some((row) => row.id === otherRoom.id), false);
    assert.equal(assigned.some((row) => row.title === "Done at midnight"), true);
    assert.equal(assigned.some((row) => row.title === "Done next midnight"), false);
    const pmRepair = await db.repair.findUniqueOrThrow({
      where: { id: generated.id },
      select: { id: true, pmOccurrenceId: true },
    });
    assert.equal(pmRepair.pmOccurrenceId, occurrence.id);
    assert.notEqual(pmRepair.id, occurrence.id);

    const items = composeJobFlowItems({ workOrders: assigned, evaluatedAt: now });
    const next = resolveEmployeeNextAction({
      items,
      evaluatedAt: now,
      currentAssignment: null,
      upcomingAssignment: null,
      locationNext: null,
    });
    assert.equal(next.sourceId, coolerRepair.id);
    assert.equal(items.find((item) => item.ownerId === urgent.id)?.attention, "upcoming");
    assert.equal(items.find((item) => item.ownerId === held.id)?.attention, "informational");

    const exceptions = await loadSupervisorAssetExceptions(facility.id, plant.id);
    assert.equal(exceptions.some((item) => item.issueId === issue.id), true);
    assert.equal(exceptions.some((item) => item.workOrderId === linked.id), true);
    assert.equal(exceptions.some((item) => item.workOrderId && !item.assetId), true);

    const facts = {
      departmentIds: [plant.id],
      now,
      timezone: zone,
      runtimeLocations: async () => [],
      capabilities: async () => new Map([[plant.id, { has: new Set(["maintenance.shared"]) }]]),
      callOffs: async () => ({ items: [], dateIso: "2026-12-15", summary: { total: 0, open: 0, covered: 0 } }),
      assetExceptions: async () => {
        throw new Error("synthetic asset read failure");
      },
      workOrders: async () => plantList,
    } as unknown as DashboardFactPack;
    const viewer = {
      role: "FACILITY_ADMINISTRATOR",
      scope: { kind: "DEPARTMENT", departmentId: plant.id },
      scopeDepartmentIds: [plant.id],
      routeFlags: {},
      session: { facilityId: facility.id, role: "FACILITY_ADMINISTRATOR", authKind: "user" },
      departments: [{ id: plant.id, name: "Plant Operations" }],
      operators: {},
      departmentAccess: { [plant.id]: "MANAGE" },
    } as unknown as DashboardViewer;
    const [card, attention] = await Promise.all([
      loadMaintenance({ facts, viewer, size: "M" }),
      loadAttention({ facts, viewer, size: "M" }),
    ]);
    assert.equal(card.state, "ready");
    assert.equal(card.state === "ready" ? card.model.lines.some((line) => line.id === "maintenance-incomplete") : false, true);
    assert.equal(attention.state, "ready");
    const coolerAlert = attention.attention?.find((item) => item.href === `/repairs/${coolerRepair.id}`);
    assert.equal(coolerAlert?.severity, "act_now");
    assert.equal(coolerAlert?.dueAt, now.toISOString());

    const after = {
      repairs: await db.repair.count({ where: { unit: { facilityId: facility.id } } }),
      episodes: await db.coverageEpisode.count({ where: { facilityId: facility.id } }),
      notifications: await db.notification.count({ where: { facilityId: facility.id } }),
      evidence: await db.operationalEvidenceRecord.count({ where: { facilityId: facility.id } }),
      asset: (await db.asset.findUniqueOrThrow({ where: { id: cooler.id } })).status,
      issue: (await db.assetIssue.findUniqueOrThrow({ where: { id: issue.id } })).status,
    };
    assert.deepEqual(after, before);
  } finally {
    await db.$disconnect();
  }
});
