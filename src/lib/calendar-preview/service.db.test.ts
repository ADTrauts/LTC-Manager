import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";

import { buildLogRequirementKey } from "@/lib/logs-architecture/requirement-key";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import {
  calendarPreviewOperationalState,
  createCalendarPreviewFixture,
} from "../../../tests/fixtures/calendar-preview";
import { loadCalendarPreview, type CalendarPreviewQuery } from "./service";

const url = process.env.VERIFY_DATABASE_URL;
if (url) assertDisposableDatabaseUrl(url);
const skip = url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.";
type Fixture = Awaited<ReturnType<typeof createCalendarPreviewFixture>>;

async function scenario(db: PrismaClient, fixture: Fixture) {
  const read = (query: CalendarPreviewQuery) =>
    loadCalendarPreview(fixture.session, fixture.departmentId, { date: fixture.dateKey, ...query }, db);
  const baseline = await read({});
  assert.equal(baseline.status, "ready");
  assert.equal(baseline.comparison.status, "ordinary");
  const retail = baseline.comparison.places.find((row) => row.place.id === fixture.retail.id);
  assert.ok(retail);
  return {
    read,
    baseline,
    proposed: {
      occurrenceId: fixture.occurrenceId,
      revision: "1",
      placeKey: retail.key,
      basis: retail.basis,
      ordinaryPeriodId: fixture.ordinary.id,
      alternativePeriodId: fixture.alternate.id,
    },
  };
}

test(
  "an observance alone keeps ordinary operations; only a pinned, scoped proposal changes the forecast",
  { skip },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    const previous = process.env.CANONICAL_LOGS_ENABLED;
    process.env.CANONICAL_LOGS_ENABLED = "true";
    try {
      const f = await createCalendarPreviewFixture(db);
      const before = await calendarPreviewOperationalState(db, f);
      const { baseline, read, proposed } = await scenario(db, f);
      const observanceOnly = await read({ occurrenceId: f.occurrenceId, revision: "1" });
      assert.deepEqual(observanceOnly, baseline);
      const result = await read(proposed);
      assert.equal(result.status, "ready");
      assert.equal(result.comparison.status, "alternative");
      assert.equal(result.comparison.reason, "Facility observance");
      // A bookmark from an older client, or an untrusted extra query field, cannot
      // become part of the service result. Only the authorized published label is used.
      const legacyQuery = { ...proposed, reason: "Private manager explanation" };
      assert.deepEqual(await read(legacyQuery), result);
      const retail = result.comparison.places.find((row) => row.place.id === f.retail.id)!;
      assert.equal(retail.ordinary.periods[0].startLocal, "10:00");
      assert.equal(retail.alternative?.periods[0].endLocal, "13:00");
      assert.deepEqual(
        retail.staffingChanges.map((row) => [row.ordinaryCount, row.alternativeCount]),
        [[2, 1]],
      );
      const resident = result.comparison.places.find((row) => row.place.id === f.resident.id)!;
      assert.equal(resident.alternative, null);
      assert.deepEqual(
        resident.ordinary,
        baseline.comparison.places.find((row) => row.place.id === f.resident.id)?.ordinary,
      );
      assert.deepEqual(await read(proposed), result);
      for (const changes of [
        { occurrenceId: "foreign-occurrence" },
        { revision: "2" },
        { basis: "old" },
        { alternativePeriodId: "unavailable" },
        { placeKey: "SPACE:foreign" },
      ]) {
        const invalid = await read({ ...proposed, ...changes });
        assert.equal(invalid.status, "ready");
        assert.equal(invalid.comparison.status, "conflict");
        assert.ok(invalid.comparison.places.every((row) => row.alternative === null));
      }
      assert.deepEqual(await calendarPreviewOperationalState(db, f), before);
    } finally {
      if (previous === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
      else process.env.CANONICAL_LOGS_ENABLED = previous;
      await db.$disconnect();
    }
  },
);

