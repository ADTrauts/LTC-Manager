import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";

import { buildLogRequirementKey } from "@/lib/logs-architecture/requirement-key";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import { createCalendarPreviewFixture } from "../../../tests/fixtures/calendar-preview";
import { loadCalendarPreview } from "./service";

const url = process.env.VERIFY_DATABASE_URL;
if (url) assertDisposableDatabaseUrl(url);

test(
  "former operator's local inspection settings, submitted evidence, waiver and board leave the current comparison identical",
  {
    skip: url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.",
  },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    const oldFlag = process.env.CANONICAL_LOGS_ENABLED;
    process.env.CANONICAL_LOGS_ENABLED = "true";
    try {
      const f = await createCalendarPreviewFixture(db);
      const { facilityId, departmentId } = f;
      const where = { facilityId, departmentId };
      const facility = await db.facility.findUniqueOrThrow({
        where: { id: facilityId },
        select: { organizationId: true },
      });
      const vendor = await db.organization.create({ data: { name: "Former operator" } });
      const oldInstant = new Date("2022-03-20T12:00:00Z");
      const previous = await db.departmentOperatorRelationship.create({
        data: {
          departmentId,
          organizationId: vendor.id,
          effectiveFrom: new Date("2020-01-01"),
          effectiveTo: new Date("2023-12-31"),
        },
      });
      await db.departmentOperatorRelationship.create({
        data: {
          departmentId,
          organizationId: facility.organizationId,
          effectiveFrom: new Date("2024-01-01"),
        },
      });
      const form = await db.catalogLogDefinition.create({
        data: {
          stableKey: randomUUID(),
          name: "Facility safety check",
          purposeType: "INSPECTION",
          status: "PUBLISHED",
          publishedAt: f.now,
        },
      });
      const attachmentData = {
        ...where,
        catalogDefinitionId: form.id,
        catalogStableKey: form.stableKey,
        catalogVersion: form.version,
        effectiveFrom: f.date,
        targetKind: "SPACE" as const,
        spaceId: f.retail.id,
        timingMode: "DAILY_WINDOWS" as const,
        dailyWindows: {
          create: { label: "Morning check", startLocal: "08:00", endLocal: "08:30", displaySequence: 1 },
        },
      };
      const current = await db.logAttachment.create({ data: { ...attachmentData, stableKey: randomUUID() } });
      const key = buildLogRequirementKey({
        attachmentStableKey: current.stableKey,
        catalogStableKey: form.stableKey,
        scheduleKind: "FIXED_DAILY_WINDOW",
        target: { kind: "SPACE", spaceId: f.retail.id },
        operationalDateKey: f.dateKey,
        windowStartLocal: "08:00",
        windowEndLocal: "08:30",
      });
      const read = () => loadCalendarPreview(f.session, departmentId, { date: f.dateKey }, db);
      const before = await read();
      assert.equal(before.status, "ready");
      assert.equal(before.continuity.items.find((row) => row.label === form.name)?.state, "continues");
      await db.logAttachment.create({
        data: {
          ...attachmentData,
          stableKey: randomUUID(),
          createdAt: oldInstant,
          localDisplayLabel: "Private handover label",
        },
      });
      await db.operationalEvidenceRecord.create({
        data: {
          ...where,
          operatorPeriodId: previous.id,
          logAttachmentId: current.id,
          catalogDefinitionId: form.id,
          templateStableKey: form.stableKey,
          templateVersion: form.version,
          templateName: form.name,
          purposeType: "INSPECTION",
          requirementKey: key,
          logRequirementKey: key,
          operationalDate: f.date,
          scheduleKind: "FIXED_DAILY_WINDOW",
          occurredAt: oldInstant,
          recordedAt: oldInstant,
          templateSnapshotJson: {},
        },
      });
      await db.operationalRecordWaiver.create({
        data: {
          ...where,
          operationalDate: f.date,
          requirementKey: key,
          logAttachmentId: current.id,
          recordedAt: oldInstant,
          reason: "Private waiver",
        },
      });
      await db.operationalAssignmentPlan.create({
        data: {
          ...where,
          serviceDate: f.date,
          createdAt: oldInstant,
          status: "CONFIRMED",
          confirmedAt: f.now,
        },
      });
      assert.deepEqual(await read(), before);
      const draft = await db.catalogLogDefinition.create({
        data: {
          stableKey: randomUUID(),
          name: "Private draft form",
          purposeType: "INSPECTION",
          status: "DRAFT",
        },
      });
      await db.logAttachment.create({
        data: {
          ...attachmentData,
          stableKey: randomUUID(),
          catalogStableKey: draft.stableKey,
          catalogDefinitionId: draft.id,
        },
      });
      const unverified = await read();
      assert.equal(unverified.status, "ready");
      assert.ok(unverified.continuity.issues.some((issue) => issue.includes("verified published form")));
      assert.ok(!JSON.stringify(unverified).includes(draft.name));
    } finally {
      if (oldFlag === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
      else process.env.CANONICAL_LOGS_ENABLED = oldFlag;
      await db.$disconnect();
    }
  },
);

