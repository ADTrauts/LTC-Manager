import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { createLogAttachment, updateLogAttachment } from "@/lib/canonical-logs/attachment-service";
import { loadCalendarPreview } from "@/lib/calendar-preview/service";
import { buildLogRequirementKey } from "@/lib/logs-architecture/requirement-key";
import { publishCycle, scheduleDraftPublications } from "@/lib/operational-cycles/cycle-service";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import { activateRetail, retailProposal } from "../../../tests/fixtures/calendar-activation";
import {
  createCalendarPreviewFixture,
  calendarPreviewOperationalState,
} from "../../../tests/fixtures/calendar-preview";
import { assertCalendarObligationsSafe } from "./obligations";
import { decideCalendarChange } from "./service";

const url = process.env.VERIFY_DATABASE_URL;
if (url) {
  assertDisposableDatabaseUrl(url);
  // The tablet's session and Department readers use the application's client.
  if (process.env.DATABASE_URL !== url)
    throw new Error("Tablet checks require the same disposable database.");
}
const skip = !url;
type Fixture = Awaited<ReturnType<typeof createCalendarPreviewFixture>>;

async function run(fn: (db: PrismaClient, f: Fixture) => Promise<void>) {
  const db = new PrismaClient({ datasources: { db: { url } } });
  const wasEnabled = process.env.CANONICAL_LOGS_ENABLED;
  process.env.CANONICAL_LOGS_ENABLED = "true";
  try {
    await fn(db, await createCalendarPreviewFixture(db));
  } finally {
    if (wasEnabled === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
    else process.env.CANONICAL_LOGS_ENABLED = wasEnabled;
    await db.$disconnect();
  }
}

async function form(db: PrismaClient) {
  return db.catalogLogDefinition.create({
    data: {
      name: "Private cooler check",
      stableKey: randomUUID(),
      status: "PUBLISHED",
      purposeType: "INSPECTION",
      publishedAt: new Date(),
    },
  });
}

test(
  "A protected slot added after comparison blocks activation, including Unit-wide bindings with a Space exception",
  { skip },
  () =>
    run(async (db, f) => {
      const proposal = await retailProposal(f, db);
      const catalog = await form(db);
      const attachment = await createLogAttachment(db, {
        facilityId: f.facilityId,
        departmentId: f.departmentId,
        catalogDefinitionId: catalog.id,
        target: { kind: "UNIT", unitId: f.retail.unitId },
        timingMode: "OPERATIONAL_CYCLE",
        cycleStableKeys: [f.ordinary.stableKey],
        effectiveFromKey: f.dateKey,
      });
      const preview = await loadCalendarPreview(f.session, f.departmentId, proposal.query, db);
      assert.equal(preview.status, "ready");
      assert.ok(!preview.approval?.actions.includes("approve"));
      assert.ok(!JSON.stringify(preview.approval).includes(catalog.name));
      await assert.rejects(decideCalendarChange(f.session, proposal, db), /review/i);
      assert.equal(await db.departmentCalendarDecision.count({ where: { facilityId: f.facilityId } }), 0);
      assert.equal(await db.logAttachment.count({ where: { id: attachment.id } }), 1);
    }),
);

test("A Unit change checks a child room's obligation even if the approver cannot inspect it", { skip }, () =>
  run(async (db, f) => {
    const { query } = await retailProposal(f, db);
    const preview = await loadCalendarPreview(f.session, f.departmentId, query, db);
    assert.equal(preview.status, "ready");
    const row = preview.comparison.places.find((p) => p.place.id === f.retail.id)!;
    const catalog = await form(db);
    await createLogAttachment(db, {
      facilityId: f.facilityId,
      departmentId: f.departmentId,
      catalogDefinitionId: catalog.id,
      target: { kind: "SPACE", spaceId: f.retail.id },
      timingMode: "OPERATIONAL_CYCLE",
      cycleStableKeys: [f.alternate.stableKey],
      effectiveFromKey: f.dateKey,
    });
    const check = (id: string) =>
      assertCalendarObligationsSafe(db, {
        facilityId: f.facilityId,
        departmentId: f.departmentId,
        serviceDateKey: f.dateKey,
        timezone: "America/New_York",
        place: { kind: "UNIT", id, unitId: id, label: "Unit" },
        ordinary: row.ordinary,
        alternative: row.alternative!,
      });
    await assert.rejects(
      check(f.retail.unitId!),
      /^Error: A timing conflict requires review by the responsible owner\.$/,
    );
    await check(f.resident.id);
  }),
);

test("An ungrouped Department Key Point cannot lose its parent through Calendar", { skip }, () =>
  run(async (db, f) => {
    const proposal = await retailProposal(f, db);
    await db.departmentOperationalCycle.create({
      data: {
        facilityId: f.facilityId,
        departmentId: f.departmentId,
        stableKey: randomUUID(),
        label: "Protected opening checkpoint",
        nodeKind: "KEY_TIME",
        cycleType: "SERVICE",
        keyPointGrain: "DEPARTMENT",
        parentStableKey: f.ordinary.stableKey,
        applicableDaysOfWeek: [4],
        effectiveFrom: f.date,
        status: "PUBLISHED",
        publishedAt: f.now,
      },
    });
    await assert.rejects(decideCalendarChange(f.session, proposal, db), /review/i);
    assert.equal(await db.departmentCalendarDecision.count({ where: { facilityId: f.facilityId } }), 0);
  }),
);

test(
  "Rhythm cannot publish new dependencies on either approved root, but another place or later date is safe",
  { skip },
  () =>
    run(async (db, f) => {
      await activateRetail(f, db);
      const scope = { facilityId: f.facilityId, departmentId: f.departmentId };
      const session = { ...f.session, primaryDepartmentId: f.departmentId };
      const publish = { ...scope, actor: { userId: f.session.uid, label: "Manager" }, client: db };
      const draft = {
        ...scope,
        label: "Lunch setup",
        cycleType: "SERVICE" as const,
        mealType: "LUNCH" as const,
        parentStableKey: f.ordinary.stableKey,
        applicableDaysOfWeek: [4],
        effectiveFrom: f.date,
        status: "DRAFT" as const,
      };
      const phase = await db.departmentOperationalCycle.create({
        data: {
          ...draft,
          stableKey: randomUUID(),
          locationInheritFromParent: true,
          startLocal: "10:00",
          endLocal: "10:30",
        },
      });
      const point = await db.departmentOperationalCycle.create({
        data: {
          ...draft,
          stableKey: randomUUID(),
          parentStableKey: f.alternate.stableKey,
          nodeKind: "KEY_TIME",
          keyPointGrain: "DEPARTMENT",
          applicableDaysOfWeek: [6],
          keyTimeGroups: { create: { dueLocal: "12:00" } },
        },
      });
      for (const cycleId of [phase.id, point.id]) {
        await assert.rejects(publishCycle(session, { ...publish, cycleId }), /timing conflict/);
      }
      await assert.rejects(
        scheduleDraftPublications(session, { ...publish, effectiveFrom: f.dateKey }),
        /timing conflict/,
      );
      assert.equal(await db.departmentOperationalCycle.count({ where: { ...scope, status: "DRAFT" } }), 2);
      assert.equal(await db.departmentOperationalCycleEvent.count({ where: scope }), 0);
      const elsewhere = await db.departmentOperationalCycle.create({
        data: {
          ...draft,
          stableKey: randomUUID(),
          startLocal: "10:00",
          endLocal: "10:30",
          locationMode: "EXPLICIT_UNITS",
          locations: { create: { unitId: f.resident.id } },
        },
      });
      assert.equal((await publishCycle(session, { ...publish, cycleId: elsewhere.id })).status, "PUBLISHED");
      const later = new Date(f.date.getTime() + 86_400_000);
      const result = await scheduleDraftPublications(session, {
        ...publish,
        effectiveFrom: later.toISOString().slice(0, 10),
      });
      assert.deepEqual(result.publishedIds.sort(), [phase.id, point.id].sort());
    }),
);

test(
  "An approval preserves submitted and waived fixed inspections and Plant PM, and blocks later rebinding in both directions",
  { skip },
  () =>
    run(async (db, f) => {
      const department = { facilityId: f.facilityId, departmentId: f.departmentId };
      const catalog = await form(db);
      const target = { kind: "SPACE" as const, spaceId: f.retail.id };
      const fixed = await createLogAttachment(db, {
        ...department,
        catalogDefinitionId: catalog.id,
        target,
        timingMode: "DAILY_WINDOWS",
        effectiveFromKey: f.dateKey,
        dailyWindows: [
          { label: "Before service", startLocal: "09:00", endLocal: "09:30" },
          { label: "After service", startLocal: "15:00", endLocal: "15:30" },
        ],
      });
      const keys = fixed.dailyWindows.map((w) =>
        buildLogRequirementKey({
          attachmentStableKey: fixed.stableKey,
          catalogStableKey: catalog.stableKey,
          scheduleKind: "FIXED_DAILY_WINDOW",
          cycleStableKey: null,
          target,
          operationalDateKey: f.dateKey,
          windowStartLocal: w.startLocal,
          windowEndLocal: w.endLocal,
        }),
      );
      await db.operationalEvidenceRecord.create({
        data: {
          ...department,
          logAttachmentId: fixed.id,
          catalogDefinitionId: catalog.id,
          templateStableKey: catalog.stableKey,
          templateVersion: 1,
          templateName: catalog.name,
          purposeType: "INSPECTION",
          requirementKey: keys[0],
          logRequirementKey: keys[0],
          operationalDate: f.date,
          scheduleKind: "FIXED_DAILY_WINDOW",
          spaceId: f.retail.id,
          occurredAt: f.now,
          templateSnapshotJson: { name: catalog.name },
        },
      });
      await db.operationalRecordWaiver.create({
        data: {
          ...department,
          operationalDate: f.date,
          logAttachmentId: fixed.id,
          requirementKey: keys[1],
          reason: "Reviewed by Records",
        },
      });
      const plant = await db.department.create({
        data: { facilityId: f.facilityId, key: "PLANT", name: "Plant" },
      });
      const asset = await db.asset.create({
        data: {
          assetCode: randomUUID(),
          name: "Retail cooler",
          equipmentType: "Cooler",
          unitId: f.retail.unitId!,
          spaceId: f.retail.id,
        },
      });
      const plan = await db.preventiveMaintenancePlan.create({
        data: {
          facilityId: f.facilityId,
          departmentId: plant.id,
          assetId: asset.id,
          status: "PUBLISHED",
          versions: {
            create: {
              version: 1,
              status: "PUBLISHED",
              name: "Cooler service",
              anchorDate: f.date,
              effectiveDate: f.date,
              publishedAt: f.now,
            },
          },
        },
        include: { versions: true },
      });
      await db.preventiveMaintenanceOccurrence.create({
        data: { planId: plan.id, planVersionId: plan.versions[0].id, scheduledDate: f.date },
      });
      const before = await calendarPreviewOperationalState(db, f);
      await activateRetail(f, db);
      assert.deepEqual(await calendarPreviewOperationalState(db, f), before);

      await assert.rejects(
        updateLogAttachment(db, {
          facilityId: f.facilityId,
          attachmentId: fixed.id,
          timingMode: "OPERATIONAL_CYCLE",
          cycleStableKeys: [f.ordinary.stableKey],
        }),
        /timing conflict/,
      );
      const after = await form(db);
      const binding = {
        ...department,
        catalogDefinitionId: after.id,
        timingMode: "OPERATIONAL_CYCLE" as const,
        target,
        cycleStableKeys: [f.alternate.stableKey],
        effectiveFromKey: f.dateKey,
      };
      await assert.rejects(createLogAttachment(db, binding), /timing conflict/);
      assert.deepEqual(await calendarPreviewOperationalState(db, f), before);
      const next = new Date(f.date);
      next.setUTCDate(next.getUTCDate() + 1);
      await createLogAttachment(db, { ...binding, effectiveFromKey: next.toISOString().slice(0, 10) });
    }),
);

test(
  "A Unit tablet shows the approved hours, rejects the superseded issuance and keeps the independent checkpoint",
  { skip },
  () =>
    run(async (db, f) => {
      const { buildRuntimeBundle } = await import("@/lib/offline/build-runtime-bundle");
      const { processSyncCommand } = await import("@/lib/offline/process-sync-command");
      const unit = await db.unit.create({
        data: {
          facilityId: f.facilityId,
          name: "Retail servery",
          unitType: "SERVERY",
          hierarchyRole: "NEIGHBORHOOD",
          parentUnitId: f.retail.unitId,
          departmentResponsibilities: { create: { departmentId: f.departmentId } },
        },
      });
      await db.unitSpace.update({ where: { id: f.retail.id }, data: { unitId: unit.id } });
      await db.departmentOperationalCycle.create({
        data: {
          facilityId: f.facilityId,
          departmentId: f.departmentId,
          label: "Ready",
          mealType: "LUNCH",
          stableKey: "lunch_ready",
          nodeKind: "KEY_TIME",
          cycleType: "SERVICE",
          keyPointGrain: "DEPARTMENT",
          applicableDaysOfWeek: [4],
          effectiveFrom: f.date,
          status: "PUBLISHED",
          publishedAt: f.now,
        },
      });
      const now = new Date(f.dateKey + "T16:30:00Z");
      const session = { ...f.session, primaryDepartmentId: f.departmentId };
      const request = {
        session,
        unitId: unit.id,
        now,
        deviceFacilityId: f.facilityId,
        deviceBoundUnitId: unit.id,
      };
      const before = await buildRuntimeBundle(request, db);
      assert.ok(before.ok, JSON.stringify(before.ok ? null : before));
      assert.equal(before.bundle.cycleContext?.cycleId, f.ordinary.id);
      await activateRetail(f, db);
      const approved = await buildRuntimeBundle(request, db);
      assert.ok(approved.ok);
      assert.equal(approved.bundle.cycleContext?.cycleId, f.alternate.id);
      assert.equal(approved.bundle.cycleContext?.startLocal, "11:00");
      assert.equal(approved.bundle.cycleContext?.endLocal, "13:00");
      assert.notEqual(approved.bundle.serverRevision, before.bundle.serverRevision);
      assert.ok(!JSON.stringify(approved.bundle).includes("Short retail service for the observance"));
      const submit = (bundle: typeof before.bundle, id: string) =>
        processSyncCommand(
          {
            ...request,
            command: {
              clientCommandId: id,
              commandType: "RECORD_SERVERY_READY",
              mealType: "LUNCH",
              facilityId: f.facilityId,
              departmentId: f.departmentId,
              operationalDate: f.dateKey,
              unitId: unit.id,
              occurredAt: now.toISOString(),
              locallyRecordedAt: now.toISOString(),
              deviceBoundUnitId: unit.id,
              deviceTimezoneOffsetMinutes: 0,
              actorRef: bundle.actor.actorRef,
              authMethod: bundle.actor.authMethod,
              role: bundle.actor.role,
              bundleVersion: bundle.bundleVersion,
              expectedServerRevision: bundle.serverRevision,
            },
          },
          db,
        );
      assert.equal((await submit(before.bundle, randomUUID())).reasonCode, "CALENDAR_DECISION_CHANGED");
      assert.equal(await db.operationalCycleKeyPointActual.count({ where: { facilityId: f.facilityId } }), 0);
      const id = randomUUID();
      const outcome = await submit(approved.bundle, id);
      assert.equal(outcome.category, "ACCEPTED", JSON.stringify(outcome));
      assert.equal((await submit(approved.bundle, id)).category, "ALREADY_ACCEPTED");
      assert.equal(await db.operationalCycleKeyPointActual.count({ where: { facilityId: f.facilityId } }), 1);
    }),
);