test(
  "shorter service flags the lost cooler slot and preserves the waiver, submitted checklist, and confirmed board",
  { skip },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    const previous = process.env.CANONICAL_LOGS_ENABLED;
    process.env.CANONICAL_LOGS_ENABLED = "true";
    try {
      const f = await createCalendarPreviewFixture(db);
      const where = { facilityId: f.facilityId, departmentId: f.departmentId };
      const target = { kind: "SPACE" as const, spaceId: f.retail.id };
      for (const [name, isCycleBound] of [
        ["Cooler inspection", true],
        ["Fixed safety check", false],
      ] as const) {
        const form = await db.catalogLogDefinition.create({
          data: {
            stableKey: randomUUID(),
            name,
            purposeType: "INSPECTION",
            status: "PUBLISHED",
            publishedAt: f.now,
          },
        });
        const attachment = await db.logAttachment.create({
          data: {
            ...where,
            stableKey: randomUUID(),
            catalogDefinitionId: form.id,
            catalogStableKey: form.stableKey,
            catalogVersion: 1,
            effectiveFrom: f.date,
            targetKind: target.kind,
            spaceId: target.spaceId,
            ...(isCycleBound
              ? {
                  timingMode: "OPERATIONAL_CYCLE",
                  cycleSelections: { create: { cycleStableKey: f.ordinary.stableKey } },
                }
              : {
                  timingMode: "DAILY_WINDOWS",
                  dailyWindows: {
                    create: {
                      label: "Daily check",
                      startLocal: "09:00",
                      endLocal: "09:30",
                      displaySequence: 1,
                    },
                  },
                }),
          },
        });
        const scheduleKind = isCycleBound ? "OPERATIONAL_CYCLE" : "FIXED_DAILY_WINDOW";
        const requirementKey = buildLogRequirementKey({
          attachmentStableKey: attachment.stableKey,
          catalogStableKey: form.stableKey,
          scheduleKind,
          cycleStableKey: isCycleBound ? f.ordinary.stableKey : null,
          target,
          operationalDateKey: f.dateKey,
          windowStartLocal: isCycleBound ? "10:00" : "09:00",
          windowEndLocal: isCycleBound ? "14:00" : "09:30",
        });
        if (isCycleBound) {
          await db.operationalRecordWaiver.create({
            data: {
              ...where,
              operationalDate: f.date,
              requirementKey,
              logAttachmentId: attachment.id,
              reason: "Documented exception",
            },
          });
        } else {
          await db.operationalEvidenceRecord.create({
            data: {
              ...where,
              logAttachmentId: attachment.id,
              catalogDefinitionId: form.id,
              templateStableKey: form.stableKey,
              templateVersion: 1,
              templateName: name,
              purposeType: "INSPECTION",
              requirementKey,
              logRequirementKey: requirementKey,
              operationalDate: f.date,
              scheduleKind,
              spaceId: f.retail.id,
              occurredAt: f.now,
              templateSnapshotJson: { name },
            },
          });
        }
      }
      await db.operationalAssignmentPlan.create({
        data: { ...where, serviceDate: f.date, status: "CONFIRMED", confirmedAt: f.now },
      });
      const before = await calendarPreviewOperationalState(db, f);
      const { read, proposed } = await scenario(db, f);
      const result = await read(proposed);
      assert.equal(result.status, "ready");
      assert.equal(result.comparison.status, "conflict");
      assert.ok(result.continuity.issues.some((issue) => issue.includes("Cooler inspection")));
      const cooler = result.continuity.items.find((item) => item.label === "Cooler inspection");
      assert.match(cooler?.detail ?? "", /waiver/i);
      const safetyCheck = result.continuity.items.find((item) => item.label === "Fixed safety check");
      assert.equal(safetyCheck?.state, "established");
      assert.match(safetyCheck.detail, /submitted evidence/i);
      assert.ok(
        result.continuity.items.some(
          (item) => item.label === "Staffing board" && item.state === "established",
        ),
      );
      assert.ok(result.continuity.items.some((item) => item.label === "Preventive maintenance"));
      assert.deepEqual(await read(proposed), result);
      assert.deepEqual(await calendarPreviewOperationalState(db, f), before);
    } finally {
      if (previous === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
      else process.env.CANONICAL_LOGS_ENABLED = previous;
      await db.$disconnect();
    }
  },
);
