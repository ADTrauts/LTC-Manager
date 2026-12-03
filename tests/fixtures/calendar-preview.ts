import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { PrismaClient } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

export function calendarPreviewOperationalState(
  db: PrismaClient,
  scope: { facilityId: string; departmentId: string },
) {
  const { facilityId, departmentId } = scope;
  const where = { facilityId, departmentId };
  const facility = { facilityId };
  const orderBy = { id: "asc" } as const;
  return Promise.all([
    db.facilityDateOccurrence.findMany({
      where: facility,
      orderBy,
      include: { revisions: { orderBy: { number: "asc" } } },
    }),
    db.departmentOperationalCycle.findMany({ where, orderBy, include: { locations: { orderBy } } }),
    db.operationalAssignmentTemplate.findMany({ where, orderBy, include: { items: { orderBy } } }),
    db.operationalAssignmentPlan.findMany({
      where,
      orderBy,
      include: { assignments: { orderBy }, events: { orderBy } },
    }),
    db.scheduleEntry.findMany({ where: { departmentId }, orderBy }),
    db.operationalCycleKeyTimeDayExpectation.findMany({ where, orderBy }),
    db.logAttachment.findMany({
      where,
      orderBy,
      include: { dailyWindows: { orderBy }, cycleSelections: { orderBy } },
    }),
    db.operationalEvidenceRecord.findMany({ where, orderBy }),
    db.operationalRecordWaiver.findMany({ where, orderBy }),
    db.preventiveMaintenanceOccurrence.findMany({ where: { plan: facility }, orderBy }),
    db.notificationOutbox.findMany({ where: facility, orderBy }),
    db.facilityRoomType.findMany({ where: facility, orderBy }),
  ]);
}

/** A future Thursday, one installed Department, and two separately targeted places. */
export async function createCalendarPreviewFixture(db: PrismaClient, now = new Date()) {
  assertDisposableDatabaseUrl(process.env.VERIFY_DATABASE_URL);
  const tag = randomUUID();
  const nowDay = new Date(now.toISOString().slice(0, 10) + "T00:00:00Z");
  const date = new Date(nowDay);
  date.setUTCDate(date.getUTCDate() + 21 + ((4 - date.getUTCDay() + 7) % 7));
  const dateKey = date.toISOString().slice(0, 10);
  const publishedAt = new Date(now.getTime() - 86400_000);
  const effectiveFrom = new Date(publishedAt.toISOString().slice(0, 10) + "T00:00:00Z");
  const facility = await db.facility.create({
    data: {
      displayName: "Calendar preview " + tag,
      timezone: "America/New_York",
      onboardingCompletedAt: publishedAt,
      organization: { create: { name: "Calendar test " + tag } },
    },
  });
  const facilityId = facility.id;
  const dept = await db.department.create({
    data: { facilityId, key: "DIETARY", name: "Food and Nutrition" },
  });
  const departmentId = dept.id;
  const billing = await db.facilityBilling.create({ data: { facilityId, status: "ACTIVE" } });
  await db.facilityDepartmentEntitlement.create({
    data: {
      facilityId,
      departmentId,
      facilityBillingId: billing.id,
      departmentKey: "DIETARY",
    },
  });
  const role = await db.role.upsert({
    where: { key: "MANAGER" },
    update: {},
    create: { key: "MANAGER", name: "Manager" },
  });
  const password = randomUUID();
  const user = await db.user.create({
    data: {
      facilityId,
      roleId: role.id,
      email: "preview-" + tag + "@example.test",
      displayName: "Food and Nutrition manager",
      passwordHash: await bcrypt.hash(password, 4),
      emailVerifiedAt: publishedAt,
    },
  });
  const access = await db.userFacilityAccess.create({ data: { facilityId, userId: user.id } });
  await db.userFacilityRolePeriod.create({
    data: { userFacilityAccessId: access.id, roleKey: "MANAGER", startsAt: publishedAt },
  });
  await db.employee.create({
    data: {
      facilityId,
      userId: user.id,
      firstName: "Calendar",
      lastName: "Manager",
      primaryDepartmentId: departmentId,
      roleType: "MANAGER",
    },
  });
  const floor = await db.unit.create({
    data: { facilityId, name: "First floor", hierarchyRole: "FLOOR", unitType: "COMMON_AREA" },
  });
  const resident = await db.unit.create({
    data: {
      facilityId,
      name: "Resident meals",
      unitType: "RESIDENT_AREA",
      parentUnitId: floor.id,
      hierarchyRole: "NEIGHBORHOOD",
      departmentResponsibilities: { create: { departmentId } },
    },
  });
  const retail = await db.unitSpace.create({
    data: {
      facilityId,
      unitId: floor.id,
      spaceType: "SERVICE_AREA",
      name: "Retail counter",
      responsibilities: { create: { departmentId } },
    },
  });
  const cycles = [];
  for (const [label, startLocal, endLocal, weekdays, target] of [
    ["Retail lunch", "10:00", "14:00", [4], { spaceId: retail.id }],
    ["Reduced retail lunch", "11:00", "13:00", [6], { spaceId: retail.id }],
    ["Resident lunch", "12:00", "13:00", [4], { unitId: resident.id }],
  ] as const) {
    cycles.push(
      await db.departmentOperationalCycle.create({
        data: {
          facilityId,
          departmentId,
          label,
          stableKey: randomUUID(),
          cycleType: "SERVICE",
          startLocal,
          endLocal,
          locationMode: "EXPLICIT_UNITS",
          applicableDaysOfWeek: [...weekdays],
          publishedAt,
          effectiveFrom,
          status: "PUBLISHED",
          locations: { create: target },
          createdAt: publishedAt,
        },
      }),
    );
  }
  const [ordinary, alternate, meals] = cycles;
  await db.operationalAssignmentTemplate.create({
    data: {
      facilityId,
      departmentId,
      stableKey: randomUUID(),
      name: "Lunch service",
      status: "PUBLISHED",
      createdAt: publishedAt,
      publishedAt,
      effectiveFrom,
      items: {
        create: [
          {
            spaceId: retail.id,
            roleKey: "COOK",
            roleLabel: "Cook",
            requiredCount: 2,
            applicableOperationalCycleStableKeys: [ordinary.stableKey],
          },
          {
            spaceId: retail.id,
            roleKey: "COOK",
            roleLabel: "Cook",
            requiredCount: 1,
            applicableOperationalCycleStableKeys: [alternate.stableKey],
          },
          {
            unitId: resident.id,
            roleKey: "SERVER",
            roleLabel: "Meal service",
            requiredCount: 2,
            applicableOperationalCycleStableKeys: [meals.stableKey],
          },
        ],
      },
    },
  });
  const occurrenceId = randomUUID();
  await db.facilityDateOccurrence.create({
    data: {
      id: occurrenceId,
      facilityId,
      classificationKey: "LOCAL_" + tag,
      currentRevision: 1,
      revisions: {
        create: {
          number: 1,
          action: "PUBLISH",
          status: "PUBLISHED",
          label: "Facility observance",
          serviceDate: date,
          governingTimezone: facility.timezone,
          actorUserId: user.id,
        },
      },
    },
  });
  const session: FacilitySession = {
    uid: user.id,
    authKind: "user",
    authMethod: "PASSWORD",
    scopeKind: "facility",
    facilityId,
    role: "MANAGER",
    name: user.displayName,
    email: user.email,
    sessionVersion: user.sessionVersion,
  };
  return {
    facilityId,
    departmentId,
    session,
    password,
    now,
    dateKey,
    date,
    retail,
    resident,
    ordinary,
    alternate,
    occurrenceId,
  };
}
