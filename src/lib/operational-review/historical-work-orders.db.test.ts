/**
 * Historical Work Orders on a migrated disposable database.
 * Opt in by pointing DATABASE_URL, DIRECT_URL, and VERIFY_DATABASE_URL at the same
 * disposable database. Report reads must not write owner rows.
 * The service stamps a close on the supplied clock. A status observation is stored
 * at the database clock, then this test moves that stamp to the historical instant
 * and labels it as a seeded observation time.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { PrismaClient, type RoleKey } from "@prisma/client";
import bcrypt from "bcryptjs";

import type { FacilitySession } from "@/lib/auth";
import { ensureUserFacilityAccessGrant } from "@/lib/facility-access/assert-user-facility-access";
import { loadAssetTimeline } from "@/lib/asset-operations/history";
import { loadLocationHistory } from "@/lib/audit/location-history";
import { createWorkOrder, updateWorkOrderStatus } from "@/lib/asset-operations/work-order-service";
import { loadHistoricalWorkOrderActivity } from "@/lib/operational-review/historical-work-orders";
import { presentOperationalReviewDay } from "@/lib/operational-review/present-operational-review-day";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

import type { OperationalReviewDayViewModel, ReviewWorkOrderActivity, ReviewWorkOrderEvent } from "./types";

const PRIOR = "2026-12-13";
const DAY = "2026-12-14";
const LATER = "2026-12-15";
const ZONE = "America/New_York";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const REQUESTED_A = new Date("2026-12-14T04:55:00.000Z");
const DUE_A = new Date("2026-12-14T04:58:00.000Z");
const CANCELLED_A = new Date("2026-12-14T05:02:00.000Z");
const REQUESTED_B = new Date("2026-12-14T15:00:00.000Z");
const HOLD_B = new Date("2026-12-14T16:00:00.000Z");
const PROGRESS_B = new Date("2026-12-14T16:30:00.000Z");
const COMPLETED_B = new Date("2026-12-14T17:14:00.000Z");
const DUE_B = new Date("2026-12-14T17:08:00.000Z");
const PASSWORD = "Tl02f4WorkOrders!";
const keepSeed = process.env.TL02F4_KEEP_SEED === "1";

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
  departmentId: string;
  role: "SUPERVISOR" | "STAFF" | "FACILITY_ADMINISTRATOR";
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

function dayModel(
  serviceDate: string,
  events: ReviewWorkOrderEvent[],
  rooms: { id: string; name: string }[],
): OperationalReviewDayViewModel {
  return {
    facilityId: "f",
    facilityLabel: "Front Park",
    departmentId: "p",
    departmentIds: ["p"],
    serviceDate,
    timezone: ZONE,
    locations: rooms.map((room) => ({
      spaceId: room.id,
      parentUnitId: "north",
      parentUnitLabel: "North",
      displayLabel: room.name,
      displayLabelIsHistorical: false,
    })),
    evidence: { availability: { status: "evaluated", reason: null }, occurrences: [] },
    coverage: { availability: { status: "evaluated", reason: null }, slots: [], assignments: [] },
    cycles: { availability: { status: "evaluated", reason: null }, versions: [] },
    milestones: { availability: { status: "evaluated", reason: null }, items: [] },
    presence: { scheduled: [], exceptions: [], attendanceClaimed: false },
    work: { availability: { status: "unavailable", reason: "unsupported_work_history" } },
    assets: { availability: { status: "evaluated", reason: null }, impacts: [] },
    menu: { availability: { status: "evaluated", reason: null }, findings: [] },
    workOrders: { status: "evaluated", message: null, limitation: null, events },
  };
}

test("historical work order reads keep the recorded close and write nothing", { skip }, async () => {
  const databaseName = sameDisposableTarget();
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const facilityName = `Front Park ${suffix}`;
  const userIds: string[] = [];
  try {
    for (const key of ["SUPERVISOR", "STAFF", "FACILITY_ADMINISTRATOR"] as const) {
      await db.role.upsert({ where: { key }, create: { key, name: key }, update: { isActive: true } });
    }
    const adminRole = await db.role.findUniqueOrThrow({ where: { key: "FACILITY_ADMINISTRATOR" } });
    const supervisorRole = await db.role.findUniqueOrThrow({ where: { key: "SUPERVISOR" } });
    const staffRole = await db.role.findUniqueOrThrow({ where: { key: "STAFF" } });
    const org = await db.organization.create({ data: { name: `TL02F4 ${suffix}` } });
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: facilityName, timezone: ZONE },
    });
    const plant = await db.department.create({
      data: { facilityId: facility.id, key: "PLANT", name: "Plant Operations", isActive: true },
    });
    const dietary = await db.department.create({
      data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition", isActive: true },
    });
    const evs = await db.department.create({
      data: { facilityId: facility.id, key: "EVS", name: "Environmental Services", isActive: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: `North ${suffix}`, unitType: "SERVERY", hierarchyRole: "NEIGHBORHOOD" },
    });
    const roomC = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: "2C", spaceType: "SERVICE_AREA" },
    });
    const roomD = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: "2D", spaceType: "SERVICE_AREA" },
    });
    for (const departmentId of [plant.id, dietary.id]) {
      await db.unitSpaceResponsibility.createMany({
        data: [roomC.id, roomD.id].map((spaceId) => ({ spaceId, departmentId })),
      });
    }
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
    const issue = await db.assetIssue.create({
      data: {
        issueCode: `AI-${suffix}`,
        facilityId: facility.id,
        departmentId: plant.id,
        unitId: unit.id,
        spaceId: roomC.id,
        assetId: cooler.id,
        summary: "Cooler temperature changed",
        description: "Separate from the repair close",
        status: "TRIAGED",
        observedAt: REQUESTED_B,
      },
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

    const plantEmail = `tl02f4-plant-${suffix}@example.invalid`;
    const dietaryEmail = `tl02f4-dietary-${suffix}@example.invalid`;
    const requesterEmail = `tl02f4-requester-${suffix}@example.invalid`;
    const techEmail = `tl02f4-tech-${suffix}@example.invalid`;
    const restrictedEmail = `tl02f4-restricted-${suffix}@example.invalid`;
    const adminEmail = `tl02f4-admin-${suffix}@example.invalid`;
    const adminUserId = await account(adminEmail, adminRole.id, "FACILITY_ADMINISTRATOR", plant.id);
    const plantUserId = await account(plantEmail, supervisorRole.id, "SUPERVISOR", plant.id);
    const dietaryUserId = await account(dietaryEmail, supervisorRole.id, "SUPERVISOR", dietary.id);
    const requesterUserId = await account(requesterEmail, staffRole.id, "STAFF", dietary.id);
    const techUserId = await account(techEmail, staffRole.id, "STAFF", plant.id);
    await account(restrictedEmail, staffRole.id, "STAFF", evs.id);
    const plantSession = session({
      facilityId: facility.id, userId: plantUserId, departmentId: plant.id, role: "SUPERVISOR", email: plantEmail,
    });
    const dietarySession = session({
      facilityId: facility.id, userId: dietaryUserId, departmentId: dietary.id, role: "SUPERVISOR", email: dietaryEmail,
    });

    const cancelled = await createWorkOrder(dietarySession, {
      client: db,
      now: REQUESTED_A,
      facilityId: facility.id,
      departmentId: dietary.id,
      responsibleDepartmentId: plant.id,
      unitId: unit.id,
      spaceId: roomC.id,
      assetId: cooler.id,
      title: "Repair cooler A",
      description: "Requested from Food and Nutrition",
      dueAt: DUE_A,
    });
    // The fixture supplies a historical request clock. Align its sole creation observation
    // while it is still the only update, before writing any later status.
    await db.repairUpdate.updateMany({ where: { repairId: cancelled.id }, data: { updatedAt: REQUESTED_A } });
    await updateWorkOrderStatus(plantSession, {
      client: db,
      now: CANCELLED_A,
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: cancelled.id,
      toStatus: "CANCELLED",
      comment: "Owner cancelled the first cooler repair",
    });
    const completed = await createWorkOrder(plantSession, {
      client: db,
      now: REQUESTED_B,
      facilityId: facility.id,
      departmentId: plant.id,
      responsibleDepartmentId: plant.id,
      unitId: unit.id,
      spaceId: roomC.id,
      assetId: cooler.id,
      title: "Repair cooler B",
      description: "Second cooler repair",
      dueAt: DUE_B,
    });
    await db.repairUpdate.updateMany({ where: { repairId: completed.id }, data: { updatedAt: REQUESTED_B } });
    await updateWorkOrderStatus(plantSession, {
      client: db,
      now: HOLD_B,
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: completed.id,
      toStatus: "ON_HOLD",
      holdReason: "WAITING_FOR_PART",
      comment: "Internal gasket note",
    });
    await updateWorkOrderStatus(plantSession, {
      client: db,
      now: PROGRESS_B,
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: completed.id,
      toStatus: "IN_PROGRESS",
    });
    await updateWorkOrderStatus(plantSession, {
      client: db,
      now: COMPLETED_B,
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: completed.id,
      toStatus: "COMPLETED",
    });
    await db.repairUpdate.updateMany({
      where: { repairId: completed.id, statusAfterUpdate: "ON_HOLD" },
      data: { updatedAt: HOLD_B },
    });
    await db.repairUpdate.updateMany({
      where: { repairId: completed.id, statusAfterUpdate: "IN_PROGRESS" },
      data: { updatedAt: PROGRESS_B },
    });
    const locationOnly = await createWorkOrder(plantSession, {
      client: db,
      now: REQUESTED_B,
      facilityId: facility.id,
      departmentId: plant.id,
      responsibleDepartmentId: plant.id,
      unitId: unit.id,
      spaceId: roomC.id,
      title: "Location only cooler check",
      description: "No asset",
    });
    const unitOnly = await createWorkOrder(plantSession, {
      client: db,
      now: REQUESTED_B,
      facilityId: facility.id,
      departmentId: plant.id,
      responsibleDepartmentId: plant.id,
      unitId: unit.id,
      spaceId: null,
      title: "Unit only cooler check",
      description: "No room",
    });
    const replacement = await createWorkOrder(plantSession, {
      client: db,
      now: REQUESTED_B,
      facilityId: facility.id,
      departmentId: plant.id,
      responsibleDepartmentId: plant.id,
      unitId: unit.id,
      spaceId: roomD.id,
      assetId: cooler.id,
      title: "Replacement cooler repair",
      description: "Separate work order for the same preventive occurrence",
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
        scheduledDate: new Date("2026-12-14T00:00:00.000Z"),
        status: "OPEN",
      },
    });
    await db.repair.update({ where: { id: cancelled.id }, data: { pmOccurrenceId: occurrence.id } });
    await db.repair.update({ where: { id: replacement.id }, data: { pmOccurrenceId: occurrence.id } });
    await db.asset.update({ where: { id: cooler.id }, data: { spaceId: roomD.id } });
    await db.repair.update({
      where: { id: cancelled.id },
      data: { title: "Repair cooler A edited" },
    });
    await db.repairUpdate.create({
      data: {
        repairId: cancelled.id,
        updateText: "Late title edit",
        statusAfterUpdate: "CANCELLED",
        requesterVisible: false,
        updatedAt: new Date("2026-12-15T21:00:00.000Z"),
      },
    });

    const storedA = await db.repair.findUniqueOrThrow({ where: { id: cancelled.id } });
    const storedB = await db.repair.findUniqueOrThrow({ where: { id: completed.id } });
    assert.equal(storedA.completedAt?.toISOString(), CANCELLED_A.toISOString());
    assert.equal(storedA.status, "CANCELLED");
    assert.equal(storedA.spaceId, roomC.id);
    assert.equal(storedB.completedAt?.toISOString(), COMPLETED_B.toISOString());
    assert.equal(storedB.status, "COMPLETED");
    assert.equal(storedB.spaceId, roomC.id);
    assert.equal((await db.asset.findUniqueOrThrow({ where: { id: cooler.id } })).spaceId, roomD.id);

    async function counts() {
      return {
        repairs: await db.repair.count({ where: { unit: { facilityId: facility.id } } }),
        updates: await db.repairUpdate.count({ where: { repair: { unit: { facilityId: facility.id } } } }),
        labor: await db.repairLaborEntry.count({ where: { repair: { unit: { facilityId: facility.id } } } }),
        issues: await db.assetIssue.count({ where: { facilityId: facility.id } }),
        assets: await db.asset.count({ where: { unit: { facilityId: facility.id } } }),
        pm: await db.preventiveMaintenanceOccurrence.count({ where: { plan: { facilityId: facility.id } } }),
        notifications: await db.notification.count({ where: { facilityId: facility.id } }),
        outbox: await db.notificationOutbox.count({ where: { facilityId: facility.id } }),
      };
    }

    async function read(input: {
      session: FacilitySession;
      departmentIds: string[];
      activeDepartmentId: string | null;
      start: string;
      end: string;
      client?: PrismaClient;
    }): Promise<ReviewWorkOrderActivity> {
      return loadHistoricalWorkOrderActivity({
        client: input.client ?? db,
        session: input.session,
        facilityId: facility.id,
        departmentIds: input.departmentIds,
        activeDepartmentId: input.activeDepartmentId,
        timeZone: ZONE,
        startServiceDate: input.start,
        endServiceDate: input.end,
        now: NOW,
      });
    }

    // Simulate a committed transfer between the two projections of the same request.
    // All changes below are test inputs on this disposable fixture only.
    const writer = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const where = { id: locationOnly.id };
    const original = await db.repair.findUniqueOrThrow({
      where, select: { responsibleDepartmentId: true, requestingDepartmentId: true, updatedAt: true },
    });
    const observed: boolean[][] = [];
    try {
      for (const start of [DAY, PRIOR]) {
        for (const [from, to] of [[plant.id, dietary.id], [dietary.id, plant.id]] as const) {
          await writer.repair.update({
            where, data: { requestingDepartmentId: plant.id, responsibleDepartmentId: from },
          });
          let moved = false;
          const client = db.$extends({
            query: {
              repair: {
                async findMany({ args, query }) {
                  const result = await query(args);
                  if (!moved && args.where?.responsibleDepartmentId) {
                    await writer.repair.update({ where, data: { responsibleDepartmentId: to } });
                    moved = true;
                  }
                  return result;
                },
              },
            },
          });
          const report = await read({
            client: client as unknown as PrismaClient,
            session: plantSession, departmentIds: [plant.id], activeDepartmentId: plant.id, start, end: DAY,
          });
          assert.equal(moved, true);
          assert.equal(report.status, "evaluated");
          observed.push(report.events
            .filter((event) => event.repairId === locationOnly.id && event.kind === "requested")
            .map((event) => event.ownerDetail));
        }
      }
    } finally {
      try {
        await writer.repair.update({ where, data: original });
      } finally {
        await writer.$disconnect();
      }
    }

    // Return from hold, then seven ordinary notes that retain the same status.
    const noteIds = Array.from({ length: 9 }, (_, i) => `history-${suffix}-${i}`);
    const openNote = `Internal return ${suffix}`;
    const holdNote = `Internal hold ${suffix}`;
    const ownerOptions = { viewer: plantSession, limit: 40 };
    const requesterOptions = { viewer: dietarySession, limit: 40 };
    const historyChecks: boolean[] = [];
    try {
      await db.repairUpdate.createMany({
        data: noteIds.map((id, i) => ({
          id, repairId: replacement.id, requesterVisible: false,
          updatedAt: new Date(HOLD_B.getTime() + i * 60_000),
          statusAfterUpdate: i === 0 ? "ON_HOLD" as const : "OPEN" as const,
          updateText: i === 0 ? holdNote : i === 1 ? openNote : "Additional note",
        })),
      });
      const place = { facilityId: facility.id, unitId: unit.id, spaceId: roomD.id };
      for (const history of [
        await loadAssetTimeline(cooler.id, ownerOptions),
        await loadLocationHistory({ ...place, ...ownerOptions }),
      ]) {
        historyChecks.push(history.some((row) => row.detail === holdNote));
        historyChecks.push(history.some((row) => row.detail === openNote));
      }
      // Remove the seven additional notes so the privacy check also exercises the old eight-row limit.
      await db.repairUpdate.deleteMany({ where: { id: { in: noteIds.slice(2) }, repairId: replacement.id } });
      const restricted = await loadAssetTimeline(cooler.id, requesterOptions);
      historyChecks.push(!restricted.some((row) => row.detail === holdNote || row.detail === openNote));
      historyChecks.push(!restricted.some((row) => row.href === `/repairs/${replacement.id}`));
      historyChecks.push(restricted.some((row) => row.at.getTime() === CANCELLED_A.getTime() && row.status === "CANCELLED"));
    } finally {
      await db.repairUpdate.deleteMany({ where: { id: { in: noteIds }, repairId: replacement.id } });
    }
    assert.deepEqual(
      { observed, historyChecks },
      { observed: [[true], [false], [true], [false]], historyChecks: Array(7).fill(true) },
    );

    const before = await counts();
    const owner = await read({
      session: plantSession,
      departmentIds: [plant.id, dietary.id, evs.id],
      activeDepartmentId: plant.id,
      start: PRIOR,
      end: DAY,
    });
    const day13 = await read({
      session: plantSession, departmentIds: [plant.id], activeDepartmentId: plant.id, start: PRIOR, end: PRIOR,
    });
    const day14 = await read({
      session: plantSession, departmentIds: [plant.id], activeDepartmentId: plant.id, start: DAY, end: DAY,
    });
    const day15 = await read({
      session: plantSession, departmentIds: [plant.id], activeDepartmentId: plant.id, start: LATER, end: LATER,
    });
    const requester = await read({
      session: session({
        facilityId: facility.id, userId: requesterUserId, departmentId: dietary.id, role: "STAFF", email: requesterEmail,
      }),
      departmentIds: [dietary.id],
      activeDepartmentId: dietary.id,
      start: PRIOR,
      end: DAY,
    });
    const technician = await read({
      session: session({
        facilityId: facility.id, userId: techUserId, departmentId: plant.id, role: "STAFF", email: techEmail,
      }),
      departmentIds: [plant.id],
      activeDepartmentId: plant.id,
      start: PRIOR,
      end: DAY,
    });
    let deniedReads = 0;
    const traced = db.$extends({
      query: {
        repair: {
          findMany({ args, query }) {
            deniedReads += 1;
            return query(args);
          },
        },
      },
    });
    const withheld = await read({
      session: session({
        facilityId: "other-facility", userId: requesterUserId, departmentId: dietary.id, role: "STAFF", email: requesterEmail,
      }),
      departmentIds: [plant.id, dietary.id],
      activeDepartmentId: null,
      start: PRIOR,
      end: DAY,
      client: traced as unknown as PrismaClient,
    });
    const unresolved = await read({
      session: plantSession,
      departmentIds: [plant.id, dietary.id, evs.id],
      activeDepartmentId: null,
      start: PRIOR,
      end: DAY,
      client: traced as unknown as PrismaClient,
    });
    assert.equal(unresolved.status, "withheld");
    assert.deepEqual(unresolved.events, []);
    const again = await read({
      session: session({
        facilityId: facility.id, userId: adminUserId, departmentId: plant.id,
        role: "FACILITY_ADMINISTRATOR", email: adminEmail,
      }),
      departmentIds: [plant.id, dietary.id, evs.id],
      activeDepartmentId: null,
      start: PRIOR,
      end: DAY,
    });
    const after = await counts();
    assert.deepEqual(after, before);
    assert.equal((await db.repair.findUniqueOrThrow({ where: { id: cancelled.id } })).completedAt?.toISOString(), CANCELLED_A.toISOString());
    assert.equal((await db.assetIssue.findUniqueOrThrow({ where: { id: issue.id } })).status, "TRIAGED");
    assert.equal((await db.asset.findUniqueOrThrow({ where: { id: cooler.id } })).status, "OPERATIONAL");
    assert.equal(after.labor, 0);
    assert.equal(after.pm, 1);

    const ownerIds = new Set(owner.events.filter((row) => row.ownerDetail).map((row) => row.occurrenceKey));
    assert.equal(owner.status, "evaluated");
    assert.deepEqual([...ownerIds].sort(), [
      `work-order:${cancelled.id}`,
      `work-order:${completed.id}`,
      `work-order:${locationOnly.id}`,
      `work-order:${unitOnly.id}`,
      `work-order:${replacement.id}`,
    ].sort());
    assert.equal(owner.events.filter((row) => row.ownerDetail && row.kind === "requested").length, 5);
    assert.equal(owner.events.filter((row) => row.kind === "cancelled").length, 1);
    assert.equal(owner.events.filter((row) => row.kind === "completed").length, 1);
    assert.deepEqual(day13.events.filter((row) => row.repairId === cancelled.id).map((row) => row.kind), ["requested"]);
    assert.deepEqual(day14.events.filter((row) => row.repairId === cancelled.id).map((row) => row.kind), ["cancelled"]);
    assert.deepEqual(
      day14.events.filter((row) => row.repairId === completed.id).map((row) => row.kind),
      ["requested", "status_observed", "status_observed", "completed"],
    );
    assert.equal(day14.events.some((row) => row.detail === "Internal gasket note" && row.ownerDetail), true);
    assert.equal(day15.events.length, 0);
    assert.equal(owner.events.find((row) => row.repairId === cancelled.id && row.kind === "cancelled")?.pmOccurrenceId, occurrence.id);
    assert.equal(owner.events.find((row) => row.repairId === replacement.id)?.pmOccurrenceId, occurrence.id);
    assert.notEqual(
      owner.events.find((row) => row.repairId === cancelled.id)?.occurrenceKey,
      owner.events.find((row) => row.repairId === replacement.id)?.occurrenceKey,
    );

    const rooms = [{ id: roomC.id, name: "2C" }, { id: roomD.id, name: "2D" }];
    const presented = presentOperationalReviewDay(dayModel(DAY, day14.events, rooms), { spaceId: roomC.id, todayKey: "2026-12-16" });
    const moved = presentOperationalReviewDay(dayModel(DAY, day14.events, rooms), { spaceId: roomD.id, todayKey: "2026-12-16" });
    const unknown = presentOperationalReviewDay(dayModel(DAY, day14.events, rooms), { spaceId: "missing-room", todayKey: "2026-12-16" });
    const everywhere = presentOperationalReviewDay(dayModel(DAY, day14.events, rooms), { todayKey: "2026-12-16" });
    assert.equal(presented.workOrders?.rows.some((row) => row.repairId === cancelled.id), true);
    assert.equal(presented.workOrders?.rows.some((row) => row.repairId === completed.id), true);
    assert.equal(presented.workOrders?.rows.some((row) => row.repairId === replacement.id), false);
    assert.equal(presented.workOrders?.rows.some((row) => row.repairId === unitOnly.id), false);
    assert.deepEqual(moved.workOrders?.rows.map((row) => row.repairId), [replacement.id]);
    assert.equal(unknown.workOrders?.rows.length, 0);
    assert.equal(everywhere.workOrders?.rows.some((row) => row.repairId === unitOnly.id), true);
    assert.equal(presented.workOrders?.rows.find((row) => row.repairId === completed.id && row.kind === "completed")?.href, `/repairs/${completed.id}`);

    assert.equal(requester.events.some((row) => row.repairId === completed.id), false);
    assert.equal(requester.events.some((row) => row.detail === "Internal gasket note" || row.detail === "Late title edit"), false);
    assert.equal(requester.events.every((row) => row.ownerDetail === false && row.detail == null), true);
    assert.equal(requester.events.some((row) => row.repairId === cancelled.id && row.kind === "cancelled"), true);
    assert.equal(technician.events.some((row) => row.repairId === cancelled.id), false);
    assert.equal(technician.events.some((row) => row.detail === "Internal gasket note"), false);
    assert.equal(technician.events.some((row) => row.repairId === completed.id && row.kind === "completed" && row.ownerDetail === false), true);
    assert.equal(withheld.status, "withheld");
    assert.equal(withheld.events.length, 0);
    assert.equal(deniedReads, 0);
    assert.equal(again.events.length, owner.events.length);

    if (keepSeed) {
      const directory = join(process.cwd(), "tmp");
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "tl02f4-browser.json"), JSON.stringify({
        databaseName,
        facilityId: facility.id,
        password: PASSWORD,
        plantEmail,
        requesterEmail,
        techEmail,
        restrictedEmail,
        roomCId: roomC.id,
        roomDId: roomD.id,
        cancelledId: cancelled.id,
        completedId: completed.id,
        replacementId: replacement.id,
      }, null, 2));
    }
  } finally {
    if (!keepSeed) {
      await db.workOrderResponseHistory.deleteMany({ where: { repair: { unit: { facility: { displayName: facilityName } } } } });
      await db.notificationDelivery.deleteMany({ where: { notificationRecipient: { notification: { facility: { displayName: facilityName } } } } });
      await db.notificationRecipient.deleteMany({ where: { notification: { facility: { displayName: facilityName } } } });
      await db.notification.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.notificationOutbox.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.repairLaborEntry.deleteMany({ where: { repair: { unit: { facility: { displayName: facilityName } } } } });
      await db.repairUpdate.deleteMany({ where: { repair: { unit: { facility: { displayName: facilityName } } } } });
      await db.repair.deleteMany({ where: { unit: { facility: { displayName: facilityName } } } });
      await db.preventiveMaintenanceOccurrence.deleteMany({ where: { plan: { facility: { displayName: facilityName } } } });
      await db.preventiveMaintenancePlanVersion.deleteMany({ where: { plan: { facility: { displayName: facilityName } } } });
      await db.preventiveMaintenancePlan.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.assetIssue.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.assetStatusHistory.deleteMany({ where: { asset: { unit: { facility: { displayName: facilityName } } } } });
      await db.asset.deleteMany({ where: { unit: { facility: { displayName: facilityName } } } });
      await db.unitSpaceResponsibility.deleteMany({ where: { space: { facility: { displayName: facilityName } } } });
      await db.unitSpace.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.unit.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.employeeDepartment.deleteMany({ where: { employee: { facility: { displayName: facilityName } } } });
      await db.employee.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { userId: { in: userIds } } } });
      await db.userFacilityAccess.deleteMany({ where: { userId: { in: userIds } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
      await db.maintenanceCategory.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.department.deleteMany({ where: { facility: { displayName: facilityName } } });
      await db.facility.deleteMany({ where: { displayName: facilityName } });
      await db.organization.deleteMany({ where: { name: { contains: suffix } } });
    }
    await db.$disconnect();
  }
});
