/**
 * Historical Preventive Maintenance on a migrated disposable database.
 * Opt in by pointing DATABASE_URL, DIRECT_URL, and VERIFY_DATABASE_URL at the same
 * disposable database. Owner services perform the completion. Report reads must not write.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { PrismaClient, type RoleKey } from "@prisma/client";
import bcrypt from "bcryptjs";

import { addWorkOrderLabor } from "@/lib/asset-operations/work-order-closeout";
import { completeWorkOrder, updateWorkOrderStatus } from "@/lib/asset-operations/work-order-service";
import type { FacilitySession } from "@/lib/auth";
import { ensureUserFacilityAccessGrant } from "@/lib/facility-access/assert-user-facility-access";
import { loadHistoricalPreventiveMaintenance } from "@/lib/operational-review/historical-preventive-maintenance";
import { presentOperationalReviewDay } from "@/lib/operational-review/present-operational-review-day";
import { skipPmOccurrence } from "@/lib/preventive-maintenance/skip";
import { createPreventiveWorkOrderForOccurrence } from "@/lib/preventive-maintenance/work-order-create";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

import type { OperationalReviewDayViewModel } from "./types";

const PRIOR = "2026-12-13";
const DAY = "2026-12-14";
const LATER = "2026-12-15";
const LEAD = "2026-12-17";
const ZONE = "America/New_York";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const CANCELLED_AT = new Date("2026-12-14T05:02:00.000Z");
const REPLACED_AT = new Date("2026-12-14T15:00:00.000Z");
const COMPLETED_AT = new Date("2026-12-15T05:02:00.000Z");
const SKIPPED_AT = new Date("2026-12-13T16:12:00.000Z");
const PASSWORD = "Tl02f5Preventive!";
const keepSeed = process.env.TL02F5_KEEP_SEED === "1";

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
  role: "MANAGER" | "STAFF" | "FACILITY_ADMINISTRATOR";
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

function reviewModel(
  facilityId: string,
  serviceDate: string,
  rooms: { id: string; name: string }[],
): OperationalReviewDayViewModel {
  return {
    facilityId,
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
  };
}

test("historical preventive maintenance reads keep the owner completion and write nothing", { skip }, async () => {
  const databaseName = sameDisposableTarget();
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const facilityName = `Front Park ${suffix}`;
  const userIds: string[] = [];
  try {
    for (const key of ["MANAGER", "STAFF", "FACILITY_ADMINISTRATOR"] as const) {
      await db.role.upsert({ where: { key }, create: { key, name: key }, update: { isActive: true } });
    }
    const managerRole = await db.role.findUniqueOrThrow({ where: { key: "MANAGER" } });
    const staffRole = await db.role.findUniqueOrThrow({ where: { key: "STAFF" } });
    const adminRole = await db.role.findUniqueOrThrow({ where: { key: "FACILITY_ADMINISTRATOR" } });
    const org = await db.organization.create({ data: { name: `TL02F5 ${suffix}` } });
    const partner = await db.organization.create({ data: { name: `TL02F5 partner ${suffix}` } });
    const facility = await db.facility.create({
      data: { organizationId: org.id, displayName: facilityName, timezone: ZONE },
    });
    const plant = await db.department.create({
      data: { facilityId: facility.id, key: "PLANT", name: "Plant Operations", isActive: true },
    });
    const dietary = await db.department.create({
      data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition", isActive: true },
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
    const dietaryOnly = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: "Servery", spaceType: "SERVICE_AREA" },
    });
    for (const departmentId of [plant.id, dietary.id]) {
      await db.unitSpaceResponsibility.createMany({
        data: [roomC.id, roomD.id].map((spaceId) => ({ spaceId, departmentId })),
      });
    }
    await db.unitSpaceResponsibility.create({ data: { spaceId: dietaryOnly.id, departmentId: dietary.id } });
    const cooler = await db.asset.create({
      data: {
        assetCode: `COOLER-${suffix}`,
        name: "Front Park cooler",
        equipmentType: "REFRIGERATION",
        unitId: unit.id,
        spaceId: roomC.id,
        departmentId: plant.id,
        status: "OPERATIONAL",
      },
    });
    const category = await db.maintenanceCategory.create({
      data: { facilityId: facility.id, key: `cooling-${suffix}`, label: "Cooling" },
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
      return { userId: user.id, employeeId: employee.id };
    }

    const plantEmail = `tl02f5-plant-${suffix}@example.invalid`;
    const dietaryEmail = `tl02f5-dietary-${suffix}@example.invalid`;
    const staffEmail = `tl02f5-staff-${suffix}@example.invalid`;
    const adminEmail = `tl02f5-admin-${suffix}@example.invalid`;
    const plantAccount = await account(plantEmail, managerRole.id, "MANAGER", plant.id);
    const dietaryAccount = await account(dietaryEmail, managerRole.id, "MANAGER", dietary.id);
    await account(staffEmail, staffRole.id, "STAFF", plant.id);
    const adminAccount = await account(adminEmail, adminRole.id, "FACILITY_ADMINISTRATOR", plant.id);
    const manager = session({
      facilityId: facility.id,
      userId: plantAccount.userId,
      departmentId: plant.id,
      role: "MANAGER",
      email: plantEmail,
    });

    async function publishedPlan(name: string, assetId: string) {
      const plan = await db.preventiveMaintenancePlan.create({
        data: { facilityId: facility.id, departmentId: plant.id, assetId, status: "PUBLISHED" },
      });
      const version = await db.preventiveMaintenancePlanVersion.create({
        data: {
          planId: plan.id,
          version: 1,
          status: "PUBLISHED",
          name,
          intervalMonths: 1,
          anchorDate: new Date("2026-12-14T00:00:00.000Z"),
          effectiveDate: new Date("2026-11-01T00:00:00.000Z"),
          generationLeadDays: 2,
          maintenanceCategoryId: category.id,
        },
      });
      return { plan, version };
    }

    const evaporator = await publishedPlan("Inspect evaporator", cooler.id);
    const successor = await db.preventiveMaintenancePlanVersion.create({
      data: {
        planId: evaporator.plan.id,
        version: 2,
        status: "PUBLISHED",
        name: "New successor weekly",
        intervalMonths: 1,
        anchorDate: new Date("2026-12-16T00:00:00.000Z"),
        effectiveDate: new Date("2026-12-16T00:00:00.000Z"),
        maintenanceCategoryId: category.id,
        createdFromVersionId: evaporator.version.id,
      },
    });
    await db.preventiveMaintenancePlanVersion.update({
      where: { id: evaporator.version.id },
      data: { status: "SUPERSEDED" },
    });
    const weekly = await db.preventiveMaintenanceOccurrence.create({
      data: {
        planId: evaporator.plan.id,
        planVersionId: evaporator.version.id,
        scheduledDate: new Date(`${DAY}T00:00:00.000Z`),
        status: "OPEN",
      },
    });
    const skippedOccurrence = await db.preventiveMaintenanceOccurrence.create({
      data: {
        planId: evaporator.plan.id,
        planVersionId: evaporator.version.id,
        scheduledDate: new Date(`${PRIOR}T00:00:00.000Z`),
        status: "OPEN",
      },
    });
    await db.preventiveMaintenanceOccurrence.create({
      data: {
        planId: evaporator.plan.id,
        planVersionId: evaporator.version.id,
        scheduledDate: new Date(`${LEAD}T00:00:00.000Z`),
        status: "OPEN",
      },
    });
    const original = await createPreventiveWorkOrderForOccurrence({
      occurrenceId: weekly.id,
      client: db,
      now: CANCELLED_AT,
    });
    assert.equal(original.created, true);
    assert.equal(original.repair.spaceId, roomC.id);
    await updateWorkOrderStatus(manager, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: original.repair.id,
      toStatus: "CANCELLED",
      comment: "Cancelled before the replacement",
      client: db,
      now: CANCELLED_AT,
    });
    await db.asset.update({ where: { id: cooler.id }, data: { spaceId: roomD.id } });
    const replacement = await createPreventiveWorkOrderForOccurrence({
      occurrenceId: weekly.id,
      client: db,
      now: REPLACED_AT,
    });
    assert.equal(replacement.created, true);
    assert.equal(replacement.repair.spaceId, roomD.id);
    assert.notEqual(replacement.repair.id, original.repair.id);
    await addWorkOrderLabor(manager, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: replacement.repair.id,
      minutes: 15,
      employeeId: plantAccount.employeeId,
      client: db,
    });
    await completeWorkOrder(manager, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: replacement.repair.id,
      workPerformed: "Plant closeout text",
      assetConditionReview: "NO_CHANGE",
      client: db,
      now: COMPLETED_AT,
    });
    await db.asset.update({ where: { id: cooler.id }, data: { spaceId: roomC.id } });
    await skipPmOccurrence(manager, {
      facilityId: facility.id,
      departmentId: plant.id,
      occurrenceId: skippedOccurrence.id,
      reason: "Removed for certified service",
      client: db,
      now: SKIPPED_AT,
    });
    const motorPlan = await publishedPlan("Inspect cooler motor", cooler.id);
    const motor = await db.preventiveMaintenanceOccurrence.create({
      data: {
        planId: motorPlan.plan.id,
        planVersionId: motorPlan.version.id,
        scheduledDate: new Date(`${DAY}T00:00:00.000Z`),
        status: "OPEN",
      },
    });
    await db.asset.update({ where: { id: cooler.id }, data: { spaceId: roomC.id } });
    const waiting = await createPreventiveWorkOrderForOccurrence({
      occurrenceId: motor.id,
      client: db,
      now: new Date("2026-12-12T13:00:00.000Z"),
    });
    await updateWorkOrderStatus(manager, {
      facilityId: facility.id,
      departmentId: plant.id,
      repairId: waiting.repair.id,
      toStatus: "WAITING_ON_VENDOR",
      client: db,
      now: new Date("2026-12-12T18:00:00.000Z"),
    });
    await db.departmentOperatorRelationship.create({
      data: {
        departmentId: plant.id,
        organizationId: partner.id,
        effectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
      },
    });

    const closed = await db.preventiveMaintenanceOccurrence.findUniqueOrThrow({ where: { id: weekly.id } });
    assert.equal(closed.status, "COMPLETED");
    assert.equal(closed.completedAt?.toISOString(), COMPLETED_AT.toISOString());
    assert.equal(closed.completedWorkOrderId, replacement.repair.id);
    assert.equal(closed.planVersionId, evaporator.version.id);
    assert.notEqual(closed.planVersionId, successor.id);
    const storedRepairs = await db.repair.findMany({
      where: { id: { in: [original.repair.id, replacement.repair.id, waiting.repair.id] } },
      select: { id: true, spaceId: true, status: true },
    });
    assert.equal(storedRepairs.find((row) => row.id === original.repair.id)?.spaceId, roomC.id);
    assert.equal(storedRepairs.find((row) => row.id === replacement.repair.id)?.spaceId, roomD.id);
    assert.equal(storedRepairs.find((row) => row.id === waiting.repair.id)?.status, "ON_HOLD");
    assert.equal((await db.asset.findUniqueOrThrow({ where: { id: cooler.id } })).spaceId, roomC.id);

    async function ownerCounts() {
      const where = { facility: { displayName: facilityName } };
      return {
        occurrences: await db.preventiveMaintenanceOccurrence.count({ where: { plan: where } }),
        versions: await db.preventiveMaintenancePlanVersion.count({ where: { plan: where } }),
        repairs: await db.repair.count({ where: { unit: where } }),
        updates: await db.repairUpdate.count({ where: { repair: { unit: where } } }),
        labor: await db.repairLaborEntry.count({ where: { repair: { unit: where } } }),
        evidence: await db.operationalEvidenceRecord.count({ where }),
        notifications: await db.notification.count({ where }),
        outbox: await db.notificationOutbox.count({ where }),
      };
    }

    const readInput = {
      client: db,
      session: manager,
      facilityId: facility.id,
      departmentIds: [plant.id, dietary.id],
      activeDepartmentId: plant.id,
      timeZone: ZONE,
      startServiceDate: PRIOR,
      endServiceDate: LATER,
      now: NOW,
    };
    const before = await ownerCounts();
    const all = await loadHistoricalPreventiveMaintenance(readInput);
    const roomCResult = await loadHistoricalPreventiveMaintenance({ ...readInput, spaceId: roomC.id });
    const roomDResult = await loadHistoricalPreventiveMaintenance({ ...readInput, spaceId: roomD.id });
    const repeated = await loadHistoricalPreventiveMaintenance(readInput);
    const after = await ownerCounts();
    assert.deepEqual(after, before);
    assert.equal(all.status, "evaluated");
    assert.deepEqual(all.rows.map((row) => row.occurrenceKey).sort(), [
      `pm:${motor.id}`,
      `pm:${skippedOccurrence.id}`,
      `pm:${weekly.id}`,
    ].sort());
    assert.equal(all.rows.some((row) => row.label === "New successor weekly"), false);
    const weeklyRow = all.rows.find((row) => row.occurrenceKey === `pm:${weekly.id}`);
    assert.equal(weeklyRow?.label, "Inspect evaporator");
    assert.equal(weeklyRow?.serviceDate, DAY);
    assert.equal(weeklyRow?.ownerStatus, "COMPLETED");
    assert.equal(weeklyRow?.spaceId, roomD.id);
    assert.equal(weeklyRow?.outcomeAt, COMPLETED_AT.toISOString());
    assert.equal(weeklyRow?.repairId, replacement.repair.id);
    assert.equal(JSON.stringify(weeklyRow).includes(original.repair.id), false);
    assert.deepEqual(roomDResult.rows.map((row) => row.occurrenceKey), [`pm:${weekly.id}`]);
    assert.deepEqual(roomCResult.rows.map((row) => [row.occurrenceKey, row.ownerStatus]), [
      [`pm:${motor.id}`, "OPEN"],
    ]);
    assert.equal(roomCResult.rows.some((row) => row.occurrenceKey === `pm:${skippedOccurrence.id}`), false);
    const later = all.rows.filter((row) => row.serviceDate === LATER);
    assert.equal(later.length, 0);
    assert.equal(repeated.rows.map((row) => row.occurrenceKey).join(), all.rows.map((row) => row.occurrenceKey).join());

    const rooms = [{ id: roomC.id, name: "2C" }, { id: roomD.id, name: "2D" }];
    const presented = presentOperationalReviewDay({
      ...reviewModel(facility.id, DAY, rooms),
      preventiveMaintenance: {
        ...all,
        rows: all.rows.filter((row) => row.serviceDate === DAY),
      },
    }, { todayKey: "2026-12-16" });
    assert.equal(presented.preventiveMaintenance?.rows.find((row) => row.occurrenceKey === `pm:${weekly.id}`)?.outcomeAtLabel, "Dec 15, 12:02 AM");
    assert.equal(presented.workOrders, null);

    const dietaryRead = await loadHistoricalPreventiveMaintenance({
      ...readInput,
      session: session({
        facilityId: facility.id,
        userId: dietaryAccount.userId,
        departmentId: dietary.id,
        role: "MANAGER",
        email: dietaryEmail,
      }),
      departmentIds: [dietary.id, plant.id],
      activeDepartmentId: dietary.id,
    });
    assert.equal(dietaryRead.status, "withheld");
    assert.equal(JSON.stringify(dietaryRead).includes("Inspect evaporator"), false);
    const unresolved = await loadHistoricalPreventiveMaintenance({
      ...readInput,
      session: session({
        facilityId: facility.id,
        userId: plantAccount.userId,
        departmentId: null,
        role: "MANAGER",
        email: plantEmail,
      }),
      activeDepartmentId: null,
    });
    assert.equal(unresolved.status, "withheld");
    assert.equal(unresolved.rows.length, 0);
    const facilityView = await loadHistoricalPreventiveMaintenance({
      ...readInput,
      session: session({
        facilityId: facility.id,
        userId: adminAccount.userId,
        departmentId: plant.id,
        role: "FACILITY_ADMINISTRATOR",
        email: adminEmail,
      }),
      activeDepartmentId: null,
    });
    assert.equal(facilityView.rows.length, 3);
    const restricted = await loadHistoricalPreventiveMaintenance({
      ...readInput,
      session: session({
        facilityId: facility.id,
        userId: adminAccount.userId,
        departmentId: dietary.id,
        role: "FACILITY_ADMINISTRATOR",
        email: adminEmail,
      }),
      activeDepartmentId: null,
    });
    assert.equal(restricted.status, "withheld");
    assert.equal(JSON.stringify(restricted).includes("Inspect evaporator"), false);
    const neighbor = await loadHistoricalPreventiveMaintenance({
      ...readInput,
      departmentIds: [],
      spaceId: dietaryOnly.id,
    });
    assert.equal(neighbor.status, "withheld");
    assert.equal(neighbor.rows.length, 0);

    // Keep the pointer and the room valid to isolate the version and time checks.
    const restore = new Error("Rollback independent PM evidence probes");
    await assert.rejects(db.$transaction(async (tx) => {
      const readCheck = async (id: string) => {
        const result = await loadHistoricalPreventiveMaintenance({ ...readInput, client: tx });
        assert.equal(result.status, "evaluated");
        const check = result.rows.find((row) => row.occurrenceKey === `pm:${id}`);
        assert.ok(check);
        return check;
      };
      const clean = await readCheck(weekly.id);
      assert.equal(clean.repairId, replacement.repair.id);
      assert.equal(clean.disclosure, null);
      await tx.preventiveMaintenanceOccurrence.update({
        where: { id: motor.id }, data: { planVersionId: evaporator.version.id },
      });
      const badPin = await readCheck(motor.id);
      assert.equal(badPin.label, "Pinned check unavailable");
      assert.equal(badPin.ownerStatus, "OPEN");
      assert.equal(badPin.spaceId, roomC.id);

      await tx.repair.update({
        where: { id: replacement.repair.id }, data: { completedAt: new Date("2026-12-14T22:03:00Z") },
      });
      const disagreement = await readCheck(weekly.id);
      await tx.repair.update({
        where: { id: replacement.repair.id }, data: { completedAt: null },
      });
      const missing = await readCheck(weekly.id);
      for (const check of [disagreement, missing]) {
        assert.equal(check.ownerStatus, "COMPLETED");
        assert.equal(check.outcomeAt, COMPLETED_AT.toISOString());
        assert.equal(check.spaceId, roomD.id);
      }
      assert.deepEqual({
        invalidPinLink: badPin.repairId,
        conflictingTimeDisclosed: Boolean(disagreement.disclosure),
        missingTimeDisclosed: Boolean(missing.disclosure),
      }, {
        invalidPinLink: null,
        conflictingTimeDisclosed: true,
        missingTimeDisclosed: true,
      });
      throw restore;
    }, { timeout: 15_000 }), (error) => error === restore);
    assert.deepEqual(await loadHistoricalPreventiveMaintenance(readInput), all);
    assert.deepEqual(await ownerCounts(), before);

    // Exercise real relations inside a rolled-back transaction. Preserve the browser seed.
    const rollback = new Error("End PM report scope probe");
    await assert.rejects(db.$transaction(async (tx) => {
      await tx.unitSpaceResponsibility.deleteMany({ where: { spaceId: roomD.id, departmentId: plant.id } });
      await tx.repair.update({
        where: { id: waiting.repair.id },
        data: { responsibleDepartmentId: dietary.id },
      });
      await tx.preventiveMaintenanceOccurrence.update({
        where: { id: weekly.id },
        data: { planVersionId: motorPlan.version.id, completedWorkOrderId: null },
      });
      const scoped = await loadHistoricalPreventiveMaintenance({
        ...readInput,
        session: { ...manager, uid: adminAccount.userId, role: "FACILITY_ADMINISTRATOR" },
        activeDepartmentId: null,
        client: tx,
        spaceId: roomD.id,
      });
      const whole = await loadHistoricalPreventiveMaintenance({ ...readInput, client: tx });
      const completed = whole.rows.find((row) => row.occurrenceKey === `pm:${weekly.id}`);
      const transferred = whole.rows.find((row) => row.occurrenceKey === `pm:${motor.id}`);
      assert.deepEqual({
        roomCount: scoped.rows.length,
        roomStatus: scoped.status,
        keepsOwnerOutcome: completed?.outcomeAt,
        pinWithheld: completed?.label === "Pinned check unavailable",
        completionLink: completed?.repairId,
        disclosed: Boolean(completed?.disclosure),
        transferredLink: transferred?.repairId,
        ownerCount: whole.rows.length,
      }, {
        roomCount: 0,
        roomStatus: "withheld",
        keepsOwnerOutcome: COMPLETED_AT.toISOString(),
        pinWithheld: true,
        completionLink: null,
        disclosed: true,
        transferredLink: null,
        ownerCount: 3,
      });
      throw rollback;
    }, { timeout: 15_000 }), (error) => error === rollback);
    assert.deepEqual(await loadHistoricalPreventiveMaintenance(readInput), all);
    assert.deepEqual(await ownerCounts(), before);

    if (keepSeed) {
      const directory = join(process.cwd(), "tmp");
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "tl02f5-browser.json"), JSON.stringify({
        databaseName,
        facilityId: facility.id,
        password: PASSWORD,
        plantEmail,
        dietaryEmail,
        staffEmail,
        adminEmail,
        roomCId: roomC.id,
        roomDId: roomD.id,
        weeklyId: weekly.id,
        replacementId: replacement.repair.id,
      }, null, 2));
    }
  } finally {
    if (!keepSeed) {
      const where = { facility: { displayName: facilityName } };
      await db.workOrderResponseHistory.deleteMany({ where: { repair: { unit: where } } });
      await db.notificationDelivery.deleteMany({ where: { notificationRecipient: { notification: where } } });
      await db.notificationRecipient.deleteMany({ where: { notification: where } });
      await db.notification.deleteMany({ where });
      await db.notificationOutbox.deleteMany({ where });
      await db.repairLaborEntry.deleteMany({ where: { repair: { unit: where } } });
      await db.repairUpdate.deleteMany({ where: { repair: { unit: where } } });
      await db.repair.deleteMany({ where: { unit: where } });
      await db.preventiveMaintenanceOccurrence.deleteMany({ where: { plan: where } });
      await db.preventiveMaintenancePlanVersion.deleteMany({ where: { plan: where } });
      await db.preventiveMaintenancePlan.deleteMany({ where });
      await db.assetStatusHistory.deleteMany({ where: { asset: { unit: where } } });
      await db.asset.deleteMany({ where: { unit: where } });
      await db.departmentOperatorRelationship.deleteMany({ where: { department: where } });
      await db.unitSpaceResponsibility.deleteMany({ where: { space: where } });
      await db.unitSpace.deleteMany({ where });
      await db.unit.deleteMany({ where });
      await db.employeeDepartment.deleteMany({ where: { employee: where } });
      await db.employee.deleteMany({ where });
      await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { userId: { in: userIds } } } });
      await db.userFacilityAccess.deleteMany({ where: { userId: { in: userIds } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
      await db.maintenanceCategory.deleteMany({ where });
      await db.department.deleteMany({ where });
      await db.facility.deleteMany({ where: { displayName: facilityName } });
      await db.organization.deleteMany({ where: { name: { contains: suffix } } });
    }
    await db.$disconnect();
  }
});
