import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";

import { setLogAttachmentStatus, updateLogAttachment } from "./attachment-service";

test("placement date edits preserve history and reject overlap with a closed segment before writing", async (t) => {
  const priorFlag = process.env.CANONICAL_LOGS_ENABLED;
  process.env.CANONICAL_LOGS_ENABLED = "true";
  t.after(() => {
    if (priorFlag === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
    else process.env.CANONICAL_LOGS_ENABLED = priorFlag;
  });
  const existing = {
    id: "replacement", facilityId: "facility", departmentId: "dietary",
    catalogDefinitionId: "checklist-v2", catalogStableKey: "checklist", catalogVersion: 2,
    status: "ACTIVE", effectiveFrom: new Date("2026-10-16"), effectiveTo: null,
    retiredAt: null, targetKind: "SPACE", spaceId: "kitchen", assetId: null,
    unitId: null, targetDepartmentId: null,
    timingMode: "DAILY_WINDOWS", dailyWindows: [{ label: "Morning", startLocal: "05:00", endLocal: "11:00" }],
    cycleSelections: [], calendarCadence: null, calendarDaysOfWeek: [],
    calendarDayOfMonth: null, calendarDueTimeLocal: null, allowAdHoc: false,
    waiverAllowed: false, localDisplayLabel: null, localInstructions: null,
  };
  let writes = 0;
  let locked = false;
  const client = {
    $queryRaw: async (sql: TemplateStringsArray, key: string) => {
      assert.match(sql.join("?"), /pg_advisory_xact_lock/);
      assert.deepEqual(JSON.parse(key), ["canonical-log", "assignment", "facility", "checklist"]);
      locked = true;
      return [{ locked: 1 }];
    },
    logAttachment: {
      findFirst: async () => existing,
      findMany: async (query: { where: { id: { not: string } } }) => {
        assert.ok(locked);
        assert.equal(query.where.id.not, existing.id);
        return [
          { effectiveFrom: new Date("2026-10-15"), effectiveTo: new Date("2026-10-15") },
          { effectiveFrom: new Date("2026-10-20"), effectiveTo: new Date("2026-10-19") },
        ];
      },
      update: async () => { writes++; return existing; },
    },
  } as unknown as PrismaClient;
  const input = { facilityId: "facility", attachmentId: "replacement", todayKey: "2026-10-15" };
  await assert.rejects(updateLogAttachment(client, { ...input, effectiveFromKey: "2026-10-15" }), /already covers/);
  assert.equal(writes, 0);
  await updateLogAttachment(client, { ...input, effectiveFromKey: "2026-10-17" });
  assert.equal(writes, 1);
  existing.effectiveFrom = new Date("2026-10-15");
  await assert.rejects(updateLogAttachment(client, { ...input, effectiveFromKey: "2026-10-17" }), /start date cannot be changed/);
  assert.equal(writes, 1);
});

test("closing a planned interval preserves schedule history and checks the observed revision", async (t) => {
  const flag = process.env.CANONICAL_LOGS_ENABLED;
  process.env.CANONICAL_LOGS_ENABLED = "true";
  t.after(() => {
    if (flag == null) delete process.env.CANONICAL_LOGS_ENABLED;
    else process.env.CANONICAL_LOGS_ENABLED = flag;
  });
  const original = {
    id: "a", facilityId: "f", departmentId: "d", status: "ACTIVE", catalogStableKey: "checklist",
    effectiveFrom: new Date("2026-12-01"), effectiveTo: new Date("2027-01-12"),
    updatedAt: new Date("2026-12-01T15:00Z"), retiredAt: null, timingMode: "AD_HOC",
    allowAdHoc: true, calendarDaysOfWeek: [], dailyWindows: [], cycleSelections: [],
    localDisplayLabel: null, localInstructions: null,
  };
  let writes = 0;
  let locked = false;
  const client = {
    $queryRaw: async (sql: TemplateStringsArray, key: string) => {
      assert.match(sql.join("?"), /pg_advisory_xact_lock/);
      assert.deepEqual(JSON.parse(key), ["canonical-log", "assignment", "f", "checklist"]);
      locked = true;
      return [{ locked: 1 }];
    },
    logAttachment: {
      findFirst: async () => original,
      update: async ({ where, data }: { where: Partial<typeof original>; data: Partial<typeof original> }) => {
        assert.ok(locked);
        assert.equal(where.status, "ACTIVE");
        assert.deepEqual(where.effectiveTo, original.effectiveTo);
        assert.deepEqual(where.updatedAt, original.updatedAt);
        assert.deepEqual(data.updatedAt, original.updatedAt);
        assert.deepEqual(data.effectiveTo, new Date("2026-12-30"));
        writes++;
        return { ...original, ...data };
      },
    },
  } as unknown as PrismaClient;
  const input = { facilityId: "f", attachmentId: "a", status: "INACTIVE" as const, todayKey: "2026-12-30" };
  await assert.rejects(setLogAttachmentStatus(client, { ...input, expectedDay: "2026-12-29" }), /changed/);
  await assert.rejects(setLogAttachmentStatus(client, { ...input, expectedStatus: "RETIRED" }), /changed/);
  assert.equal(writes, 0);
  await setLogAttachmentStatus(client, input);
  assert.equal(writes, 1);
});
