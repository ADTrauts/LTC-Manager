import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { PrismaClient } from "@prisma/client";

import { buildLogRequirementKey } from "@/lib/logs-architecture/requirement-key";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import { readRecordFlag, type FlagTarget } from "./record-flag";
import { readRecordReviewEvidence, type RecordReaders, type RecordSlot } from "./record-review";

const databaseUrl = process.env.VERIFY_DATABASE_URL;
if (databaseUrl) assertDisposableDatabaseUrl(databaseUrl);
const skip = databaseUrl ? false : "set VERIFY_DATABASE_URL to a disposable migrated database";

test("the scoped Record query separates two windows, linked rechecks and a changed source", { skip }, async () => {
  assert.ok(databaseUrl);
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const rollback = new Error("rollback synthetic Record fixtures");
  try {
    await assert.rejects(client.$transaction(async (db) => {
      const tag = randomUUID();
      const organization = await db.organization.create({ data: { name: tag } });
      const { id: facilityId } = await db.facility.create({
        data: { organizationId: organization.id, displayName: tag, timezone: "America/New_York" },
      });
      const { id: departmentId } = await db.department.create({
        data: { facilityId, name: "Kitchen", key: "DIETARY" },
      });
      const catalog = await db.catalogLogDefinition.create({
        data: { stableKey: tag, name: "Test check", status: "PUBLISHED", purposeType: "LOG" },
      });
      const operationalDate = new Date("2026-12-26T00:00:00Z");
      const recordedAt = new Date("2026-12-26T14:00:00Z");
      const attachment = await db.logAttachment.create({
        data: {
          facilityId, departmentId, stableKey: tag, catalogDefinitionId: catalog.id,
          catalogStableKey: tag, catalogVersion: 1, effectiveFrom: operationalDate,
          targetKind: "DEPARTMENT", targetDepartmentId: departmentId, timingMode: "DAILY_WINDOWS",
          dailyWindows: { create: [
            { label: "AM", startLocal: "08:00", endLocal: "10:00", displaySequence: 1 },
            { label: "PM", startLocal: "14:00", endLocal: "16:00", displaySequence: 2 },
          ] },
        },
      });
      const slot: RecordSlot = {
        facilityId, departmentId, attachmentId: attachment.id, attachmentStableKey: tag,
        catalogStableKey: tag, catalogVersion: 1, target: { kind: "DEPARTMENT", departmentId },
        operationalDateKey: "2026-12-26", scheduleKind: "FIXED_DAILY_WINDOW", cycleStableKey: null,
        windowStartLocal: "08:00", windowEndLocal: "10:00", requirementKey: "",
        recordId: null, recordStatus: "NEEDS_REVIEW", productState: "COMPLETED_WITH_EXCEPTION",
        needsSupervisorReview: true,
      };
      slot.requirementKey = buildLogRequirementKey(slot);
      const data = {
        facilityId, departmentId, logAttachmentId: attachment.id, attachmentStableKey: tag,
        catalogDefinitionId: catalog.id, templateStableKey: tag, templateVersion: 1, templateName: "Test check",
        purposeType: "LOG" as const, templateSnapshotJson: {}, scheduleKind: slot.scheduleKind,
        operationalDate, requirementKey: slot.requirementKey, logRequirementKey: slot.requirementKey,
        windowStartLocal: slot.windowStartLocal, windowEndLocal: slot.windowEndLocal,
        recordedAt, occurredAt: recordedAt, synchronizedAt: recordedAt, updatedAt: recordedAt,
        status: "NEEDS_REVIEW" as const, outOfStandard: true,
      };
      const first = await db.operationalEvidenceRecord.create({ data });
      slot.recordId = first.id;
      const later = { ...slot, windowStartLocal: "14:00", windowEndLocal: "16:00" };
      const laterKey = buildLogRequirementKey(later);
      await db.operationalEvidenceRecord.create({
        data: { ...data, requirementKey: laterKey, logRequirementKey: laterKey,
          windowStartLocal: later.windowStartLocal, windowEndLocal: later.windowEndLocal },
      });
      // Even a linked recheck carrying the original keys must not displace or duplicate it.
      await db.operationalEvidenceRecord.create({ data: { ...data, followsRecordId: first.id } });
      const readers: RecordReaders = {
        db, now: () => new Date("2026-12-26T20:00:00Z"),
        session: async () => ({
          scopeKind: "facility", authKind: "user", authMethod: "PASSWORD", facilityId,
          uid: "supervisor", role: "SUPERVISOR", name: "Test", email: "supervisor@example.test",
        }),
        activeDepartment: async () => departmentId,
        canonical: async () => true,
        access: async () => ({ departmentId, mode: "MANAGE", operatingModel: "FACILITY_OPERATED", operatorPeriodId: "self-operated" }),
        authority: async () => ({ canViewDepartment: true, canViewLogBook: true }),
        timeZone: async () => "America/New_York",
      };
      const target: FlagTarget = {
        facilityId, departmentId, recordId: first.id, operationalDateKey: slot.operationalDateKey,
        status: first.status, logAttachmentId: attachment.id, followsRecordId: null,
        revision: first.updatedAt.toISOString(),
      };
      const open = (current = target, revision = current.revision) =>
        readRecordFlag(current, revision, { ...readers, db });
      assert.deepEqual(await readRecordFlag(target, undefined, { ...readers, db }), {
        revision: target.revision, evidence: null,
      });
      assert.equal(await open({ ...target, followsRecordId: first.id }), null);
      assert.equal(await open({ ...target, status: "COMPLETED" }), null);
      assert.equal(await readRecordFlag(target, target.revision, {
        ...readers, db, access: async () => ({
          departmentId, mode: "MANAGE", operatingModel: "CONTRACTED", operatorPeriodId: "other",
        }),
      }), null);
      const fresh = await readRecordReviewEvidence(slot, readers);
      assert.equal(fresh.state, "verified");
      assert.equal(fresh.facts.needsSupervisorReview, true);
      assert.deepEqual((await open())?.evidence, fresh);
      assert.deepEqual(await readRecordReviewEvidence({ ...later, requirementKey: laterKey }, readers), { state: "denied" });
      assert.deepEqual(await readRecordReviewEvidence(slot, {
        ...readers, access: async () => ({ departmentId, mode: "MANAGE", operatingModel: "CONTRACTED", operatorPeriodId: "other" }),
      }), { state: "denied" });
      // Tomorrow's replacement closes the old segment through today.
      await db.logAttachment.update({
        where: { id: attachment.id }, data: { status: "INACTIVE", effectiveTo: operationalDate },
      });
      await db.logAttachment.create({
        data: {
          facilityId, departmentId, stableKey: tag + "-tomorrow", catalogDefinitionId: catalog.id,
          catalogStableKey: tag, catalogVersion: 1, effectiveFrom: new Date("2026-12-27T00:00:00Z"),
          targetKind: "DEPARTMENT", targetDepartmentId: departmentId, timingMode: "DAILY_WINDOWS",
          dailyWindows: { create: [{ label: "AM", startLocal: "08:00", endLocal: "09:30", displaySequence: 1 }] },
        },
      });
      assert.deepEqual((await open())?.evidence, fresh);
      const morning = { attachmentId: attachment.id, label: "AM" };
      await db.logAttachmentDailyWindow.updateMany({ where: morning, data: { endLocal: "09:30" } });
      assert.deepEqual((await open())?.evidence, { state: "partial" });
      await db.logAttachmentDailyWindow.updateMany({ where: morning, data: { endLocal: "10:00" } });
      await db.operationalEvidenceRecord.update({
        where: { id: first.id },
        data: { status: "COMPLETED_WITH_CORRECTIVE_ACTION", updatedAt: new Date("2026-12-26T15:00:00Z") },
      });
      assert.deepEqual(await readRecordReviewEvidence(slot, readers, fresh.source.revision), { state: "stale" });
      const corrected = await readRecordReviewEvidence({
        ...slot, recordStatus: "COMPLETED_WITH_CORRECTIVE_ACTION", needsSupervisorReview: false,
      }, readers);
      assert.equal(corrected.state, "verified");
      assert.equal(corrected.facts.needsSupervisorReview, false);
      assert.equal(corrected.source.recordedAt, fresh.source.recordedAt);
      assert.notEqual(corrected.source.revision, fresh.source.revision);
      const amended: FlagTarget = {
        ...target, status: "COMPLETED_WITH_CORRECTIVE_ACTION", revision: corrected.source.revision,
      };
      assert.deepEqual((await open(amended, target.revision))?.evidence, { state: "stale" });
      assert.deepEqual((await open(amended))?.evidence, corrected);
      const refresh = { ...slot, recordStatus: "COMPLETED_WITH_CORRECTIVE_ACTION" as const, needsSupervisorReview: false };
      await db.operationalEvidenceRecord.update({
        where: { id: first.id }, data: { windowEndLocal: "16:00", updatedAt: new Date("2026-12-26T16:00:00Z") },
      });
      assert.deepEqual(await readRecordReviewEvidence(refresh, readers), { state: "partial" });
      await db.operationalEvidenceRecord.update({
        where: { id: first.id }, data: { windowEndLocal: "10:00", updatedAt: new Date("2026-12-26T17:00:00Z") },
      });
      assert.equal((await readRecordReviewEvidence(refresh, readers)).state, "verified");
      await db.operationalEvidenceRecord.create({ data: { ...data, logRequirementKey: null } });
      assert.deepEqual(await readRecordReviewEvidence(refresh, readers), { state: "partial" });
      const latest = { ...amended, revision: "2026-12-26T17:00:00.000Z" };
      assert.deepEqual((await open(latest))?.evidence, { state: "partial" });
      throw rollback;
    }, { timeout: 20_000 }), (error: unknown) => error === rollback);
  } finally {
    await client.$disconnect();
  }
});
