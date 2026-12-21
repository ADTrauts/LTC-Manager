/**
 * A second disposable facility whose internal manager sees a current Lunch
 * with phases and dated Key Points. The sparse persona facility stays as it is.
 */
import { tsImport } from "tsx/esm/api";

import { activateFixtureAccount } from "./fixture-account.mjs";

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function localMinutes(timeZone, now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  return Number(parts.find((part) => part.type === "hour")?.value) * 60
    + Number(parts.find((part) => part.type === "minute")?.value);
}

function clock(totalMinutes) {
  const minutes = ((totalMinutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function chooseZone(now) {
  // Only the synthetic facility uses this fallback when all US choices are outside the fixture window.
  for (const zone of ["America/Chicago", "America/Denver", "America/Los_Angeles", "Pacific/Honolulu", "America/New_York", "Asia/Kolkata"]) {
    const minutes = localMinutes(zone, now);
    if (minutes >= 6 * 60 && minutes < 18 * 60) return { zone, minutes };
  }
  throw new Error("No facility timezone keeps Breakfast, Lunch, and Dinner on the same local day");
}

async function period(db, input) {
  return db.departmentOperationalCycle.create({
    data: {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      stableKey: input.stableKey,
      label: input.label,
      nodeKind: input.nodeKind ?? "PERIOD",
      parentStableKey: input.parentStableKey ?? null,
      occurrenceTracking: input.occurrenceTracking ?? "REQUIRED",
      keyPointGrain: input.keyPointGrain ?? "LOCATION",
      cycleType: input.cycleType ?? "SERVICE",
      mealType: input.mealType ?? null,
      status: "PUBLISHED",
      startLocal: input.startLocal ?? null,
      endLocal: input.endLocal ?? null,
      applicableDaysOfWeek: ALL_DAYS,
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      locationMode: "ALL_DEPARTMENT_UNITS",
      locationInheritFromParent: input.locationInheritFromParent ?? false,
      displaySequence: input.displaySequence,
      publishedAt: new Date(),
      expectedMilestones: [],
    },
  });
}

async function keyPoint(db, input) {
  const cycle = await period(db, input);
  const group = await db.departmentOperationalCycleKeyTimeGroup.create({
    data: { cycleId: cycle.id, dueLocal: input.dueLocal, displaySequence: 1 },
  });
  await db.departmentOperationalCycleKeyTimeGroupRoom.createMany({
    data: input.spaceIds.map((spaceId) => ({ keyTimeGroupId: group.id, cycleId: cycle.id, spaceId })),
  });
  return { cycle, group };
}

export async function preparePopulatedClockFacility(db, { tag, passwordHash }) {
  const now = new Date();
  const { zone, minutes } = chooseZone(now);
  const { getFacilityServiceDate, toServiceDateKey, facilityLocalDateToServiceDate } = await tsImport(
    "../../src/lib/operational-time/index.ts",
    import.meta.url,
  );
  const serviceDateKey = toServiceDateKey(getFacilityServiceDate(zone, now));
  const serviceDate = facilityLocalDateToServiceDate(serviceDateKey);

  const organization = await db.organization.create({
    data: { name: `DSH02 Clock Org ${tag}`, displayName: `DSH02 Clock Org ${tag}`, isActive: true },
    select: { id: true },
  });
  const facility = await db.facility.create({
    data: {
      organizationId: organization.id,
      displayName: `DSH02 Clock Facility ${tag}`,
      timezone: zone,
    },
    select: { id: true },
  });
  const dietary = await db.department.create({
    data: {
      facilityId: facility.id,
      key: "DIETARY",
      name: "Food & Nutrition",
      isActive: true,
      sortOrder: 1,
      showInEmployeeApp: true,
    },
    select: { id: true },
  });
  const unit = await db.unit.create({
    data: {
      facilityId: facility.id,
      name: `Dining ${tag}`,
      unitType: "SERVERY",
      hierarchyRole: "NEIGHBORHOOD",
      isActive: true,
    },
    select: { id: true },
  });
  const spaces = [];
  for (let index = 0; index < 3; index += 1) {
    const space = await db.unitSpace.create({
      data: {
        facilityId: facility.id,
        unitId: unit.id,
        name: `Servery ${index + 1}`,
        spaceType: "SERVICE_AREA",
        isActive: true,
      },
      select: { id: true },
    });
    await db.unitSpaceResponsibility.create({ data: { spaceId: space.id, departmentId: dietary.id } });
    spaces.push(space);
  }
  const spaceIds = spaces.map((space) => space.id);

  await period(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-breakfast",
    label: "Breakfast",
    mealType: "BREAKFAST",
    startLocal: clock(minutes - 300),
    endLocal: clock(minutes - 180),
    displaySequence: 1,
  });
  await period(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-lunch",
    label: "Lunch",
    mealType: "LUNCH",
    startLocal: clock(minutes - 90),
    endLocal: clock(minutes + 90),
    displaySequence: 2,
  });
  await period(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-service",
    label: "Service",
    parentStableKey: "populated-lunch",
    mealType: "LUNCH",
    startLocal: clock(minutes - 30),
    endLocal: clock(minutes + 40),
    displaySequence: 3,
    locationInheritFromParent: true,
  });
  await period(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-cleanup",
    label: "Cleanup",
    parentStableKey: "populated-lunch",
    cycleType: "CLOSEOUT",
    mealType: "LUNCH",
    startLocal: clock(minutes + 50),
    endLocal: clock(minutes + 80),
    displaySequence: 8,
    locationInheritFromParent: true,
  });
  await period(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-dinner",
    label: "Dinner",
    mealType: "DINNER",
    startLocal: clock(minutes + 150),
    endLocal: clock(minutes + 240),
    displaySequence: 9,
  });

  const ready = await keyPoint(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-ready",
    label: "Servery ready",
    parentStableKey: "populated-lunch",
    nodeKind: "KEY_TIME",
    mealType: "LUNCH",
    displaySequence: 4,
    dueLocal: clock(minutes - 70),
    spaceIds,
  });
  const started = await keyPoint(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-started",
    label: "Service started",
    parentStableKey: "populated-lunch",
    nodeKind: "KEY_TIME",
    mealType: "LUNCH",
    displaySequence: 5,
    dueLocal: clock(minutes - 40),
    spaceIds,
  });
  await keyPoint(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-marker",
    label: "Service marker",
    parentStableKey: "populated-lunch",
    nodeKind: "KEY_TIME",
    occurrenceTracking: "NONE",
    mealType: "LUNCH",
    displaySequence: 6,
    dueLocal: clock(minutes - 8),
    spaceIds,
  });
  await keyPoint(db, {
    facilityId: facility.id,
    departmentId: dietary.id,
    stableKey: "populated-due",
    label: "Lunch due",
    parentStableKey: "populated-lunch",
    nodeKind: "KEY_TIME",
    mealType: "LUNCH",
    displaySequence: 7,
    dueLocal: clock(minutes + 35),
    spaceIds,
  });

  const role = await db.role.upsert({
    where: { key: "MANAGER" },
    update: {},
    create: { key: "MANAGER", name: "MANAGER" },
  });
  const manager = await db.user.create({
    data: {
      email: `clock.manager.${tag}@dsh02.local`,
      displayName: `Clock Manager ${tag}`,
      facilityId: facility.id,
      roleId: role.id,
      passwordHash,
      isActive: true,
      primaryDepartmentId: dietary.id,
    },
    select: { id: true, email: true },
  });
  await activateFixtureAccount(db, manager, { facilityId: facility.id, roleKey: "MANAGER" });
  const employee = await db.employee.create({
    data: {
      facilityId: facility.id,
      userId: manager.id,
      email: manager.email,
      firstName: "Clock",
      lastName: "Manager",
      status: "ACTIVE",
      roleType: "MANAGER",
      primaryDepartmentId: dietary.id,
    },
    select: { id: true },
  });

  for (const space of spaces.slice(0, 2)) {
    await db.operationalCycleKeyTimeDayExpectation.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        serviceDate,
        cycleId: ready.cycle.id,
        cycleStableKey: "populated-ready",
        cycleVersion: 1,
        cycleLabel: "Servery ready",
        parentCycleLabel: "Lunch",
        displayPath: "Lunch → Servery ready",
        keyTimeGroupId: ready.group.id,
        spaceId: space.id,
        configuredDueLocal: clock(minutes - 70),
        actualDueLocal: clock(minutes - 70),
        completedAt: now,
        completedByUserId: manager.id,
      },
    });
    await db.operationalCycleKeyPointActual.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        serviceDate,
        cycleId: ready.cycle.id,
        cycleStableKey: "populated-ready",
        cycleVersion: 1,
        spaceId: space.id,
        actualLocal: clock(minutes - 70),
        actorUserId: manager.id,
      },
    });
  }
  for (const space of spaces) {
    await db.operationalCycleKeyTimeDayExpectation.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        serviceDate,
        cycleId: started.cycle.id,
        cycleStableKey: "populated-started",
        cycleVersion: 1,
        cycleLabel: "Service started",
        parentCycleLabel: "Lunch",
        displayPath: "Lunch → Service started",
        keyTimeGroupId: started.group.id,
        spaceId: space.id,
        configuredDueLocal: clock(minutes - 40),
      },
    });
  }

  const menu = await db.menu.create({
    data: { facilityId: facility.id, departmentId: dietary.id, name: "House menu", status: "ACTIVE" },
    select: { id: true },
  });
  await db.menuLocationApplicability.create({ data: { menuId: menu.id, spaceId: spaces[0].id } });

  const supervisorRole = await db.role.upsert({
    where: { key: "SUPERVISOR" },
    update: {},
    create: { key: "SUPERVISOR", name: "SUPERVISOR" },
  });
  const supervisor = await db.user.create({
    data: {
      email: `clock.supervisor.${tag}@dsh02.local`,
      displayName: `Clock Supervisor ${tag}`,
      facilityId: facility.id,
      roleId: supervisorRole.id,
      passwordHash,
      isActive: true,
      primaryDepartmentId: dietary.id,
    },
    select: { id: true, email: true },
  });
  await activateFixtureAccount(db, supervisor, { facilityId: facility.id, roleKey: "SUPERVISOR" });
  const supervisorEmployee = await db.employee.create({
    data: {
      facilityId: facility.id,
      userId: supervisor.id,
      email: supervisor.email,
      firstName: "Clock",
      lastName: "Supervisor",
      status: "ACTIVE",
      roleType: "SUPERVISOR",
      primaryDepartmentId: dietary.id,
    },
    select: { id: true },
  });
  const team = await db.departmentTeam.create({
    data: {
      facilityId: facility.id,
      departmentId: dietary.id,
      displayName: `Clock Team ${tag}`,
      status: "ACTIVE",
    },
    select: { id: true },
  });
  await db.employeeTeamMembership.create({
    data: { employeeId: supervisorEmployee.id, teamId: team.id, isPrimary: true },
  });
  await db.departmentTeamRoomMembership.createMany({
    data: [spaces[0].id, spaces[2].id].map((spaceId) => ({ teamId: team.id, spaceId })),
  });

  return {
    email: manager.email,
    supervisorEmail: supervisor.email,
    facilityId: facility.id,
    departmentId: dietary.id,
    employeeId: employee.id,
    supervisorEmployeeId: supervisorEmployee.id,
    teamId: team.id,
    teamSpaceIds: [spaces[0].id, spaces[2].id],
    excludedSpaceId: spaces[1].id,
    timezone: zone,
  };
}
