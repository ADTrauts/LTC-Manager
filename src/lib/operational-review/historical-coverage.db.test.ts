/**
 * Historical Coverage on a migrated disposable database.
 * Opt in by pointing DATABASE_URL, DIRECT_URL, and VERIFY_DATABASE_URL at the same
 * disposable database. Report reads must not write owner rows.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import test from "node:test";

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

import { loadOperationalReviewDay } from "@/lib/operational-review/load-operational-review-day";
import { loadOperationalReviewRange } from "@/lib/operational-review/load-operational-review-range";
import { presentOperationalReviewDay } from "@/lib/operational-review/present-operational-review-day";
import { presentOperationalReviewRange } from "@/lib/operational-review/present-operational-review-range";
import {
  facilityLocalDateToServiceDate,
  parseFacilityLocalScheduledStartOnDate,
} from "@/lib/operational-time";
import { loadCoverageSlotSnapshot } from "@/lib/scheduling/coverage-episodes/observe";
import { markShiftsCalledOff } from "@/lib/scheduling/people-coverage";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

const DAY = "2026-12-14";
const PRIOR = "2026-12-13";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const ZONE = "America/New_York";
const PASSWORD = "Tl02f3CoverageOnly!";
const keepSeed = process.env.TL02F3_KEEP_SEED === "1";

const databaseUrl = process.env.VERIFY_DATABASE_URL?.trim() || "";
const skip = databaseUrl
  ? false
  : "set VERIFY_DATABASE_URL to a disposable migrated database to run these";

function sameDisposableTarget() {
  const keys = ["DATABASE_URL", "DIRECT_URL", "VERIFY_DATABASE_URL"] as const;
  const targets = keys.map((key) => ({ key, ...assertDisposableDatabaseUrl(process.env[key]) }));
  const [first] = targets;
  assert.ok(first);
  for (const target of targets) {
    assert.equal(target.databaseName, first.databaseName, `${target.key} names a different database`);
    assert.equal(target.host, first.host, `${target.key} names a different host`);
  }
  return first.databaseName;
}

test("historical coverage reads reuse the owner and do not write", { skip }, async () => {
  const databaseName = sameDisposableTarget();
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const suffix = randomBytes(4).toString("hex");
  const facilityIds: string[] = [];
  const serviceDate = facilityLocalDateToServiceDate(DAY);
  const startsAt = parseFacilityLocalScheduledStartOnDate("07:00", DAY, ZONE);
  const endsAt = parseFacilityLocalScheduledStartOnDate("15:00", DAY, ZONE);
  assert.ok(startsAt && endsAt);

  async function removeFacility(facilityId: string) {
    await db.operationalEvidenceFieldValue.deleteMany({ where: { record: { facilityId } } });
    await db.operationalEvidenceRecord.deleteMany({ where: { facilityId } });
    await db.logAttachmentDailyWindow.deleteMany({ where: { attachment: { facilityId } } });
    await db.logAttachment.deleteMany({ where: { facilityId } });
    await db.catalogLogDefinition.deleteMany({ where: { stableKey: { contains: suffix } } });
    await db.coverageEpisodeTransition.deleteMany({ where: { episode: { facilityId } } });
    await db.coverageEpisode.deleteMany({ where: { facilityId } });
    await db.notificationRecipient.deleteMany({ where: { notification: { facilityId } } });
    await db.notification.deleteMany({ where: { facilityId } });
    await db.notificationOutbox.deleteMany({ where: { facilityId } });
    await db.operationalAssignmentEvent.deleteMany({ where: { facilityId } });
    await db.operationalAssignmentLocation.deleteMany({ where: { assignment: { facilityId } } });
    await db.operationalAssignment.deleteMany({ where: { facilityId } });
    await db.operationalAssignmentPlan.deleteMany({ where: { facilityId } });
    await db.operationalAssignmentTemplateItem.deleteMany({ where: { template: { facilityId } } });
    await db.operationalAssignmentTemplate.deleteMany({ where: { facilityId } });
    await db.scheduleEntry.deleteMany({ where: { employee: { facilityId } } });
    await db.departmentOperationalCycleLocation.deleteMany({ where: { cycle: { facilityId } } });
    await db.departmentOperationalCycle.deleteMany({ where: { facilityId } });
    await db.employeeDepartment.deleteMany({ where: { employee: { facilityId } } });
    const employees = await db.employee.findMany({ where: { facilityId }, select: { userId: true } });
    await db.employee.deleteMany({ where: { facilityId } });
    await db.userFacilityRolePeriod.deleteMany({ where: { userFacilityAccess: { facilityId } } });
    await db.userFacilityAccess.deleteMany({ where: { facilityId } });
    const userIds = employees.map((row) => row.userId).filter((id): id is string => Boolean(id));
    if (userIds.length > 0) await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.unitSpaceResponsibility.deleteMany({ where: { space: { facilityId } } });
    await db.unitSpace.deleteMany({ where: { facilityId } });
    await db.unit.deleteMany({ where: { facilityId } });
    await db.department.deleteMany({ where: { facilityId } });
    const facilityRow = await db.facility.findUnique({
      where: { id: facilityId },
      select: { organizationId: true },
    });
    await db.facility.delete({ where: { id: facilityId } });
    if (facilityRow) {
      const remaining = await db.facility.count({ where: { organizationId: facilityRow.organizationId } });
      if (remaining === 0) await db.organization.delete({ where: { id: facilityRow.organizationId } });
    }
  }

  try {
    // sameDisposableTarget checks the shared allowlist, including CI, before connection.
    const [connected] = await db.$queryRaw<Array<{ name: string }>>`SELECT current_database()::text AS name`;
    assert.equal(connected?.name, databaseName, "Connected database differs from verified target");

    const organization = await db.organization.create({
      data: { name: `TL-02F3 Coverage ${suffix}`, organizationType: "LONG_TERM_CARE" },
      select: { id: true },
    });
    const facility = await db.facility.create({
      data: {
        organizationId: organization.id,
        displayName: `TL-02F3 Coverage ${suffix}`,
        timezone: ZONE,
        onboardingCompletedAt: NOW,
        onboardingCurrentStep: "complete",
      },
      select: { id: true },
    });
    facilityIds.push(facility.id);
    const dietary = await db.department.create({
      data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition", isActive: true },
      select: { id: true },
    });
    const evs = await db.department.create({
      data: { facilityId: facility.id, key: "EVS", name: "Environmental Services", isActive: true },
      select: { id: true },
    });
    const unit = await db.unit.create({
      data: { facilityId: facility.id, name: "North", unitType: "RESIDENT_AREA", hierarchyRole: "NEIGHBORHOOD" },
      select: { id: true },
    });
    const room2C = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: "2C Front Park", spaceType: "PATIENT_ROOM" },
      select: { id: true },
    });
    const room2D = await db.unitSpace.create({
      data: { facilityId: facility.id, unitId: unit.id, name: "2D Delaware Park", spaceType: "PATIENT_ROOM" },
      select: { id: true },
    });
    await db.unitSpaceResponsibility.createMany({
      data: [
        { spaceId: room2C.id, departmentId: dietary.id },
        { spaceId: room2D.id, departmentId: dietary.id },
        { spaceId: room2C.id, departmentId: evs.id },
        { spaceId: room2D.id, departmentId: evs.id },
      ],
    });
    await db.departmentOperationalCycle.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        stableKey: "lunch",
        label: "Lunch",
        cycleType: "SERVICE",
        startLocal: "12:00",
        endLocal: "13:00",
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: facilityLocalDateToServiceDate("2026-01-01"),
        status: "PUBLISHED",
        locationMode: "ALL_DEPARTMENT_UNITS",
      },
    });
    await db.operationalAssignmentTemplate.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        stableKey: `server-${suffix}`,
        name: "Lunch server",
        status: "PUBLISHED",
        isActive: true,
        effectiveFrom: facilityLocalDateToServiceDate("2026-01-01"),
        items: {
          create: {
            roleKey: "SERVER",
            roleLabel: "Server",
            requiredCount: 1,
            spaceId: room2C.id,
            sortOrder: 1,
            applicableOperationalCycleStableKeys: ["lunch"],
          },
        },
      },
    });
    const plan = await db.operationalAssignmentPlan.create({
      data: { facilityId: facility.id, departmentId: dietary.id, serviceDate, status: "CONFIRMED" },
      select: { id: true },
    });
    const managerRole =
      (await db.role.findFirst({ where: { key: "MANAGER" }, select: { id: true } })) ??
      (await db.role.create({ data: { key: "MANAGER", name: "Manager" }, select: { id: true } }));
    const staffRole =
      (await db.role.findFirst({ where: { key: "STAFF" }, select: { id: true } })) ??
      (await db.role.create({ data: { key: "STAFF", name: "Staff" }, select: { id: true } }));
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const { ensureUserFacilityAccessGrant } = await import("@/lib/facility-access/assert-user-facility-access");

    async function account(email: string, roleId: string, roleKey: "MANAGER" | "STAFF", departmentId: string) {
      const user = await db.user.create({
        data: {
          email,
          displayName: email,
          passwordHash,
          facilityId: facility.id,
          roleId,
          emailVerifiedAt: NOW,
          isActive: true,
        },
        select: { id: true },
      });
      await ensureUserFacilityAccessGrant(db, { userId: user.id, facilityId: facility.id, roleKey });
      const employee = await db.employee.create({
        data: {
          facilityId: facility.id,
          firstName: roleKey === "MANAGER" ? "Manager" : "Server",
          lastName: email.includes("sibling") ? "Sibling" : email.includes("replacement") ? "Replacement" : "Front",
          userId: user.id,
          primaryDepartmentId: departmentId,
          roleType: roleKey,
        },
        select: { id: true },
      });
      await db.employeeDepartment.create({
        data: { employeeId: employee.id, departmentId, roleType: roleKey },
      });
      return employee;
    }

    const managerEmail = `tl02f3-manager-${suffix}@example.invalid`;
    const staffEmail = `tl02f3-staff-${suffix}@example.invalid`;
    const front = await account(`tl02f3-front-${suffix}@example.invalid`, staffRole.id, "STAFF", dietary.id);
    const replacement = await account(`tl02f3-replacement-${suffix}@example.invalid`, staffRole.id, "STAFF", dietary.id);
    const sibling = await account(`tl02f3-sibling-${suffix}@example.invalid`, staffRole.id, "STAFF", dietary.id);
    if (keepSeed) {
      await account(managerEmail, managerRole.id, "MANAGER", dietary.id);
      await account(staffEmail, staffRole.id, "STAFF", dietary.id);
    }

    async function assign(employeeId: string, spaceId: string) {
      const row = await db.operationalAssignment.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          planId: plan.id,
          employeeId,
          serviceDate,
          roleKey: "SERVER",
          roleLabel: "Server",
          status: "PLANNED",
          unitId: unit.id,
          startsAt,
          endsAt,
        },
        select: { id: true },
      });
      await db.operationalAssignmentLocation.create({
        data: { assignmentId: row.id, unitSpaceId: spaceId, unitId: unit.id, labelSnapshot: spaceId },
      });
      return row;
    }

    const frontAssignment = await assign(front.id, room2C.id);
    const siblingAssignment = await assign(sibling.id, room2D.id);
    await db.scheduleEntry.create({
      data: {
        employeeId: front.id,
        departmentId: dietary.id,
        date: serviceDate,
        shift: "FULL_DAY",
        plannedStart: "07:00",
        plannedEnd: "15:00",
      },
    });

    const catalog = await db.catalogLogDefinition.create({
      data: {
        stableKey: `cooler-${suffix}`,
        name: "Cooler Temperature",
        purposeType: "LOG",
        status: "PUBLISHED",
        publishedAt: facilityLocalDateToServiceDate("2026-12-01"),
      },
      select: { id: true, stableKey: true },
    });
    const attachment = await db.logAttachment.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        stableKey: `cooler-2c-${suffix}`,
        catalogDefinitionId: catalog.id,
        catalogStableKey: catalog.stableKey,
        catalogVersion: 1,
        effectiveFrom: facilityLocalDateToServiceDate("2026-12-01"),
        targetKind: "SPACE",
        spaceId: room2C.id,
        timingMode: "DAILY_WINDOWS",
        dailyWindows: { create: { label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 10 } },
      },
      select: { id: true, stableKey: true },
    });
    await db.logAttachment.update({
      where: { id: attachment.id },
      data: { createdAt: facilityLocalDateToServiceDate("2026-12-01"), updatedAt: facilityLocalDateToServiceDate("2026-12-01") },
    });
    const preview = await loadOperationalReviewDay({
      client: db,
      facilityId: facility.id,
      serviceDate: DAY,
      departmentId: dietary.id,
      now: NOW,
      includeRecordAudit: true,
    });
    const requirement = preview.auditSlots?.find((row) => row.spaceId === room2C.id);
    assert.ok(requirement);
    await db.operationalEvidenceRecord.create({
      data: {
        facilityId: facility.id,
        departmentId: dietary.id,
        logAttachmentId: attachment.id,
        attachmentStableKey: attachment.stableKey,
        catalogDefinitionId: catalog.id,
        templateStableKey: catalog.stableKey,
        templateVersion: 1,
        templateName: "Cooler Temperature",
        purposeType: "LOG",
        requirementKey: requirement.requirementKey,
        logRequirementKey: requirement.requirementKey,
        operationalDate: serviceDate,
        scheduleKind: "FIXED_DAILY_WINDOW",
        spaceId: room2C.id,
        placeLabelSnapshot: "2C Front Park",
        occurredAt: new Date("2026-12-14T16:57:00.000Z"),
        recordedAt: new Date("2026-12-14T17:04:00.000Z"),
        recordedByLabel: "Server Front",
        templateSnapshotJson: { name: "Cooler Temperature" },
        values: { create: { fieldKey: "temperature", label: "Temperature", fieldType: "TEMPERATURE", valueNumber: 37 } },
      },
    });

    const scope = { facilityId: facility.id, departmentId: dietary.id, serviceDateKey: DAY };
    const beforeCallOff = await loadCoverageSlotSnapshot(db, scope);
    const beforeSlot = [...beforeCallOff.values()].find((row) => row.spaceId === room2C.id);
    assert.equal(beforeSlot?.state, "COVERED");
    assert.deepEqual(beforeSlot?.fillingAssignmentIds, [frontAssignment.id]);

    await markShiftsCalledOff({
      facilityId: facility.id,
      employeeId: front.id,
      serviceDate: DAY,
      reason: "Sick",
      now: new Date("2026-12-14T17:30:00.000Z"),
    });
    const replacementAssignment = await assign(replacement.id, room2C.id);

    async function counts() {
      const where = { facilityId: facility.id };
      const [episodes, transitions, assignments, shifts, records, notifications] = await Promise.all([
        db.coverageEpisode.count({ where }),
        db.coverageEpisodeTransition.count({ where: { episode: where } }),
        db.operationalAssignment.count({ where }),
        db.scheduleEntry.count({ where: { employee: where } }),
        db.operationalEvidenceRecord.count({ where }),
        db.notification.count({ where }),
      ]);
      return { episodes, transitions, assignments, shifts, records, notifications };
    }

    const baseline = await counts();
    assert.equal(baseline.assignments, 3);
    assert.equal(baseline.shifts, 1);
    assert.equal(baseline.records, 1);
    assert.ok(baseline.episodes >= 1);
    assert.ok(baseline.transitions >= 1);

    const owner = await loadCoverageSlotSnapshot(db, scope);
    const ownerSlot = [...owner.values()].find((row) => row.spaceId === room2C.id);
    assert.equal(ownerSlot?.state, "COVERED");
    assert.deepEqual(ownerSlot?.fillingAssignmentIds, [replacementAssignment.id]);
    assert.equal(ownerSlot?.fillingAssignmentIds.includes(frontAssignment.id), false);
    assert.equal(ownerSlot?.fillingAssignmentIds.includes(siblingAssignment.id), false);

    for (let pass = 0; pass < 2; pass += 1) {
      const day = await loadOperationalReviewDay({
        client: db,
        facilityId: facility.id,
        serviceDate: DAY,
        departmentId: dietary.id,
        now: NOW,
        includeRecordAudit: true,
      });
      const range = await loadOperationalReviewRange({
        client: db,
        facilityId: facility.id,
        startServiceDate: PRIOR,
        endServiceDate: DAY,
        departmentId: dietary.id,
        now: NOW,
        includeRecordAudit: true,
      });
      assert.equal(range.ok, true);
      if (!range.ok) continue;
      const direct = presentOperationalReviewDay(day.model, { spaceId: room2C.id, todayKey: day.facts.todayKey });
      const ranged = presentOperationalReviewRange(range.model, { spaceId: room2C.id });
      const linked = ranged.presentedDays.find((row) => row.serviceDate === DAY);
      assert.deepEqual(
        linked?.coverage.slots.map((row) => [row.state, row.requiredCount, row.assignedCount]),
        direct.coverage.slots.map((row) => [row.state, row.requiredCount, row.assignedCount]),
      );
      assert.equal(direct.coverage.slots[0]?.state, "covered");
      assert.equal(direct.coverage.slots[0]?.assignedCount, 1);
      assert.equal(direct.coverage.assignments.some((row) => row.id === siblingAssignment.id), false);
      assert.equal(direct.coverage.assignments.some((row) => row.id === replacementAssignment.id), true);
      assert.equal(direct.coverage.assignments.some((row) => row.id === frontAssignment.id), true);
      assert.equal(direct.presence.exceptions.some((row) => row.kind === "called_off"), true);
      assert.equal(direct.presence.attendanceClaimed, false);
      assert.equal(direct.coverage.observedEpisodes.length >= 1, true);
      const value = day.auditSlots?.find((row) => row.spaceId === room2C.id)?.record?.valueNumber;
      assert.equal(value, 37);
      const allRooms = presentOperationalReviewDay(day.model, { todayKey: day.facts.todayKey });
      assert.equal(allRooms.coverage.assignments.some((row) => row.id === siblingAssignment.id), true);
      const only2D = presentOperationalReviewDay(day.model, { spaceId: room2D.id, todayKey: day.facts.todayKey });
      assert.equal(only2D.coverage.assignments.some((row) => row.id === replacementAssignment.id), false);
      assert.equal(only2D.coverage.slots.length, 0);
      const again = await loadCoverageSlotSnapshot(db, scope);
      assert.deepEqual(
        [...again.values()].find((row) => row.spaceId === room2C.id)?.fillingAssignmentIds,
        [replacementAssignment.id],
      );
    }

    // Exercise split shifts and department room scope without altering the browser seed.
    const rollback = new Error("rollback the supplemental Coverage fixture");
    const actual: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    await assert.rejects(
      db.$transaction(async (tx) => {
        const report = async (departmentId: string | null, spaceId: string | null) => {
          const params = { client: tx, facilityId: facility.id, departmentId, now: NOW, includeRecordAudit: true };
          const one = await loadOperationalReviewDay({ ...params, serviceDate: DAY });
          const days = await loadOperationalReviewRange({
            ...params, startServiceDate: PRIOR, endServiceDate: DAY,
          });
          if (!days.ok) throw new Error("Invalid fixture interval");
          const direct = presentOperationalReviewDay(one.model, { spaceId, todayKey: one.facts.todayKey });
          const ranged = presentOperationalReviewRange(days.model, { spaceId });
          const linked = ranged.presentedDays.find((row) => row.serviceDate === DAY);
          assert.ok(linked);
          return { day: direct, range: linked };
        };

        // One replacement has two assignments. The evening absence belongs to 2D alone.
        const evening = await tx.operationalAssignment.create({
          data: {
            facilityId: facility.id, departmentId: dietary.id, planId: plan.id, serviceDate,
            employeeId: replacement.id, roleKey: "SERVER", roleLabel: "Server", status: "PLANNED",
            unitId: unit.id, startsAt: new Date("2026-12-14T20:00Z"), endsAt: new Date("2026-12-15T04:00Z"),
          },
        });
        await tx.operationalAssignmentLocation.create({
          data: { assignmentId: evening.id, unitSpaceId: room2D.id, unitId: unit.id, labelSnapshot: "2D" },
        });
        const shiftBase = { employeeId: replacement.id, departmentId: dietary.id, date: serviceDate };
        await tx.scheduleEntry.createMany({
          data: [
            { ...shiftBase, shift: "LUNCH", plannedStart: "07:00", plannedEnd: "15:00" },
            {
              ...shiftBase, shift: "DINNER", plannedStart: "15:00", plannedEnd: "23:00",
              calledOffAt: new Date("2026-12-14T19:58Z"), callOffReason: "Sick",
            },
          ],
        });
        for (const [label, room, count, calledOff] of [
          ["2C", room2C.id, 2, ["front"]],
          ["2D", room2D.id, 1, ["replacement"]],
          ["department", null, 3, ["front", "replacement"]],
        ] as const) {
          for (const [view, shown] of Object.entries(await report(dietary.id, room))) {
            const key = label + " " + view;
            actual[key] = {
              shifts: shown.presence.scheduled.length,
              absent: shown.presence.exceptions.map((row) =>
                row.employeeId === front.id ? "front" : row.employeeId === replacement.id ? "replacement" : "other",
              ).sort(),
            };
            expected[key] = { shifts: count, absent: calledOff };
          }
        }

        // Only EVS serves 2D. A Dietary Unit need must not create a second room gap there.
        await tx.unitSpaceResponsibility.deleteMany({ where: { spaceId: room2D.id, departmentId: dietary.id } });
        await tx.operationalAssignmentTemplateItem.updateMany({
          where: { template: { facilityId: facility.id, departmentId: dietary.id }, spaceId: room2C.id },
          data: { unitId: unit.id, spaceId: null },
        });
        await tx.operationalAssignment.update({ where: { id: siblingAssignment.id }, data: { status: "CANCELLED" } });
        const ownerRows = [...(await loadCoverageSlotSnapshot(tx, scope)).values()];
        assert.deepEqual(ownerRows.map((row) => [row.spaceId, row.state]), [[room2C.id, "COVERED"]]);
        for (const departmentId of [dietary.id, null]) {
          for (const [view, shown] of Object.entries(await report(departmentId, null))) {
            const key = (departmentId ? "Dietary " : "facility ") + view;
            actual[key] = shown.coverage.slots.map((row) => [
              row.spaceId === room2C.id ? "2C" : row.spaceId === room2D.id ? "2D" : "other", row.state,
            ]);
            expected[key] = [["2C", "covered"]];
          }
        }

        // Fall back to the parent Unit for a called-off employee. Only 2C belongs to Dietary.
        await tx.operationalAssignmentLocation.deleteMany({ where: { assignmentId: frontAssignment.id } });
        for (const [label, room, visible] of [
          ["2C", room2C.id, true],
          ["2D", room2D.id, false],
          ["all", null, true],
        ] as const) {
          for (const [view, shown] of Object.entries(await report(null, room))) {
            const key = "unit staff " + label + " " + view;
            actual[key] = {
              assignment: shown.coverage.assignments.some((row) => row.id === frontAssignment.id),
              shift: shown.presence.scheduled.some((row) => row.employeeId === front.id),
              absence: shown.presence.exceptions.some((row) => row.employeeId === front.id),
            };
            expected[key] = { assignment: visible, shift: visible, absence: visible };
          }
        }
        throw rollback;
      }, { timeout: 30000 }),
      (error: unknown) => error === rollback,
    );
    assert.deepEqual(await counts(), baseline);
    assert.deepEqual(actual, expected);

    assert.deepEqual(await counts(), baseline);
    if (keepSeed) {
      writeFileSync(
        "/tmp/tl02f3-coverage.json",
        JSON.stringify({
          databaseName,
          managerEmail,
          staffEmail,
          password: PASSWORD,
          facilityId: facility.id,
          room2C: room2C.id,
          room2D: room2D.id,
          catalogStableKey: catalog.stableKey,
        }),
      );
      facilityIds.length = 0;
    }
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    for (const facilityId of facilityIds) await removeFacility(facilityId);
    await db.$disconnect();
  }
});