test(
  "a Department-wide Record retains its broader slot and flags the place whose bound Cycle changes",
  {
    skip: url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.",
  },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    const oldFlag = process.env.CANONICAL_LOGS_ENABLED;
    process.env.CANONICAL_LOGS_ENABLED = "true";
    try {
      const f = await createCalendarPreviewFixture(db);
      await db.departmentOperationalCycleLocation.create({
        data: { cycleId: f.ordinary.id, unitId: f.resident.id },
      });
      const form = await db.catalogLogDefinition.create({
        data: {
          stableKey: randomUUID(),
          name: "Shared inspection",
          purposeType: "INSPECTION",
          status: "PUBLISHED",
          publishedAt: f.now,
        },
      });
      await db.logAttachment.create({
        data: {
          facilityId: f.facilityId,
          departmentId: f.departmentId,
          stableKey: randomUUID(),
          catalogDefinitionId: form.id,
          catalogStableKey: form.stableKey,
          catalogVersion: form.version,
          effectiveFrom: f.date,
          targetKind: "DEPARTMENT",
          targetDepartmentId: f.departmentId,
          timingMode: "OPERATIONAL_CYCLE",
          cycleSelections: { create: { cycleStableKey: f.ordinary.stableKey } },
        },
      });
      const baseline = await loadCalendarPreview(f.session, f.departmentId, { date: f.dateKey }, db);
      assert.equal(baseline.status, "ready");
      const retail = baseline.comparison.places.find((row) => row.place.id === f.retail.id)!;
      const result = await loadCalendarPreview(
        f.session,
        f.departmentId,
        {
          date: f.dateKey,
          occurrenceId: f.occurrenceId,
          revision: "1",
          placeKey: retail.key,
          basis: retail.basis,
          ordinaryPeriodId: f.ordinary.id,
          alternativePeriodId: f.alternate.id,
        },
        db,
      );
      assert.equal(result.status, "ready");
      const rows = result.continuity.items.filter((row) => row.label === form.name);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].state, "review");
      assert.ok(rows[0].detail.includes("continues at its broader target"));
      assert.ok(rows[0].detail.includes(f.retail.name));
      assert.equal(result.comparison.status, "conflict");
    } finally {
      if (oldFlag === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
      else process.env.CANONICAL_LOGS_ENABLED = oldFlag;
      await db.$disconnect();
    }
  },
);

test(
  "a Department's cooler inspection survives a missing asset owner and routes a transferred asset for private review",
  {
    skip: url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.",
  },
  async () => {
    const oldFlag = process.env.CANONICAL_LOGS_ENABLED;
    process.env.CANONICAL_LOGS_ENABLED = "true";
    const db = new PrismaClient({ datasourceUrl: url });
    try {
      const f = await createCalendarPreviewFixture(db);
      const asset = await db.asset.create({
        data: {
          unitId: f.retail.unitId!,
          spaceId: f.retail.id,
          assetCode: randomUUID(),
          equipmentType: "Cooler",
          name: "Asset details outside the preview",
        },
      });
      const form = await db.catalogLogDefinition.create({
        data: {
          stableKey: randomUUID(),
          name: "Counter cooler inspection",
          purposeType: "INSPECTION",
          status: "PUBLISHED",
          publishedAt: f.now,
        },
      });
      await db.logAttachment.create({
        data: {
          facilityId: f.facilityId,
          departmentId: f.departmentId,
          assetId: asset.id,
          targetKind: "ASSET",
          catalogDefinitionId: form.id,
          catalogStableKey: form.stableKey,
          catalogVersion: form.version,
          stableKey: randomUUID(),
          effectiveFrom: f.date,
          timingMode: "OPERATIONAL_CYCLE",
          cycleSelections: { create: { cycleStableKey: f.ordinary.stableKey } },
        },
      });
      const baseline = await loadCalendarPreview(f.session, f.departmentId, { date: f.dateKey }, db);
      assert.equal(baseline.status, "ready");
      const retail = baseline.comparison.places.find((row) => row.place.id === f.retail.id)!;
      const read = () =>
        loadCalendarPreview(
          f.session,
          f.departmentId,
          {
            date: f.dateKey,
            occurrenceId: f.occurrenceId,
            revision: "1",
            placeKey: retail.key,
            basis: retail.basis,
            ordinaryPeriodId: f.ordinary.id,
            alternativePeriodId: f.alternate.id,
          },
          db,
        );
      const unassigned = await read();
      assert.equal(unassigned.status, "ready");
      assert.equal(unassigned.comparison.status, "conflict");
      assert.ok(
        unassigned.continuity.items.some((item) => item.label === form.name && item.state === "review"),
      );
      assert.ok(!JSON.stringify(unassigned).includes(asset.name));
      const other = await db.department.create({
        data: { facilityId: f.facilityId, key: "PLANT", name: "Plant" },
      });
      await db.asset.update({ where: { id: asset.id }, data: { departmentId: other.id } });
      const transferred = await read();
      assert.equal(transferred.status, "ready");
      assert.equal(transferred.comparison.status, "conflict");
      assert.ok(transferred.continuity.issues.some((issue) => issue.includes("responsible Department")));
      assert.ok(!JSON.stringify(transferred).includes(form.name));
      assert.ok(!JSON.stringify(transferred).includes(asset.name));
    } finally {
      if (oldFlag === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
      else process.env.CANONICAL_LOGS_ENABLED = oldFlag;
      await db.$disconnect();
    }
  },
);
