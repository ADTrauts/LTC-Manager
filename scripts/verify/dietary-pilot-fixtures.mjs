#!/usr/bin/env node
import { prepareCanonicalOfflineFixture } from "./canonical-offline-fixtures.mjs";
import { pilotTimeZone, prepareTimelineLunchFixture } from "./timeline-lunch-fixture.mjs";
/**
 * Synthetic fixtures for Dietary V1 integrated pilot certification.
 * Disposable VERIFY_DATABASE_URL only. Never prints credentials.
 */
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import bcrypt from "bcryptjs";
import { activateFixtureAccount, linkFixtureAccount } from "./fixture-account.mjs";
import { PrismaClient } from "@prisma/client";

import { assertDisposableDatabaseUrl } from "./lib/database-target.mjs";
import { prepareAssignmentBoardRoom } from "./assignment-board-fixture.mjs";
import { tsImport } from "tsx/esm/api";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ARTIFACT_DIR = join(ROOT, "tmp", "dietary-pilot-artifacts");
const FIXTURE_PATH =
  process.env.DIETARY_PILOT_FIXTURE_PATH || join(ARTIFACT_DIR, "fixtures.json");
const PINS_PATH = process.env.DIETARY_PILOT_PINS_PATH || join(ARTIFACT_DIR, "pins.env");

const SYNTHETIC_PASSWORD = process.env.SEED_DEMO_PASSWORD;
const AUTH_SECRET = process.env.AUTH_SECRET;
if (!SYNTHETIC_PASSWORD || !AUTH_SECRET) {
  console.error("dietary-pilot-fixtures: SEED_DEMO_PASSWORD and AUTH_SECRET are required");
  process.exit(1);
}

