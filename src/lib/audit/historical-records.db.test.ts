/**
 * Historical Records on a migrated disposable database.
 * Opt in by pointing DATABASE_URL, DIRECT_URL, and VERIFY_DATABASE_URL at the same
 * disposable database. Report reads must not write owner rows.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import test from "node:test";

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

import { auditRecordsToCsv, scopeAuditSlots } from "@/lib/audit/audit-records";
import { loadAuditOperationalRecords } from "@/lib/audit/load-audit-records";
import { loadOperationalReviewDay } from "@/lib/operational-review/load-operational-review-day";
import { loadOperationalReviewRange } from "@/lib/operational-review/load-operational-review-range";
import { presentOperationalReviewDay } from "@/lib/operational-review/present-operational-review-day";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";

const DAY = "2026-12-14";
const NEXT = "2026-12-15";
const PRIOR = "2026-12-13";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const PASSWORD = "Tl02f2RecordsOnly!";
const keepSeed = process.env.TL02F2_KEEP_SEED === "1";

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
  assert.equal(
    first.databaseName.startsWith("ltc_verify_") ||
      first.databaseName.startsWith("ltc_test_") ||
      first.databaseName.startsWith("ltc_ci_"),
    true,
  );
  return first.databaseName;
}

function serviceDate(key: string) {
  return new Date(`${key}T00:00:00.000Z`);
}

test(
  "repeated record reads keep owner rows and separate rooms and departments",
  { skip },
  async () => {
    const databaseName = sameDisposableTarget();
    const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    const suffix = randomBytes(4).toString("hex");
    const facilityIds: string[] = [];

    async function removeFacility(facilityId: string) {
      await db.operationalEvidenceFieldValue.deleteMany({ where: { record: { facilityId } } });
      await db.operationalEvidenceRecord.deleteMany({ where: { facilityId } });
      await db.operationalRecordWaiver.deleteMany({ where: { facilityId } });
      await db.logAttachmentDailyWindow.deleteMany({ where: { attachment: { facilityId } } });
      await db.logAttachment.deleteMany({ where: { facilityId } });
      await db.placeNameChange.deleteMany({ where: { facilityId } });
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
      const leftovers = await db.facility.findMany({
        where: { displayName: { startsWith: "TL-02F2 Records" } },
        select: { id: true },
      });
      for (const leftover of leftovers) await removeFacility(leftover.id);

      const organization = await db.organization.create({
        data: { name: `TL-02F2 Records ${suffix}`, organizationType: "LONG_TERM_CARE" },
        select: { id: true },
      });
      const facility = await db.facility.create({
        data: {
          organizationId: organization.id,
          displayName: `TL-02F2 Records ${suffix}`,
          timezone: "America/New_York",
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
        data: { facilityId: facility.id, name: "Neighborhood", unitType: "RESIDENT_AREA" },
        select: { id: true },
      });
      const room2C = await db.unitSpace.create({
        data: { facilityId: facility.id, unitId: unit.id, name: "Renamed 2C", spaceType: "PATIENT_ROOM" },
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
        ],
      });
      await db.placeNameChange.create({
        data: {
          facilityId: facility.id,
          placeKind: "SPACE",
          unitSpaceId: room2C.id,
          previousLabel: "2C Front Park",
          newLabel: "Renamed 2C",
          effectiveFrom: serviceDate("2026-12-15"),
          recordedAt: NOW,
        },
      });
      const catalog = await db.catalogLogDefinition.create({
        data: {
          stableKey: `cooler-${suffix}`,
          name: "Cooler Temperature",
          purposeType: "LOG",
          status: "PUBLISHED",
          publishedAt: serviceDate("2026-12-01"),
        },
        select: { id: true, stableKey: true },
      });

      async function attach(departmentId: string, spaceId: string, stableKey: string) {
        const row = await db.logAttachment.create({
          data: {
            facilityId: facility.id,
            departmentId,
            stableKey,
            catalogDefinitionId: catalog.id,
            catalogStableKey: catalog.stableKey,
            catalogVersion: 1,
            effectiveFrom: serviceDate("2026-12-01"),
            targetKind: "SPACE",
            spaceId,
            timingMode: "DAILY_WINDOWS",
            waiverAllowed: true,
            dailyWindows: {
              create: { label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 10 },
            },
          },
          select: { id: true, stableKey: true },
        });
        const publishedAt = serviceDate("2026-12-01");
        await db.logAttachment.update({
          where: { id: row.id },
          data: { createdAt: publishedAt, updatedAt: publishedAt },
        });
        return row;
      }

      const dietary2C = await attach(dietary.id, room2C.id, `cooler-2c-${suffix}`);
      const dietary2D = await attach(dietary.id, room2D.id, `cooler-2d-${suffix}`);
      const evs2C = await attach(evs.id, room2C.id, `evs-2c-${suffix}`);

      const preview = await loadAuditOperationalRecords(db, {
        facilityId: facility.id,
        departmentId: dietary.id,
        fromDateKey: DAY,
        toDateKey: DAY,
        catalogStableKey: catalog.stableKey,
        now: NOW,
      });
      const key2C = preview.slots.find((row) => row.spaceId === room2C.id)?.requirementKey;
      assert.ok(key2C);
      const managerRole =
        (await db.role.findFirst({ where: { key: "MANAGER" }, select: { id: true } })) ??
        (await db.role.create({ data: { key: "MANAGER", name: "Manager" }, select: { id: true } }));
      const staffRole =
        (await db.role.findFirst({ where: { key: "STAFF" }, select: { id: true } })) ??
        (await db.role.create({ data: { key: "STAFF", name: "Staff" }, select: { id: true } }));
      const passwordHash = await bcrypt.hash(PASSWORD, 4);
      const { ensureUserFacilityAccessGrant } = await import("@/lib/facility-access/assert-user-facility-access");
      async function account(email: string, roleId: string, roleKey: "MANAGER" | "STAFF") {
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
            firstName: "TL02F2",
            lastName: roleKey,
            userId: user.id,
            primaryDepartmentId: dietary.id,
            roleType: roleKey,
          },
          select: { id: true },
        });
        await db.employeeDepartment.create({
          data: { employeeId: employee.id, departmentId: dietary.id, roleType: roleKey },
        });
      }
      const managerEmail = `tl02f2-manager-${suffix}@example.invalid`;
      const staffEmail = `tl02f2-staff-${suffix}@example.invalid`;
      if (keepSeed) {
        await account(managerEmail, managerRole.id, "MANAGER");
        await account(staffEmail, staffRole.id, "STAFF");
      }

      await db.operationalEvidenceRecord.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          logAttachmentId: dietary2C.id,
          attachmentStableKey: dietary2C.stableKey,
          catalogDefinitionId: catalog.id,
          templateStableKey: catalog.stableKey,
          templateVersion: 1,
          templateName: "Cooler Temperature",
          purposeType: "LOG",
          requirementKey: key2C,
          logRequirementKey: key2C,
          operationalDate: serviceDate(DAY),
          scheduleKind: "FIXED_DAILY_WINDOW",
          spaceId: room2C.id,
          placeLabelSnapshot: "2C Front Park",
          occurredAt: new Date("2026-12-14T16:57:00.000Z"),
          recordedAt: new Date("2026-12-14T17:04:00.000Z"),
          recordedByLabel: "Server 2C",
          templateSnapshotJson: { name: "Cooler Temperature" },
          values: {
            create: {
              fieldKey: "temperature",
              label: "Temperature",
              fieldType: "TEMPERATURE",
              valueNumber: 37,
            },
          },
        },
      });

      async function counts() {
        const [records, attachments, waivers, windows, catalogs] = await Promise.all([
          db.operationalEvidenceRecord.count({ where: { facilityId: facility.id } }),
          db.logAttachment.count({ where: { facilityId: facility.id } }),
          db.operationalRecordWaiver.count({ where: { facilityId: facility.id } }),
          db.logAttachmentDailyWindow.count({ where: { attachment: { facilityId: facility.id } } }),
          db.catalogLogDefinition.count({ where: { stableKey: catalog.stableKey } }),
        ]);
        return { records, attachments, waivers, windows, catalogs };
      }

      const before = await counts();
      assert.deepEqual(before, { records: 1, attachments: 3, waivers: 0, windows: 3, catalogs: 1 });

      async function readOnce() {
        const dietaryDay = await loadOperationalReviewDay({
          client: db,
          facilityId: facility.id,
          serviceDate: DAY,
          departmentId: dietary.id,
          now: NOW,
        });
        const evsDay = await loadOperationalReviewDay({
          client: db,
          facilityId: facility.id,
          serviceDate: DAY,
          departmentId: evs.id,
          now: NOW,
        });
        const combined = await loadOperationalReviewDay({
          client: db,
          facilityId: facility.id,
          serviceDate: DAY,
          departmentId: null,
          now: NOW,
        });
        const range = await loadOperationalReviewRange({
          client: db,
          facilityId: facility.id,
          startServiceDate: PRIOR,
          endServiceDate: DAY,
          departmentId: dietary.id,
          now: NOW,
        });
        const reportDay = await loadOperationalReviewDay({
          client: db,
          facilityId: facility.id,
          serviceDate: DAY,
          departmentId: dietary.id,
          now: NOW,
          includeRecordAudit: true,
        });
        const reportRange = await loadOperationalReviewRange({
          client: db,
          facilityId: facility.id,
          startServiceDate: PRIOR,
          endServiceDate: DAY,
          departmentId: dietary.id,
          now: NOW,
          includeRecordAudit: true,
        });
        const dietaryAudit = await loadAuditOperationalRecords(db, {
          facilityId: facility.id,
          departmentId: dietary.id,
          fromDateKey: PRIOR,
          toDateKey: DAY,
          catalogStableKey: catalog.stableKey,
          now: NOW,
        });
        const evsAudit = await loadAuditOperationalRecords(db, {
          facilityId: facility.id,
          departmentId: evs.id,
          fromDateKey: DAY,
          toDateKey: DAY,
          catalogStableKey: catalog.stableKey,
          now: NOW,
        });
        return { dietaryDay, evsDay, combined, range, reportDay, reportRange, dietaryAudit, evsAudit };
      }

      for (let pass = 0; pass < 2; pass += 1) {
        const read = await readOnce();
        const dietaryStates = read.dietaryDay.model.evidence.occurrences.map((row) => [
          row.spaceId,
          row.state,
        ]);
        assert.deepEqual(
          dietaryStates.sort(),
          [
            [room2C.id, "completed"],
            [room2D.id, "not_complete"],
          ].sort(),
        );
        assert.equal(
          read.dietaryDay.model.evidence.occurrences.some((row) => row.attachmentStableKey === evs2C.stableKey),
          false,
        );
        const roomFilter = presentOperationalReviewDay(read.dietaryDay.model, {
          spaceId: room2C.id,
          todayKey: read.dietaryDay.facts.todayKey,
        });
        assert.deepEqual(
          roomFilter.evidence.attention.concat(roomFilter.evidence.completed).map((row) => row.requirementKey),
          read.dietaryDay.model.evidence.occurrences
            .filter((row) => row.spaceId === room2C.id)
            .map((row) => row.requirementKey),
        );
        const unmatched = presentOperationalReviewDay(read.dietaryDay.model, {
          spaceId: "no-match",
          todayKey: read.dietaryDay.facts.todayKey,
        });
        assert.equal(unmatched.evidence.attention.length, 0);
        assert.equal(unmatched.evidence.completed.length, 0);
        assert.deepEqual(
          read.evsDay.model.evidence.occurrences.map((row) => [row.attachmentStableKey, row.state]),
          [[evs2C.stableKey, "not_complete"]],
        );
        const combinedKeys = read.combined.model.evidence.occurrences.map((row) => row.attachmentStableKey).sort();
        assert.deepEqual(combinedKeys, [dietary2C.stableKey, dietary2D.stableKey, evs2C.stableKey].sort());
        assert.equal(read.range.ok, true);
        const scoped = scopeAuditSlots(read.dietaryAudit.slots, room2C.id);
        assert.equal(scoped.every((row) => row.spaceId === room2C.id), true);
        assert.equal(scoped.some((row) => row.record?.valueNumber === 37), true);
        assert.equal(scoped.some((row) => row.placeLabel === "2C Front Park"), true);
        assert.equal(scopeAuditSlots(read.dietaryAudit.slots, "no-match").length, 0);
        assert.equal(read.evsAudit.slots.every((row) => row.departmentId === evs.id), true);
        assert.equal(read.evsAudit.slots.some((row) => row.record?.id), false);
        assert.equal(dietary2D.stableKey.length > 0, true);
        assert.deepEqual(
          read.reportDay.model.evidence.occurrences.map((row) => [row.spaceId, row.state]).sort(),
          dietaryStates.sort(),
        );
        assert.equal(read.reportDay.auditSlots?.some((row) => row.record?.valueNumber === 37), true);
        assert.equal(read.reportRange.ok, true);
        if (read.reportRange.ok) {
          const reportStates = read.reportRange.model.days
            .flatMap((day) => day.evidence.occurrences)
            .filter((row) => row.spaceId === room2C.id && row.operationalDateKey === DAY)
            .map((row) => row.state);
          assert.deepEqual(reportStates, ["completed"]);
        }
      }

      assert.deepEqual(await counts(), before);

      const unitAttachment = await db.logAttachment.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          stableKey: `unit-cooler-${suffix}`,
          catalogDefinitionId: catalog.id,
          catalogStableKey: catalog.stableKey,
          catalogVersion: 1,
          effectiveFrom: serviceDate("2026-12-01"),
          targetKind: "UNIT",
          unitId: unit.id,
          timingMode: "DAILY_WINDOWS",
          waiverAllowed: true,
          localDisplayLabel: "Unit check",
          dailyWindows: {
            create: { label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 10 },
          },
        },
        select: { id: true },
      });
      await db.logAttachment.update({
        where: { id: unitAttachment.id },
        data: {
          createdAt: serviceDate("2026-12-01"),
          updatedAt: new Date("2026-12-15T16:30:00.000Z"),
        },
      });
      const parent = await db.operationalEvidenceRecord.findFirstOrThrow({
        where: { facilityId: facility.id, spaceId: room2C.id, followsRecordId: null },
        select: { id: true },
      });
      await db.operationalEvidenceRecord.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          logAttachmentId: dietary2C.id,
          attachmentStableKey: dietary2C.stableKey,
          catalogDefinitionId: catalog.id,
          templateStableKey: catalog.stableKey,
          templateVersion: 1,
          templateName: "Cooler Temperature",
          purposeType: "LOG",
          requirementKey: `followup|${parent.id}|case`,
          logRequirementKey: null,
          followsRecordId: parent.id,
          operationalDate: serviceDate(DAY),
          scheduleKind: "FIXED_DAILY_WINDOW",
          spaceId: room2C.id,
          occurredAt: new Date("2026-12-14T17:10:00.000Z"),
          recordedAt: new Date("2026-12-14T17:12:00.000Z"),
          recordedByLabel: "Server 2C",
          templateSnapshotJson: { name: "Cooler Temperature" },
          values: {
            create: {
              fieldKey: "temperature",
              label: "Temperature",
              fieldType: "TEMPERATURE",
              valueNumber: 36,
            },
          },
        },
      });
      const key2D = preview.slots.find((row) => row.spaceId === room2D.id)?.requirementKey;
      assert.ok(key2D);
      await db.operationalRecordWaiver.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          requirementKey: key2D,
          operationalDate: serviceDate(DAY),
          logAttachmentId: dietary2D.id,
          reason: "Approved",
          recordedByLabel: "Manager",
          recordedAt: new Date("2026-12-14T20:00:00.000Z"),
        },
      });
      const shared = await counts();
      assert.deepEqual(shared, { records: 2, attachments: 4, waivers: 1, windows: 4, catalogs: 1 });
      for (let pass = 0; pass < 2; pass += 1) {
        const report = await loadOperationalReviewDay({
          client: db,
          facilityId: facility.id,
          serviceDate: DAY,
          departmentId: dietary.id,
          now: NOW,
          includeRecordAudit: true,
        });
        const slots = report.auditSlots ?? [];
        const room = slots.find((row) => row.requirementSegmentId === dietary2C.id);
        const unitSlot = slots.find((row) => row.requirementSegmentId === unitAttachment.id);
        const otherRoom = slots.find((row) => row.requirementSegmentId === dietary2D.id);
        assert.equal(room?.slotState, "COMPLETE");
        assert.equal(room?.record?.valueNumber, 37);
        assert.deepEqual(room?.followUps.map((row) => row.valueNumber), [36]);
        assert.equal(unitSlot?.slotState, "UNAVAILABLE");
        assert.equal(unitSlot?.record, null);
        assert.equal(unitSlot?.waiverAllowed, false);
        assert.equal(otherRoom?.slotState, "WAIVED");
        const summaryState: Record<string, string> = {
          COMPLETE: "completed",
          UNAVAILABLE: "unavailable",
          WAIVED: "waived",
          NOT_COMPLETE: "not_complete",
        };
        assert.deepEqual(
          report.model.evidence.occurrences
            .map((row) => [row.attachmentStableKey, row.state])
            .sort(),
          slots.map((row) => [row.attachmentStableKey, summaryState[row.slotState]]).sort(),
        );
      }
      assert.deepEqual(await counts(), shared);

      const dishwasher = await db.catalogLogDefinition.create({
        data: {
          stableKey: `dishwasher-${suffix}`,
          name: "Low-Temperature Chemical Dishwasher Log",
          purposeType: "LOG",
          status: "PUBLISHED",
          publishedAt: serviceDate("2026-12-01"),
          fields: {
            create: [
              {
                fieldKey: "sanitizer_concentration",
                label: "Sanitizer concentration / temperature",
                fieldType: "NUMBER",
                displaySequence: 10,
                unitLabel: "ppm / °F",
              },
              {
                fieldKey: "result",
                label: "Result",
                fieldType: "PASS_NEEDS_ATTENTION",
                displaySequence: 20,
                allowedSelections: ["PASS", "NEEDS_ATTENTION"],
              },
            ],
          },
        },
        select: { id: true, stableKey: true },
      });
      const dishwasherAttachment = await db.logAttachment.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          stableKey: `dishwasher-2c-${suffix}`,
          catalogDefinitionId: dishwasher.id,
          catalogStableKey: dishwasher.stableKey,
          catalogVersion: 1,
          effectiveFrom: serviceDate("2026-12-01"),
          targetKind: "SPACE",
          spaceId: room2C.id,
          timingMode: "DAILY_WINDOWS",
          localDisplayLabel: "Dishwasher",
          dailyWindows: {
            create: { label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 10 },
          },
        },
        select: { id: true, stableKey: true },
      });
      const publishedAt = serviceDate("2026-12-01");
      await db.logAttachment.update({
        where: { id: dishwasherAttachment.id },
        data: { createdAt: publishedAt, updatedAt: publishedAt },
      });
      const dishwasherSnapshot = {
        kind: "CANONICAL_LOG",
        snapshotSchemaVersion: 2,
        catalog: {
          id: dishwasher.id,
          stableKey: dishwasher.stableKey,
          name: "Low-Temperature Chemical Dishwasher Log",
          purposeType: "LOG",
          status: "PUBLISHED",
          fields: [
            {
              fieldKey: "sanitizer_concentration",
              label: "Sanitizer concentration / temperature",
              fieldType: "NUMBER",
              displaySequence: 10,
              unitLabel: "ppm / °F",
            },
            {
              fieldKey: "result",
              label: "Result",
              fieldType: "PASS_NEEDS_ATTENTION",
              displaySequence: 20,
            },
          ],
        },
      };
      const dishwasherPreview = await loadAuditOperationalRecords(db, {
        facilityId: facility.id,
        departmentId: dietary.id,
        fromDateKey: DAY,
        toDateKey: DAY,
        catalogStableKey: dishwasher.stableKey,
        now: NOW,
      });
      const dishwasherKey = dishwasherPreview.slots.find((row) => row.spaceId === room2C.id)?.requirementKey;
      assert.ok(dishwasherKey);
      const dishwasherParent = await db.operationalEvidenceRecord.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          logAttachmentId: dishwasherAttachment.id,
          attachmentStableKey: dishwasherAttachment.stableKey,
          catalogDefinitionId: dishwasher.id,
          templateStableKey: dishwasher.stableKey,
          templateVersion: 1,
          templateName: "Low-Temperature Chemical Dishwasher Log",
          purposeType: "LOG",
          requirementKey: dishwasherKey,
          logRequirementKey: dishwasherKey,
          operationalDate: serviceDate(DAY),
          scheduleKind: "FIXED_DAILY_WINDOW",
          spaceId: room2C.id,
          placeLabelSnapshot: "2C Front Park",
          status: "COMPLETED_WITH_CORRECTIVE_ACTION",
          outOfStandard: true,
          correctiveActionText: "Adjusted",
          occurredAt: new Date("2026-12-14T16:57:00.000Z"),
          recordedAt: new Date("2026-12-14T17:04:00.000Z"),
          recordedByLabel: "Server 2C",
          templateSnapshotJson: dishwasherSnapshot,
          values: {
            create: [
              {
                fieldKey: "result",
                label: "Result",
                fieldType: "PASS_NEEDS_ATTENTION",
                valueText: "NEEDS_ATTENTION",
                outOfStandard: true,
              },
              {
                fieldKey: "sanitizer_concentration",
                label: "Sanitizer concentration / temperature",
                fieldType: "NUMBER",
                valueNumber: 32,
                outOfStandard: true,
              },
            ],
          },
        },
        select: { id: true },
      });
      await db.operationalEvidenceRecord.create({
        data: {
          facilityId: facility.id,
          departmentId: dietary.id,
          logAttachmentId: dishwasherAttachment.id,
          attachmentStableKey: dishwasherAttachment.stableKey,
          catalogDefinitionId: dishwasher.id,
          templateStableKey: dishwasher.stableKey,
          templateVersion: 1,
          templateName: "Low-Temperature Chemical Dishwasher Log",
          purposeType: "LOG",
          requirementKey: `followup|${dishwasherParent.id}|recheck`,
          logRequirementKey: null,
          followsRecordId: dishwasherParent.id,
          operationalDate: serviceDate(NEXT),
          scheduleKind: "FIXED_DAILY_WINDOW",
          spaceId: room2C.id,
          placeLabelSnapshot: "2C Front Park",
          occurredAt: new Date("2026-12-15T16:01:00.000Z"),
          recordedAt: new Date("2026-12-15T16:03:00.000Z"),
          recordedByLabel: "Server 2C",
          templateSnapshotJson: dishwasherSnapshot,
          values: {
            create: [
              {
                fieldKey: "result",
                label: "Result",
                fieldType: "PASS_NEEDS_ATTENTION",
                valueText: "PASS",
              },
              {
                fieldKey: "sanitizer_concentration",
                label: "Sanitizer concentration / temperature",
                fieldType: "NUMBER",
                valueNumber: 87,
              },
            ],
          },
        },
      });
      const withDishwasher = await counts();
      assert.deepEqual(withDishwasher, { records: 4, attachments: 5, waivers: 1, windows: 5, catalogs: 1 });

      async function readDishwasher(fromDateKey: string, toDateKey: string) {
        return loadAuditOperationalRecords(db, {
          facilityId: facility.id,
          departmentId: dietary.id,
          fromDateKey,
          toDateKey,
          catalogStableKey: dishwasher.stableKey,
          now: NOW,
        });
      }

      for (let pass = 0; pass < 2; pass += 1) {
        const ranged = await readDishwasher(DAY, NEXT);
        const original = ranged.slots.find((row) => row.serviceDate === DAY);
        const nextDay = ranged.slots.find((row) => row.serviceDate === NEXT);
        assert.equal(original?.slotState, "COMPLETE_WITH_CORRECTIVE_ACTION");
        assert.equal(original?.record?.valueNumber, 32);
        assert.equal(original?.record?.correctiveActionText, "Adjusted");
        assert.deepEqual(original?.followUps.map((row) => row.valueNumber), [87]);
        assert.deepEqual(original?.scalarResponses?.map((row) => row.value), ["32", "Needs attention"]);
        assert.equal(nextDay?.slotState, "NOT_COMPLETE");
        assert.equal(nextDay?.record, null);
        const csv = auditRecordsToCsv(ranged.slots);
        assert.equal(csv.includes("32"), true);
        assert.equal(csv.includes("87"), true);
        const oneDay = await readDishwasher(DAY, DAY);
        assert.equal(oneDay.slots[0]?.record?.valueNumber, 32);
        assert.deepEqual(oneDay.slots[0]?.followUps, []);
      }
      assert.deepEqual(await counts(), withDishwasher);

      await db.logAttachment.update({
        where: { id: dishwasherAttachment.id },
        data: { updatedAt: new Date("2026-12-15T16:00:00.000Z") },
      });
      const uncertain = await readDishwasher(DAY, NEXT);
      const uncertainOriginal = uncertain.slots.find((row) => row.serviceDate === DAY);
      const uncertainNext = uncertain.slots.find((row) => row.serviceDate === NEXT);
      assert.equal(uncertainOriginal?.slotState, "UNAVAILABLE");
      assert.equal(uncertainOriginal?.record?.valueNumber, 32);
      assert.deepEqual(uncertainOriginal?.followUps.map((row) => row.valueNumber), [87]);
      assert.equal(uncertainNext?.slotState, "NOT_COMPLETE");
      assert.equal(uncertainNext?.record, null);
      const uncertainCsv = auditRecordsToCsv(uncertain.slots);
      assert.equal(uncertainCsv.includes("32"), true);
      assert.equal(uncertainCsv.includes("87"), true);
      assert.deepEqual(await counts(), withDishwasher);
      await db.logAttachment.update({
        where: { id: dishwasherAttachment.id },
        data: { updatedAt: publishedAt },
      });

      assert.equal(databaseName.startsWith("ltc_"), true);
      if (keepSeed) {
        writeFileSync(
          "/tmp/tl02f2-records.json",
          JSON.stringify({
            databaseName,
            managerEmail,
            staffEmail,
            facilityId: facility.id,
            room2C: room2C.id,
            room2D: room2D.id,
            catalogStableKey: catalog.stableKey,
            dishwasherStableKey: dishwasher.stableKey,
          }),
        );
        facilityIds.length = 0;
      }
    } finally {
      for (const facilityId of facilityIds) {
        await db.employeeDepartment.deleteMany({ where: { employee: { facilityId } } });
        const employees = await db.employee.findMany({ where: { facilityId }, select: { id: true, userId: true } });
        await db.employee.deleteMany({ where: { facilityId } });
        const userIds = employees.map((row) => row.userId).filter((id): id is string => Boolean(id));
        if (userIds.length > 0) await db.user.deleteMany({ where: { id: { in: userIds } } });
        await db.userFacilityAccess.deleteMany({ where: { facilityId } });
        await removeFacility(facilityId);
      }
      await db.$disconnect();
    }
  },
);
