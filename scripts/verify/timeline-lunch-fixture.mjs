/**
 * Seventeen-room Lunch Key Point day for disposable VERIFY_DATABASE_URL only.
 * Fifteen rooms already have an actual. One room stays overdue. The assigned
 * room is open so the employee can record it once.
 */
import bcrypt from "bcryptjs";
import { tsImport } from "tsx/esm/api";

import { activateFixtureAccount, linkFixtureAccount } from "./fixture-account.mjs";
import { assertDisposableDatabaseUrl } from "./lib/database-target.mjs";

const ROOM_COUNT = 17;
const HOLDOUT_INDEX = 2;
const ASSIGNED_INDEX = 7;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function clock(totalMinutes) {
  const minutes = ((totalMinutes % 1440) + 1440) % 1440;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function localMinutes(timeZone, now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return hour * 60 + minute;
}

// Pick once, before the disposable pilot calculates service dates. Keep its
// clock away from rollover, including the pre-test build and DST transition.
export function pilotTimeZone(preferred, now) {
  for (const zone of new Set([preferred || "America/New_York", "America/New_York", "Pacific/Honolulu"])) {
    const minutes = localMinutes(zone, now);
    if (minutes >= 3 * 60 && minutes < 22 * 60) return zone;
  }
  throw Error("No suitable time zone for the disposable dietary pilot");
}

function roomName(index) {
  return `Timeline Lunch ${String(index + 1).padStart(2, "0")}`;
}

async function publishPoint(cycles, session, db, input) {
  const existing = await db.departmentOperationalCycle.findFirst({
    where: { departmentId: input.departmentId, stableKey: input.stableKey, status: "PUBLISHED" },
  });
  if (existing) return existing;
  const draft = await cycles.createDraft(session, {
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    client: db,
    actor: { userId: input.actorUserId },
    draft: input.draft,
  });
  return cycles.publishCycle(session, {
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    cycleId: draft.id,
    actor: { userId: input.actorUserId },
    allowImmediate: true,
    client: db,
  });
}

export async function prepareTimelineLunchFixture(db, input) {
  assertDisposableDatabaseUrl(process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL);
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password) throw Error("SEED_DEMO_PASSWORD is required");

  const { facilityId, departmentId, actorUserId } = input;
  const structure = await tsImport(
    "../../src/lib/bulk-import/facility-structure-execute.ts",
    import.meta.url,
  );
  const { savePhysicalResponsibility } = await tsImport(
    "../../src/lib/facility-builder/responsibility-service.ts",
    import.meta.url,
  );
  const { getFacilityServiceDate, toServiceDateKey, facilityLocalDateToServiceDate } = await tsImport(
    "../../src/lib/operational-time/index.ts",
    import.meta.url,
  );
  const cycles = await tsImport("../../src/lib/operational-cycles/cycle-service.ts", import.meta.url);
  const { materializeKeyTimeDayExpectations } = await tsImport(
    "../../src/lib/operational-cycles/materialize-key-time-day-expectations.ts",
    import.meta.url,
  );

  const facility = await db.facility.findUniqueOrThrow({ where: { id: facilityId } });
  const now = new Date();
  const serviceDateKey = toServiceDateKey(getFacilityServiceDate(facility.timezone, now));
  const nowMinutes = localMinutes(facility.timezone || "America/New_York", now);
  const lunchDue = nowMinutes >= 2 ? clock(nowMinutes - 90 < 0 ? 0 : nowMinutes - 90) : null;
  const markerDue = nowMinutes + 15 < 1440 ? clock(nowMinutes + 15) : null;
  const secondDue = nowMinutes + 45 < 1440 ? clock(nowMinutes + 45) : null;
  if (!lunchDue || lunchDue >= clock(nowMinutes) || !markerDue || !secondDue) {
    throw Error("Timeline lunch clocks need a facility time with a past Lunch start and a later Second side.");
  }

  let rooms = await db.unitSpace.findMany({
    where: { facilityId, name: { startsWith: "Timeline Lunch " }, isActive: true },
    orderBy: { name: "asc" },
    include: { unit: true },
  });
  if (rooms.length < ROOM_COUNT) {
    const lines = ["floor,neighborhood,locationName,locationType,roomNumber"];
    for (let index = 0; index < ROOM_COUNT; index += 1) {
      lines.push(
        `Timeline Floor,Timeline Lunch,${roomName(index)},Servery,TL${String(index + 1).padStart(2, "0")}`,
      );
    }
    const plan = structure.buildFacilityStructurePlanFromCsv(
      `${lines.join("\n")}\n`,
      await structure.loadFacilityStructureCatalog(db, facilityId),
      "timeline-lunch.csv",
    );
    if (!plan.ok || !plan.plan.canConfirm) throw Error(JSON.stringify(plan));
    await structure.executeFacilityStructurePlan(db, facilityId, plan.plan);
    rooms = await db.unitSpace.findMany({
      where: { facilityId, name: { startsWith: "Timeline Lunch " }, isActive: true },
      orderBy: { name: "asc" },
      include: { unit: true },
    });
  }
  if (rooms.length !== ROOM_COUNT) throw Error(`Expected ${ROOM_COUNT} Timeline Lunch rooms, found ${rooms.length}`);
  const unitId = rooms[0].unitId;
  if (rooms.some((room) => room.unitId !== unitId)) throw Error("Timeline Lunch rooms must share one Neighborhood");

  for (const [locationType, locationId] of [
    ["UNIT", unitId],
    ...rooms.map((room) => ["ROOM", room.id]),
  ]) {
    await savePhysicalResponsibility(db, {
      facilityId,
      departmentId,
      locationType,
      locationId,
      preserveExisting: true,
    });
  }

  const staffEmail = "timeline.lunch.staff@ltc.local";
  const role = await db.role.findUniqueOrThrow({ where: { key: "STAFF" } });
  const user = await db.user.upsert({
    where: { email: staffEmail },
    update: {
      displayName: "Timeline Lunch Staff",
      facilityId,
      roleId: role.id,
      passwordHash: await bcrypt.hash(password, 4),
      isActive: true,
      primaryDepartmentId: departmentId,
    },
    create: {
      email: staffEmail,
      displayName: "Timeline Lunch Staff",
      facilityId,
      roleId: role.id,
      passwordHash: await bcrypt.hash(password, 4),
      isActive: true,
      primaryDepartmentId: departmentId,
    },
  });
  await activateFixtureAccount(db, user, { facilityId, roleKey: "STAFF" });
  let employee = await db.employee.findFirst({
    where: { facilityId, email: staffEmail },
    select: { id: true },
  });
  if (!employee) {
    employee = await db.employee.create({
      data: {
        facilityId,
        email: staffEmail,
        firstName: "Timeline",
        lastName: "Lunch",
        status: "ACTIVE",
        primaryDepartmentId: departmentId,
        roleType: "STAFF",
        primaryUnitId: unitId,
      },
      select: { id: true },
    });
  }
  await linkFixtureAccount(db, user, employee, { facilityId, roleKey: "STAFF" });
  await db.employeeDepartment.upsert({
    where: { employeeId_departmentId: { employeeId: employee.id, departmentId } },
    update: {},
    create: { employeeId: employee.id, departmentId, roleType: "STAFF" },
  });
  await db.employeeOperationalRoleQualification.upsert({
    where: {
      employeeId_departmentId_roleKey: { employeeId: employee.id, departmentId, roleKey: "SERVER" },
    },
    update: { status: "ACTIVE", revokedAt: null },
    create: { facilityId, employeeId: employee.id, departmentId, roleKey: "SERVER" },
  });
  await db.employeeUnitAccess.upsert({
    where: { employeeId_unitId: { employeeId: employee.id, unitId } },
    update: {},
    create: { employeeId: employee.id, unitId },
  });

  const session = {
    uid: actorUserId,
    authKind: "user",
    authMethod: "PASSWORD",
    scopeKind: "facility",
    role: "GM",
    facilityId,
    primaryDepartmentId: departmentId,
    name: "Timeline lunch publisher",
    email: "timeline-lunch-publisher@example.test",
    sessionVersion: 0,
  };
  const spaceIds = rooms.map((room) => room.id);
  const period = await publishPoint(cycles, session, db, {
    facilityId,
    departmentId,
    actorUserId,
    stableKey: "timeline_lunch_period",
    draft: {
      stableKey: "timeline_lunch_period",
      label: "Lunch",
      nodeKind: "PERIOD",
      cycleType: "SERVICE",
      mealType: "LUNCH",
      startLocal: "00:00",
      endLocal: "23:59",
      applicableDaysOfWeek: ALL_DAYS,
      effectiveFrom: serviceDateKey,
      locationMode: "EXPLICIT_UNITS",
      spaceIds,
    },
  });
  const assignedSpaceId = rooms[ASSIGNED_INDEX].id;
  const lunchStart = await publishPoint(cycles, session, db, {
    facilityId,
    departmentId,
    actorUserId,
    stableKey: "timeline_lunch_start",
    draft: {
      stableKey: "timeline_lunch_start",
      label: "Lunch start",
      nodeKind: "KEY_TIME",
      parentStableKey: "timeline_lunch_period",
      cycleType: "SERVICE",
      mealType: "LUNCH",
      applicableDaysOfWeek: ALL_DAYS,
      effectiveFrom: serviceDateKey,
      occurrenceTracking: "REQUIRED",
      keyPointGrain: "LOCATION",
      locationMode: "EXPLICIT_UNITS",
      spaceIds,
      keyTimeGroups: [{ dueLocal: lunchDue, spaceIds }],
    },
  });
  const marker = await publishPoint(cycles, session, db, {
    facilityId,
    departmentId,
    actorUserId,
    stableKey: "timeline_lunch_marker",
    draft: {
      stableKey: "timeline_lunch_marker",
      label: "Service marker",
      nodeKind: "KEY_TIME",
      parentStableKey: "timeline_lunch_period",
      cycleType: "SERVICE",
      mealType: "LUNCH",
      applicableDaysOfWeek: ALL_DAYS,
      effectiveFrom: serviceDateKey,
      occurrenceTracking: "NONE",
      keyPointGrain: "LOCATION",
      locationMode: "EXPLICIT_UNITS",
      spaceIds: [assignedSpaceId],
      keyTimeGroups: [{ dueLocal: markerDue, spaceIds: [assignedSpaceId] }],
    },
  });
  const second = await publishPoint(cycles, session, db, {
    facilityId,
    departmentId,
    actorUserId,
    stableKey: "timeline_lunch_second",
    draft: {
      stableKey: "timeline_lunch_second",
      label: "Second side",
      nodeKind: "KEY_TIME",
      parentStableKey: "timeline_lunch_period",
      cycleType: "SERVICE",
      mealType: "LUNCH",
      applicableDaysOfWeek: ALL_DAYS,
      effectiveFrom: serviceDateKey,
      occurrenceTracking: "REQUIRED",
      keyPointGrain: "LOCATION",
      locationMode: "EXPLICIT_UNITS",
      spaceIds: [assignedSpaceId],
      keyTimeGroups: [{ dueLocal: secondDue, spaceIds: [assignedSpaceId] }],
    },
  });

  await materializeKeyTimeDayExpectations({
    facilityId,
    departmentId,
    operationalDateKey: serviceDateKey,
    now,
    createIfMissing: true,
  }, db);

  const serviceDate = facilityLocalDateToServiceDate(serviceDateKey);
  const expectations = await db.operationalCycleKeyTimeDayExpectation.findMany({
    where: { facilityId, departmentId, serviceDate, cycleId: lunchStart.id },
    orderBy: { spaceId: "asc" },
  });
  const bySpace = new Map(rooms.map((room, index) => [room.id, index]));
  const openSpaceIds = new Set([rooms[HOLDOUT_INDEX].id, assignedSpaceId]);
  for (const expectation of expectations) {
    const index = bySpace.get(expectation.spaceId);
    if (index == null || openSpaceIds.has(expectation.spaceId)) continue;
    const existingActual = await db.operationalCycleKeyPointActual.findFirst({
      where: { cycleId: lunchStart.id, spaceId: expectation.spaceId, serviceDate },
      select: { id: true },
    });
    if (existingActual) continue;
    await db.operationalCycleKeyPointActual.create({
      data: {
        facilityId,
        departmentId,
        serviceDate,
        cycleId: lunchStart.id,
        cycleStableKey: lunchStart.stableKey,
        cycleVersion: lunchStart.version,
        spaceId: expectation.spaceId,
        actualLocal: lunchDue,
        actorUserId,
      },
    });
    await db.operationalCycleKeyTimeDayExpectation.update({
      where: { id: expectation.id },
      data: { actualDueLocal: lunchDue, completedAt: now, completedByUserId: actorUserId },
    });
  }

  const assignedExpectation = expectations.find((row) => row.spaceId === assignedSpaceId);
  const holdoutExpectation = expectations.find((row) => row.spaceId === rooms[HOLDOUT_INDEX].id);
  if (!assignedExpectation || !holdoutExpectation) throw Error("Lunch start expectations were not prepared");

  const plan = await db.operationalAssignmentPlan.upsert({
    where: {
      facilityId_departmentId_serviceDate: { facilityId, departmentId, serviceDate },
    },
    update: { status: "CONFIRMED", confirmedAt: now },
    create: {
      facilityId,
      departmentId,
      serviceDate,
      status: "CONFIRMED",
      confirmedAt: now,
    },
    select: { id: true },
  });
  await db.operationalAssignment.deleteMany({
    where: { facilityId, departmentId, employeeId: employee.id, serviceDate },
  });
  const assignment = await db.operationalAssignment.create({
    data: {
      facilityId,
      departmentId,
      planId: plan.id,
      employeeId: employee.id,
      serviceDate,
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId,
      status: "ACTIVE",
      source: "MANUAL",
      notes: "Record Lunch start for this Room. Leave the Assignment active.",
      locations: {
        create: [{ unitSpaceId: assignedSpaceId, unitId, sortOrder: 1, labelSnapshot: rooms[ASSIGNED_INDEX].name }],
      },
    },
    select: { id: true },
  });

  return {
    facilityId,
    departmentId,
    serviceDateKey,
    unitId,
    staffEmail,
    staffEmployeeId: employee.id,
    assignmentId: assignment.id,
    planId: plan.id,
    periodId: period.id,
    lunchStartCycleId: lunchStart.id,
    markerCycleId: marker.id,
    secondCycleId: second.id,
    assignedSpaceId,
    assignedSpaceName: rooms[ASSIGNED_INDEX].name,
    assignedExpectationId: assignedExpectation.id,
    quietSpaceId: rooms[0].id,
    holdoutSpaceId: rooms[HOLDOUT_INDEX].id,
    holdoutExpectationId: holdoutExpectation.id,
    occurrenceKey: `key-point:${serviceDateKey}:${assignedExpectation.id}`,
    lunchDue,
    markerDue,
    secondDue,
    roomCount: ROOM_COUNT,
    seededActualCount: ROOM_COUNT - 2,
  };
}