function serviceDateUtc(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function pinDigest(facilityId, pin) {
  return createHmac("sha256", AUTH_SECRET).update(`${facilityId}:${pin.trim()}`).digest("hex");
}

async function upsertUser(db, { email, displayName, roleKey, facilityId, primaryDepartmentId }) {
  const role = await db.role.findUniqueOrThrow({ where: { key: roleKey } });
  const passwordHash = await bcrypt.hash(SYNTHETIC_PASSWORD, 12);
  const user = await db.user.upsert({
    where: { email },
    update: {
      displayName,
      facilityId,
      roleId: role.id,
      passwordHash,
      isActive: true,
      primaryDepartmentId,
      sessionVersion: 0,
    },
    create: {
      email,
      displayName,
      facilityId,
      roleId: role.id,
      passwordHash,
      isActive: true,
      primaryDepartmentId,
    },
    select: { id: true, email: true },
  });
  return activateFixtureAccount(db, user, { facilityId, roleKey });
}

async function ensureEmployee(db, input) {
  const existing = await db.employee.findFirst({
    where: { facilityId: input.facilityId, email: input.email },
    select: { id: true },
  });
  const data = {
    firstName: input.firstName,
    lastName: input.lastName,
    status: "ACTIVE",
    primaryDepartmentId: input.dietaryId,
    roleType: input.roleType ?? "STAFF",
    primaryUnitId: input.primaryUnitId ?? null,
    pinDigest: input.pinDigest ?? undefined,
    sessionVersion: 0,
  };
  if (existing) {
    return db.employee.update({ where: { id: existing.id }, data, select: { id: true } });
  }
  return db.employee.create({
    data: {
      facilityId: input.facilityId,
      email: input.email,
      ...data,
    },
    select: { id: true },
  });
}

async function ensureDeptMembership(db, employeeId, departmentId) {
  await db.employeeDepartment.upsert({
    where: { employeeId_departmentId: { employeeId, departmentId } },
    update: {},
    create: { employeeId, departmentId, roleType: "STAFF" },
  });
}

// Past, one-day assignments keep this duplicate-name exercise out of today's work,
// yesterday's tablet report and the offline pilot. Only use the guarded pilot DB.
async function prepareRoomHistory(db, session, facilityTimezone, serviceDate, createLogAttachment) {
  const loadModule = createRequire(import.meta.url);
  const { resolveLogRequirementsForAttachment } = loadModule("../../src/lib/canonical-logs/resolve-log-requirements.ts");
  const { submitCanonicalLogSubmission } = loadModule("../../src/lib/canonical-logs/submit-canonical-log.ts");
  const { addServiceDateKey } = loadModule("../../src/lib/operational-review/service-date-range.ts");
  const { facilityId, primaryDepartmentId: departmentId } = session;
  const day = addServiceDateKey(serviceDate, -14);
  const issuedAt = serviceDateUtc(addServiceDateKey(day, -1));
  const form = await db.catalogLogDefinition.create({
    data: {
      stableKey: "pilot_room_count", name: "Pilot room count", status: "PUBLISHED", purposeType: "LOG",
      fields: { create: { fieldKey: "count", label: "Count", fieldType: "NUMBER", displaySequence: 1 } },
    },
  });
  const floor = await db.unit.create({
    data: { facilityId, name: "Records pilot floor", hierarchyRole: "FLOOR", unitType: "OTHER" },
  });
  const rooms = [];
  for (let i = 0; i < 17; i++) {
    const parent = i === 1 ? "1B Lighthouse" : "Pilot neighborhood " + (i + 1);
    const unit = await db.unit.create({
      data: { facilityId, parentUnitId: floor.id, name: parent, hierarchyRole: "NEIGHBORHOOD", unitType: "RESIDENT_AREA" },
    });
    for (const name of i < 2 ? ["Servery", "Dining Room", "Room 101"] : ["Servery"]) {
      const room = await db.unitSpace.create({
        data: {
          facilityId, unitId: unit.id, name, spaceType: name === "Room 101" ? "PATIENT_ROOM" : "SERVICE_AREA",
          responsibilities: { create: { departmentId } },
        },
      });
      const attachment = await createLogAttachment(db, {
        facilityId, departmentId, catalogDefinitionId: form.id, target: { kind: "SPACE", spaceId: room.id },
        timingMode: "DAILY_WINDOWS", allowAdHoc: true, effectiveFromKey: day, effectiveToKey: day,
        dailyWindows: [{ label: "Morning", startLocal: "09:00", endLocal: "10:00" }],
      });
      const [slot] = resolveLogRequirementsForAttachment({
        attachment, operationalDateKey: day, facilityTimezone, now: serviceDateUtc(serviceDate),
        publishedCycles: [], existingRecords: [],
      });
      if (!slot?.windowStartsAt) throw new Error("Pilot room check did not resolve.");
      const submit = (valueNumber, adHoc) => {
        const at = new Date(slot.windowStartsAt.getTime() + (adHoc ? 30 : 15) * 60_000);
        return submitCanonicalLogSubmission(session, {
          client: db, facilityId, departmentId, logAttachmentId: attachment.id, operationalDateKey: day,
          adHoc, occurredAt: at, now: at, values: [{ fieldKey: "count", valueNumber }],
          ...(!adHoc && {
            requirementKey: slot.requirementKey, cycleLabel: slot.cycleLabel,
            windowStartLocal: slot.windowStartLocal, windowEndLocal: slot.windowEndLocal,
          }),
        });
      };
      const scheduledValue = 210 + rooms.length, eventValue = 310 + rooms.length;
      const scheduled = await submit(scheduledValue, false);
      const event = await submit(eventValue, true);
      rooms.push({ id: room.id, name, parent, scheduledId: scheduled.id, scheduledValue, eventId: event.id, eventValue });
    }
  }
  // This synthetic revision already existed on the service day. A revision made
  // today would correctly be treated as unavailable history for that day.
  await db.logAttachment.updateMany({
    where: { facilityId, departmentId, catalogDefinitionId: form.id },
    data: { createdAt: issuedAt, updatedAt: issuedAt },
  });
  return { day, end: addServiceDateKey(day, 1), formName: form.name, rooms };
}

// The two filters each exclude a real reading. A recheck in tomorrow's window
// belongs to today's pending record and must leave that later check unanswered.
async function prepareEquipmentHistory(db, session, facilityTimezone, serviceDate, createLogAttachment, unitId, spaceId) {
  const loadModule = createRequire(import.meta.url);
  const { resolveLogRequirementsForAttachment } = loadModule("../../src/lib/canonical-logs/resolve-log-requirements.ts");
  const { submitCanonicalLogSubmission } = loadModule("../../src/lib/canonical-logs/submit-canonical-log.ts");
  const { addServiceDateKey } = loadModule("../../src/lib/operational-review/service-date-range.ts");
  const { facilityId, primaryDepartmentId: departmentId } = session;
  const day = addServiceDateKey(serviceDate, -8);
  const nextDay = addServiceDateKey(day, 1);
  const issuedAt = serviceDateUtc(addServiceDateKey(day, -1));
  const cooler = (name, assetCode) => db.asset.create({
    data: { unitId, spaceId, departmentId, assetCode, name, equipmentType: "COOLER" },
  });
  const form = (name, stableKey) => db.catalogLogDefinition.create({
    data: {
      stableKey, name, status: "PUBLISHED", purposeType: "LOG",
      fields: { create: {
        fieldKey: "temperature", label: "Temperature", fieldType: "NUMBER", displaySequence: 1, unitLabel: "F",
        maxNumber: 41, correctiveActionTrigger: true, correctiveActionRequired: false,
      } },
    },
  });
  const target = await cooler("Lighthouse cooler", "PILOT-2B-1");
  const other = await cooler("Harbor cooler", "PILOT-2B-2");
  const check = await form("Pilot cooler check", "pilot_cooler_check");
  const alternate = await form("Pilot backup thermometer", "pilot_backup_thermometer");
  const assign = (asset, definition, end) => createLogAttachment(db, {
    facilityId, departmentId, catalogDefinitionId: definition.id, target: { kind: "ASSET", assetId: asset.id },
    timingMode: "DAILY_WINDOWS", allowAdHoc: false, effectiveFromKey: day, effectiveToKey: end,
    dailyWindows: [{ label: "Lunch", startLocal: "11:00", endLocal: "12:00" }],
  });
  const primary = await assign(target, check, nextDay);
  const otherAsset = await assign(other, check, day);
  const otherForm = await assign(target, alternate, day);
  // The disposable revisions predate both service days, just like the room fixture.
  await db.logAttachment.updateMany({
    where: { facilityId, departmentId, id: { in: [primary.id, otherAsset.id, otherForm.id] } },
    data: { createdAt: issuedAt, updatedAt: issuedAt },
  });
  const submit = (attachment, operationalDateKey, valueNumber, followsRecordId) => {
    const [slot] = resolveLogRequirementsForAttachment({
      attachment, operationalDateKey, facilityTimezone, now: serviceDateUtc(serviceDate),
      publishedCycles: [], existingRecords: [],
    });
    if (!slot?.windowStartsAt) throw new Error("Pilot equipment check did not resolve.");
    const at = new Date(slot.windowStartsAt.getTime() + 15 * 60_000);
    return submitCanonicalLogSubmission(session, {
      client: db, facilityId, departmentId, logAttachmentId: attachment.id, operationalDateKey,
      occurredAt: at, now: at, values: [{ fieldKey: "temperature", valueNumber }],
      ...(followsRecordId ? { followsRecordId } : {
        requirementKey: slot.requirementKey, cycleLabel: slot.cycleLabel,
        windowStartLocal: slot.windowStartLocal, windowEndLocal: slot.windowEndLocal,
      }),
    });
  };
  const value = 55, otherValue = 37, otherFormValue = 36, recheckValue = 38;
  const pending = await submit(primary, day, value);
  const neighbor = await submit(otherAsset, day, otherValue);
  const backup = await submit(otherForm, day, otherFormValue);
  const recheck = await submit(primary, nextDay, recheckValue, pending.id);
  if (pending.status !== "NEEDS_REVIEW" || !pending.outOfStandard ||
      [neighbor, backup, recheck].some(row => row.status !== "COMPLETED") ||
      recheck.followsRecordId !== pending.id || recheck.logRequirementKey !== null) {
    throw new Error("Expected one pending reading, two passing controls and a linked recheck.");
  }
  return {
    day, nextDay, assetId: target.id, assetName: target.name + " · " + target.assetCode, assetLabel: target.name,
    formKey: check.stableKey, formName: check.name, recordId: pending.id, value, recheckId: recheck.id, recheckValue,
    otherAssetId: other.id, otherAssetName: other.name + " · " + other.assetCode, otherAssetLabel: other.name,
    otherRecordId: neighbor.id, otherValue, otherFormName: alternate.name, otherFormKey: alternate.stableKey,
    otherFormRecordId: backup.id, otherFormValue,
  };
}

async function main() {
  const url = process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL;
  const target = assertDisposableDatabaseUrl(url);
  console.log(`dietary-pilot-fixtures: target ${target.databaseName}`);

  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    const facility = await db.facility.findFirstOrThrow({
      where: { displayName: "Terrace View Long Term Care" },
      select: { id: true, timezone: true, displayName: true },
    });
    // The URL above has already passed assertDisposableDatabaseUrl. All roles,
    // the fixture and the server must read the same synthetic facility clock.
    const clock = process.env.DIETARY_PILOT_CLOCK;
    const now = clock ? new Date(clock) : new Date();
    if (Number.isNaN(now.getTime())) throw Error("DIETARY_PILOT_CLOCK is not a valid time");
    const zone = pilotTimeZone(facility.timezone, now);
    console.log(`dietary-pilot-fixtures: timezone ${zone}`);
    if (zone !== facility.timezone) {
      await db.facility.update({ where: { id: facility.id }, data: { timezone: zone } });
      facility.timezone = zone;
    }
    const dietary = await db.department.findFirstOrThrow({
      where: { facilityId: facility.id, key: "DIETARY", isActive: true },
      select: { id: true },
    });

    // Prefer existing seed serverys; create synthetic ones up to ~17.
    let serverys = await db.unit.findMany({
      where: { facilityId: facility.id, unitType: "SERVERY", isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 17,
    });
    while (serverys.length < 17) {
      const n = String(serverys.length + 1).padStart(2, "0");
      const created = await db.unit.create({
        data: {
          facilityId: facility.id,
          name: `Pilot Servery ${n}`,
          unitType: "SERVERY",
          isActive: true,
          displayOrder: 900 + serverys.length,
        },
        select: { id: true, name: true },
      });
      void db;
      serverys.push(created);
    }
    const primaryServery = serverys[0];

    const supervisor = await upsertUser(db, {
      email: "pilot.supervisor@ltc.local",
      displayName: "Pilot Supervisor",
      roleKey: "SUPERVISOR",
      facilityId: facility.id,
      primaryDepartmentId: dietary.id,
    });
    const gm = await upsertUser(db, {
      email: "pilot.gm@ltc.local",
      displayName: "Pilot GM",
      roleKey: "GM",
      facilityId: facility.id,
      primaryDepartmentId: dietary.id,
    });
    const staff = await upsertUser(db, {
      email: "pilot.staff@ltc.local",
      displayName: "Pilot Staff",
      roleKey: "STAFF",
      facilityId: facility.id,
      primaryDepartmentId: dietary.id,
    });
    const admin = await upsertUser(db, {
      email: "pilot.admin@ltc.local",
      displayName: "Pilot Admin",
      roleKey: "FACILITY_ADMINISTRATOR",
      facilityId: facility.id,
      primaryDepartmentId: null,
    });

    const staffPin = "864201";
    const supervisorEmp = await ensureEmployee(db, {
      facilityId: facility.id,
      email: supervisor.email,
      firstName: "Pilot",
      lastName: "SupervisorEmp",
      dietaryId: dietary.id,
      roleType: "SUPERVISOR",
    });
    await linkFixtureAccount(db, supervisor, supervisorEmp, { facilityId: facility.id, roleKey: "SUPERVISOR" });
    await ensureDeptMembership(db, supervisorEmp.id, dietary.id);

    const staffEmp = await ensureEmployee(db, {
      facilityId: facility.id,
      email: staff.email,
      firstName: "Pilot",
      lastName: "StaffEmp",
      dietaryId: dietary.id,
      primaryUnitId: primaryServery.id,
      pinDigest: pinDigest(facility.id, staffPin),
    });
    await linkFixtureAccount(db, staff, staffEmp, { facilityId: facility.id, roleKey: "STAFF" });
    await ensureDeptMembership(db, staffEmp.id, dietary.id);
    await db.employeeUnitAccess.upsert({
      where: { employeeId_unitId: { employeeId: staffEmp.id, unitId: primaryServery.id } },
      update: {},
      create: { employeeId: staffEmp.id, unitId: primaryServery.id },
    });

    const gmEmp = await ensureEmployee(db, {
      facilityId: facility.id,
      email: gm.email,
      firstName: "Pilot",
      lastName: "GmEmp",
      dietaryId: dietary.id,
      roleType: "GM",
    });
    await linkFixtureAccount(db, gm, gmEmp, { facilityId: facility.id, roleKey: "GM" });
    await ensureDeptMembership(db, gmEmp.id, dietary.id);

    // The GM leads the Department. A separate non-head manager gets Today's timeline.
    const timelineManager = await upsertUser(db, {
      email: "pilot.timeline.manager@ltc.local",
      displayName: "Pilot Timeline Manager",
      roleKey: "MANAGER",
      facilityId: facility.id,
      primaryDepartmentId: dietary.id,
    });
    const timelineEmployee = await ensureEmployee(db, {
      facilityId: facility.id,
      email: timelineManager.email,
      firstName: "Pilot",
      lastName: "TimelineManager",
      dietaryId: dietary.id,
      roleType: "MANAGER",
    });
    await linkFixtureAccount(db, timelineManager, timelineEmployee, { facilityId: facility.id, roleKey: "MANAGER" });
    await ensureDeptMembership(db, timelineEmployee.id, dietary.id);

    // ~100 scale employees + schedule slice.
    const scaleIds = [];
    for (let i = 0; i < 100; i++) {
      const n = String(i + 1).padStart(3, "0");
      const emp = await ensureEmployee(db, {
        facilityId: facility.id,
        email: `pilot.scale.${n}@ltc.local`,
        firstName: `PilotScale${n}`,
        lastName: "Dietary",
        dietaryId: dietary.id,
      });
      await ensureDeptMembership(db, emp.id, dietary.id);
      scaleIds.push(emp.id);
    }

    const { getFacilityServiceDate, toServiceDateKey } = await tsImport(
      "../../src/lib/operational-time/index.ts", import.meta.url,
    );
    const serviceDateKey = toServiceDateKey(getFacilityServiceDate(facility.timezone));
    const serviceDate = serviceDateUtc(serviceDateKey);
    const room = await prepareAssignmentBoardRoom(db, {
      facilityId: facility.id, departmentId: dietary.id, employeeId: staffEmp.id, tag: "Dietary",
    });

    const scheduledIds = [staffEmp.id, ...scaleIds.slice(0, 50)];
    for (const employeeId of scheduledIds) {
      const existing = await db.scheduleEntry.findFirst({
        where: { employeeId, date: serviceDate },
        select: { id: true },
      });
      if (!existing) {
        await db.scheduleEntry.create({
          data: {
            employeeId,
            date: serviceDate,
            shift: "FULL_DAY",
            departmentId: dietary.id,
            plannedStart: "05:30",
            plannedEnd: "19:30",
          },
        });
      }
    }

    const callOffIds = scaleIds.slice(0, 7);
    for (const employeeId of callOffIds) {
      await db.scheduleEntry.updateMany({
        where: { employeeId, date: serviceDate, calledOffAt: null },
        data: {
          calledOffAt: new Date(),
          callOffReason: "[call-down:call-off] Pilot call-off (synthetic)",
        },
      });
    }

    let template = await db.operationalAssignmentTemplate.findFirst({
      where: {
        facilityId: facility.id,
        departmentId: dietary.id,
        name: "Dietary Pilot Coverage",
      },
      select: { id: true },
    });
    if (!template) {
      template = await db.operationalAssignmentTemplate.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          stableKey: "dietary_pilot_coverage",
          version: 1,
          status: "PUBLISHED",
          name: "Dietary Pilot Coverage",
          isActive: true,
          items: {
            create: serverys.slice(0, 5).map((u, i) => ({
              roleKey: "SERVER",
              roleLabel: "Server",
              requiredCount: 1,
              unitId: u.id,
              sortOrder: i + 1,
            })),
          },
        },
        select: { id: true },
      });
    }

    const canonical = await prepareCanonicalOfflineFixture(db, { facilityId: facility.id, departmentId: dietary.id, tag: "dietary", pin: "864205", extraKeyTimes: 1 });
    const timelineLunch = await prepareTimelineLunchFixture(db, {
      facilityId: facility.id,
      departmentId: dietary.id,
      actorUserId: gm.id,
    });
    // Dedicated to the Records tablet journey. Keep the offline room's checks independent.
    const { createLogAttachment } = await tsImport(
      "../../src/lib/canonical-logs/attachment-service.ts", import.meta.url,
    );
    const machine = await db.asset.create({
      data: {
        unitId: room.unitId, spaceId: room.id, departmentId: dietary.id,
        assetCode: "PILOT-RECORDS-PPM", name: "Pilot chemical dishwasher", equipmentType: "CHEMICAL_DISHWASHER",
      },
    });
    const chemical = await db.catalogLogDefinition.findFirstOrThrow({
      where: { stableKey: "low_temp_chemical_dishwasher_log", status: "PUBLISHED", ownerKind: "VSSYL" },
      orderBy: { version: "desc" },
    });
    const dishwasher = {
      facilityId: facility.id, departmentId: dietary.id, catalogDefinitionId: chemical.id,
      target: { kind: "ASSET", assetId: machine.id }, localDisplayLabel: "Sanitizer concentration (ppm)",
    };
    const reading = await createLogAttachment(db, {
      ...dishwasher, timingMode: "AD_HOC", allowAdHoc: true, effectiveFromKey: serviceDateKey,
    });

    // Reports show scheduled checks only. Close yesterday's assignment before today's
    // as-needed successor so the historical reading creates no work for other tests.
    const priorDay = new Date(serviceDate);
    priorDay.setUTCDate(priorDay.getUTCDate() - 1);
    const reportDay = toServiceDateKey(priorDay);
    const scheduled = await createLogAttachment(db, {
      ...dishwasher, timingMode: "DAILY_WINDOWS", allowAdHoc: false,
      dailyWindows: [{ label: "Pilot dinner", startLocal: "16:00", endLocal: "18:00" }],
      effectiveFromKey: reportDay, effectiveToKey: reportDay,
    });
    // Use the runner's registered tsx loader so the submission's relative imports resolve from disk.
    const loadModule = createRequire(import.meta.url);
    const { resolveLogRequirementsForAttachment } = loadModule("../../src/lib/canonical-logs/resolve-log-requirements.ts");
    const { submitCanonicalLogSubmission } = loadModule("../../src/lib/canonical-logs/submit-canonical-log.ts");
    const [slot] = resolveLogRequirementsForAttachment({
      attachment: scheduled, operationalDateKey: reportDay, facilityTimezone: facility.timezone,
      now, publishedCycles: [], existingRecords: [],
    });
    if (!slot?.windowStartsAt) throw new Error("Pilot dinner window did not resolve");
    const occurredAt = new Date(slot.windowStartsAt.getTime() + 30 * 60_000);
    const staffSession = {
      uid: staff.id, email: staff.email, name: "Pilot Staff", authKind: "user", authMethod: "PASSWORD",
      scopeKind: "facility", role: "STAFF", facilityId: facility.id, primaryDepartmentId: dietary.id, sessionVersion: 0,
    };
    const reportRecord = await submitCanonicalLogSubmission(staffSession, {
      client: db, facilityId: facility.id, departmentId: dietary.id, logAttachmentId: scheduled.id,
      operationalDateKey: reportDay, requirementKey: slot.requirementKey, cycleLabel: slot.cycleLabel,
      windowStartLocal: slot.windowStartLocal, windowEndLocal: slot.windowEndLocal,
      occurredAt, now: occurredAt,
      values: [
        { fieldKey: "sanitizer_concentration", valueNumber: 120 },
        { fieldKey: "result", valueText: "PASS" },
      ],
    });
    const roomHistory = await prepareRoomHistory(db, staffSession, facility.timezone, serviceDateKey, createLogAttachment);
    const equipmentHistory = await prepareEquipmentHistory(
      db, staffSession, facility.timezone, serviceDateKey, createLogAttachment, room.unitId, room.id,
    );
    mkdirSync(ARTIFACT_DIR, { recursive: true });
    writeFileSync(
      FIXTURE_PATH,
      JSON.stringify(
        {
          canonical,
          timelineLunch,
          facilityId: facility.id,
          facilityName: facility.displayName,
          facilityTimezone: facility.timezone || "America/New_York",
          departmentId: dietary.id,
          serviceDateKey,
          serveryUnitId: primaryServery.id,
          serveryUnitName: primaryServery.name,
          assignmentRoom: room,
          readingAttachmentId: reading.id,
          reportDay,
          roomHistory,
          equipmentHistory,
          reportRecordId: reportRecord.id,
          reportFormName: chemical.name,
          serveryCount: serverys.length,
          supervisorEmail: supervisor.email,
          gmEmail: gm.email,
          timelineManagerEmail: timelineManager.email,
          staffEmail: staff.email,
          adminEmail: admin.email,
          staffEmployeeId: staffEmp.id,
          scaleEmployeeCount: 100,
          callOffCount: callOffIds.length,
          templateId: template.id,
        },
        null,
        2,
      ),
    );
    writeFileSync(PINS_PATH, `PILOT_STAFF_PIN=${staffPin}\nCANONICAL_STAFF_PIN=864205\n`, { mode: 0o600 });
    console.log("dietary-pilot-fixtures: wrote fixtures (no secrets in fixtures.json)");
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(`dietary-pilot-fixtures: FAIL — ${err?.message || err}`);
  process.exit(1);
});
