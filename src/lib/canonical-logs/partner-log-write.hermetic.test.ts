import { formAnswersToValues } from "@/lib/canonical-logs/evidence-rules";
import { presentSavedRecordFields } from "@/lib/canonical-logs/load-run-log-record";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import type { FacilitySession } from "@/lib/auth";
import {
  correctPartnerCanonicalLog,
  submitPartnerCanonicalLog,
} from "@/lib/canonical-logs/partner-log-write";
import { loadPartnerRunLogRecord } from "@/lib/canonical-logs/partner-log-read";
import { performCanonicalLogSubmission, submitCanonicalLogSubmission } from "@/lib/canonical-logs/submit-canonical-log";
import { correctEvidenceRecord } from "@/lib/operational-evidence/correct-evidence";
import type { PartnerOperationalContext } from "@/lib/partner-operational-context";

process.env.CANONICAL_LOGS_ENABLED = "true";

function context(overrides: Partial<PartnerOperationalContext> = {}): PartnerOperationalContext {
  return {
    accessKind: "partner",
    userId: "jane",
    facilityId: "terrace",
    partnerOrganizationId: "metz",
    facilityPartnerOrganizationId: "metz-terrace",
    assignedRole: "PARTNER_OPERATOR",
    facilityRoleCeiling: "PARTNER_MANAGER",
    effectiveRole: "PARTNER_OPERATOR",
    allowedDepartmentIds: ["food"],
    activeDepartmentId: "food",
    ...overrides,
  };
}

function attachment(input: { id: string; facilityId: string; departmentId: string }) {
  return {
    ...input,
    stableKey: input.id,
    catalogDefinitionId: "cat",
    effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
    effectiveTo: null,
    status: "ACTIVE",
    localDisplayLabel: "Cooler log",
    localInstructions: null,
    timingMode: "DAILY_WINDOWS",
    targetKind: "FACILITY",
    assetId: null,
    spaceId: null,
    unitId: null,
    targetDepartmentId: null,
    operationalTypeKey: null,
    allowAdHoc: false,
    calendarCadence: null,
    calendarDaysOfWeek: [],
    calendarDayOfMonth: null,
    calendarDueTimeLocal: null,
    dailyWindows: [],
    cycleSelections: [],
    catalogDefinition: {
      id: "cat",
      stableKey: "cooler",
      version: 1,
      name: "Cooler log",
      description: null,
      instructions: null,
      purposeType: "TEMPERATURE",
      category: "SAFETY",
      recommendedCadence: null,
      status: "PUBLISHED",
      fields: [],
    },
  };
}

const attachments = [
  attachment({ id: "cooler", facilityId: "terrace", departmentId: "food" }),
  attachment({ id: "cleaning", facilityId: "terrace", departmentId: "evs" }),
  attachment({ id: "hp", facilityId: "highpointe", departmentId: "food" }),
];

function matchesAttachment(row: { id: string; facilityId: string; departmentId: string }, where: Record<string, unknown>) {
  if (where.id !== row.id) return false;
  if (where.facilityId !== row.facilityId) return false;
  if (typeof where.departmentId === "string" && where.departmentId !== row.departmentId) return false;
  return true;
}

function world() {
  const created: Array<Record<string, unknown>> = [];
  const corrections: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const evidence = [
    {
      id: "food-rec",
      facilityId: "terrace",
      departmentId: "food",
      status: "COMPLETED",
      correctiveActionText: null,
      outOfStandard: false,
      templateName: "Cooler log",
      templateVersion: 1,
      occurredAt: new Date("2026-10-08T15:00:00.000Z"),
      recordedAt: new Date("2026-10-08T15:00:00.000Z"),
      recordedByLabel: "Alex",
      operationalDate: new Date("2026-10-08T00:00:00.000Z"),
      cycleLabel: null,
      windowStartLocal: null,
      windowEndLocal: null,
      unitId: null,
      spaceId: null,
      assetId: null,
      templateSnapshotJson: {
        fields: [
          {
            fieldKey: "note",
            label: "Note",
            fieldType: "SHORT_TEXT",
            isRequired: false,
            displaySequence: 1,
            helpText: null,
            unitLabel: null,
            minNumber: null,
            maxNumber: null,
            allowedSelections: [],
            correctiveActionTrigger: false,
            correctiveActionRequired: false,
          },
        ],
      },
      department: { name: "Food & Nutrition" },
      values: [],
      corrections: [],
    },
    {
      id: "evs-rec",
      facilityId: "terrace",
      departmentId: "evs",
      status: "COMPLETED",
      values: [],
      templateSnapshotJson: { fields: [] },
    },
    {
      id: "hp-rec",
      facilityId: "highpointe",
      departmentId: "food",
      status: "COMPLETED",
      values: [],
      templateSnapshotJson: { fields: [] },
    },
  ];

  const client = {
    facility: { findUnique: async () => ({ timezone: "America/New_York" }) },
    $queryRaw: async (sql: TemplateStringsArray, scope: string) => {
      assert.match(sql.join("?"), /pg_advisory_xact_lock/);
      assert.equal(JSON.parse(scope)[1], "scheduled");
      return [{ locked: 1 }];
    },
    logAttachment: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        attachments.find((row) => matchesAttachment(row, where)) ?? null,
    },
    operationalEvidenceRecord: {
      findMany: async () => [],
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const rows = [...evidence, ...created] as Array<Record<string, unknown>>;
        if (typeof where.id === "string") {
          return (
            rows.find(
              (row) =>
                row.id === where.id &&
                row.facilityId === where.facilityId &&
                (where.departmentId == null || row.departmentId === where.departmentId),
            ) ?? null
          );
        }
        const keys = Array.isArray(where.OR)
          ? where.OR.flatMap((item) => Object.values(item as Record<string, unknown>))
          : [];
        return (
          rows.find(
            (row) =>
              row.facilityId === where.facilityId &&
              keys.some((key) => key && (row.requirementKey === key || row.logRequirementKey === key)),
          ) ?? null
        );
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          ...data,
          templateName: data.templateName,
          department: { name: "Food & Nutrition" },
          values: [],
          corrections: [],
          templateSnapshotJson: null,
          occurredAt: data.occurredAt,
          recordedByLabel: data.recordedByLabel,
          operationalDate: data.operationalDate,
          cycleLabel: null,
          windowStartLocal: null,
          windowEndLocal: null,
          unitId: null,
          spaceId: null,
          assetId: null,
        };
        created.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        updates.push(data);
        const row = evidence.find((item) => item.id === where.id) ?? created.find((item) => item.id === where.id);
        return { ...(row ?? { id: where.id }), ...data, corrections };
      },
    },
    operationalEvidenceCorrection: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        corrections.push(data);
        return data;
      },
    },
    recordEngineRollout: { findMany: async () => [{ facilityId: "terrace", departmentId: "food", mode: "CANONICAL", effectiveFromServiceDate: "2020-01-01" }] },
    operationalEvidenceAttachment: { findMany: async () => [] },
    operationalEvidenceFieldValue: { deleteMany: async () => ({ count: 0 }) },
    department: { findFirst: async () => ({ key: "DIETARY" }) },
    unitSpace: { findFirst: async () => null },
  };

  return { client: client as never, created, corrections, updates, evidence };
}

const submitBase = {
  logAttachmentId: "cooler",
  requirementKey: "req-cooler",
  operationalDateKey: "2026-10-08",
  values: [],
  actorLabel: "Jane Smith",
  now: new Date("2026-10-08T15:00:00.000Z"),
};

test("partner submit follows role and active department", async () => {
  const denied = world();
  await assert.rejects(
    () =>
      submitPartnerCanonicalLog({
        ...submitBase,
        client: denied.client,
        context: context({ effectiveRole: "PARTNER_VIEWER", assignedRole: "PARTNER_VIEWER" }),
      }),
    /submission denied/,
  );
  assert.equal(denied.created.length, 0);

  for (const effectiveRole of ["PARTNER_OPERATOR", "PARTNER_MANAGER"] as const) {
    const { client, created } = world();
    const record = await submitPartnerCanonicalLog({
      ...submitBase,
      client,
      context: context({ effectiveRole, assignedRole: effectiveRole }),
    });
    assert.equal(record.recordedByUserId, "jane");
    assert.equal(record.recordedByEmployeeId, null);
    assert.equal(record.facilityId, "terrace");
    assert.equal(record.departmentId, "food");
    assert.equal(record.actingAccessKind, "partner");
    assert.equal(record.actingPartnerOrganizationId, "metz");
    assert.equal(record.actingFacilityPartnerOrganizationId, "metz-terrace");
    assert.equal(record.actingEffectivePartnerRole, effectiveRole);
    assert.equal(created.length, 1);
    const viewed = await loadPartnerRunLogRecord({
      client,
      context: context({ effectiveRole, assignedRole: effectiveRole }),
      recordId: String(record.id),
    });
    assert.equal(viewed?.displayName, "Cooler log");
    assert.match(viewed!.completedAtLabel, / E[SD]T$/);
  }
});

test("partner submit denies other departments, facilities, and stale authority", async () => {
  const { client, created } = world();
  for (const logAttachmentId of ["cleaning", "hp", "missing"]) {
    await assert.rejects(
      () =>
        submitPartnerCanonicalLog({
          ...submitBase,
          client,
          context: context(),
          logAttachmentId,
        }),
      /Log not found/,
    );
  }
  await assert.rejects(
    () =>
      submitPartnerCanonicalLog({
        ...submitBase,
        client,
        context: context({ effectiveRole: "PARTNER_VIEWER", assignedRole: "PARTNER_VIEWER" }),
      }),
    /submission denied/,
  );
  await assert.rejects(
    () =>
      submitPartnerCanonicalLog({
        ...submitBase,
        client,
        context: context({ allowedDepartmentIds: ["evs"], activeDepartmentId: "evs" }),
      }),
    /Log not found/,
  );
  assert.equal(created.length, 0);
});

test("partner correction is manager-only and stays on the active department record", async () => {
  const viewer = world();
  await assert.rejects(
    () =>
      correctPartnerCanonicalLog({
        client: viewer.client,
        context: context({ effectiveRole: "PARTNER_VIEWER", assignedRole: "PARTNER_VIEWER" }),
        actorLabel: "Jane Smith",
        recordId: "food-rec",
        reason: "Retest",
        values: [{ fieldKey: "note", valueText: "41" }],
      }),
    /correction denied/,
  );
  const operator = world();
  await assert.rejects(
    () =>
      correctPartnerCanonicalLog({
        client: operator.client,
        context: context(),
        actorLabel: "Jane Smith",
        recordId: "food-rec",
        reason: "Retest",
        values: [{ fieldKey: "note", valueText: "41" }],
      }),
    /correction denied/,
  );
  assert.equal(operator.corrections.length, 0);

  const manager = world();
  await correctPartnerCanonicalLog({
    client: manager.client,
    context: context({ effectiveRole: "PARTNER_MANAGER", assignedRole: "PARTNER_MANAGER" }),
    actorLabel: "Jane Smith",
    recordId: "food-rec",
    reason: "Retest",
    values: [{ fieldKey: "note", valueText: "41" }],
  });
  assert.equal(manager.corrections.length, 1);
  assert.equal(manager.corrections[0]?.correctedByUserId, "jane");
  assert.equal(manager.corrections[0]?.correctedByEmployeeId, null);
  assert.equal(manager.corrections[0]?.actingAccessKind, "partner");
  assert.equal(manager.corrections[0]?.actingPartnerOrganizationId, "metz");
  assert.equal(manager.corrections[0]?.actingFacilityPartnerOrganizationId, "metz-terrace");
  assert.equal(manager.corrections[0]?.actingEffectivePartnerRole, "PARTNER_MANAGER");
  assert.equal(manager.corrections[0]?.reason, "Retest");
  assert.equal((manager.corrections[0]?.previousValuesJson as { status: string }).status, "COMPLETED");

  await assert.rejects(
    () =>
      correctPartnerCanonicalLog({
        client: manager.client,
        context: context({ effectiveRole: "PARTNER_OPERATOR", assignedRole: "PARTNER_OPERATOR" }),
        actorLabel: "Jane Smith",
        recordId: "food-rec",
        reason: "Too late",
        values: [{ fieldKey: "note", valueText: "41" }],
      }),
    /correction denied/,
  );

  for (const recordId of ["evs-rec", "hp-rec", "missing"]) {
    await assert.rejects(
      () =>
        correctPartnerCanonicalLog({
          client: manager.client,
          context: context({ effectiveRole: "PARTNER_MANAGER", assignedRole: "PARTNER_MANAGER" }),
          actorLabel: "Jane Smith",
          recordId,
          reason: "Nope",
          values: [],
        }),
      /Log not found/,
    );
  }
});

test("acting context stays on the action that created it", async () => {
  const { client, created, corrections, updates } = world();
  const submitted = await submitPartnerCanonicalLog({
    ...submitBase,
    client,
    context: context({ effectiveRole: "PARTNER_OPERATOR", assignedRole: "PARTNER_OPERATOR" }),
  });
  await correctPartnerCanonicalLog({
    client,
    context: context({ effectiveRole: "PARTNER_MANAGER", assignedRole: "PARTNER_MANAGER" }),
    actorLabel: "Jane Smith",
    recordId: "food-rec",
    reason: "Retest",
    values: [{ fieldKey: "note", valueText: "41" }],
  });
  assert.equal(submitted.actingEffectivePartnerRole, "PARTNER_OPERATOR");
  assert.equal(created[0]?.actingEffectivePartnerRole, "PARTNER_OPERATOR");
  assert.equal(corrections[0]?.actingEffectivePartnerRole, "PARTNER_MANAGER");
  assert.equal(updates.some((row) => "actingAccessKind" in row), false);
  assert.equal(created[0]?.actingEffectivePartnerRole, "PARTNER_OPERATOR");

  await performCanonicalLogSubmission(
    { userId: "jane", label: "Jane Smith", employeeId: "should-not-matter" },
    {
      client,
      facilityId: "terrace",
      departmentId: "food",
      logAttachmentId: "cooler",
      requirementKey: "req-internal",
      operationalDateKey: "2026-10-08",
      occurredAt: new Date("2026-10-08T16:00:00.000Z"),
      values: [],
      recordedByEmployeeId: "employee-jane",
    },
  );
  const internal = created[1];
  assert.equal(internal?.recordedByUserId, "jane");
  assert.equal(internal?.actingAccessKind, undefined);
  assert.equal(internal?.actingPartnerOrganizationId, undefined);
  assert.equal(internal?.actingFacilityPartnerOrganizationId, undefined);
  assert.equal(internal?.actingEffectivePartnerRole, undefined);

  const migration = readFileSync(
    join(process.cwd(), "prisma/migrations/20261111120000_canonical_baseline/migration.sql"),
    "utf8",
  );
  assert.match(migration, /OperationalEvidenceRecord_acting_context_chk/);
  assert.doesNotMatch(migration, /FOREIGN KEY \("actingPartnerOrganizationId"\)/);
  assert.equal(submitted.actingPartnerOrganizationId, "metz");
});

test("partner sessions still cannot use the internal mutation entry", async () => {
  const partner = {
    accessKind: "partner",
    role: undefined,
    uid: "jane",
    name: "Jane",
  } as unknown as FacilitySession;
  await assert.rejects(() => submitCanonicalLogSubmission(partner, {} as never), /cannot submit/);
  await assert.rejects(() => correctEvidenceRecord(partner, {} as never), /cannot correct/);
  const action = readFileSync(join(process.cwd(), "src/app/partner/logs/actions.ts"), "utf8");
  assert.match(action, /requirePartnerOperationalContext/);
  assert.equal(action.includes("facilityId:"), false);
  assert.equal(action.includes("departmentId:"), false);
});

test("the same row key in two groups retains the right units, false, choices, zero and order", () => {
  const cell = {
    groupKey: "rinse", rowKey: "r", rowSequence: 1, fieldKey: "reading", label: "Measurement",
    fieldType: "NUMBER", valueText: null, valueNumber: 0, valueBoolean: null, valueSelections: [],
    outOfStandard: true,
  };
  const snapshot = {
    snapshotSchemaVersion: 2, kind: "CANONICAL_LOG",
    catalog: {
      fields: [{ fieldKey: "reading", unitLabel: "psi" }],
      repeatingGroups: [
        { groupKey: "rinse", displaySequence: 2, label: "Rinse", columns: [
          { columnKey: "reading", unitLabel: "ppm", displaySequence: 1 },
          { columnKey: "choices", displaySequence: 2 }, { columnKey: "ready", displaySequence: 3 },
        ] },
        { groupKey: "wash", displaySequence: 1, label: "Wash", columns: [
          { columnKey: "reading", unitLabel: "°F", displaySequence: 1 },
        ] },
      ],
    },
  };
  const fields = presentSavedRecordFields([
    { ...cell, rowKey: "r2", rowSequence: 2, valueNumber: 110 },
    { ...cell, fieldKey: "ready", fieldType: "YES_NO", valueBoolean: false, valueNumber: null },
    { ...cell, fieldKey: "choices", fieldType: "MULTI_SELECT", valueNumber: null, valueSelections: ["A", "B"] },
    cell,
    { ...cell, groupKey: "wash", valueNumber: 104 },
    { ...cell, groupKey: "", rowKey: "", valueNumber: 7 },
  ], snapshot);
  assert.deepEqual(fields.map((field) => field.displayValue), ["7 psi", "104 °F", "0 ppm", "A, B", "No", "110 ppm"]);
  assert.equal(new Set(fields.map((field) => field.presentationKey)).size, 6);
  assert.equal(fields[0]?.groupKey, null);
  assert.match(fields[1]!.label, /Wash · Row 1/);
  assert.match(fields.at(-1)!.label, /Rinse · Row 2/);
});

test("a Partner correction keeps repeated findings and their history and only replaces scalar answers", async () => {
  const { client, evidence, corrections, updates } = world();
  const deleted: unknown[] = [];
  Object.assign(client, {
    operationalEvidenceFieldValue: { deleteMany: async ({ where }: { where: unknown }) => deleted.push(where) },
  });
  const row = {
    groupKey: "products", rowKey: "line-7", rowSequence: 2, fieldKey: "ppm", label: "Concentration",
    fieldType: "NUMBER", valueNumber: 0, valueBoolean: null, valueText: null, valueDateTime: null,
    valueSelections: [], outOfStandard: true,
  };
  Object.assign(evidence[0]!, {
    values: [row], outOfStandard: true, status: "COMPLETED_WITH_CORRECTIVE_ACTION", correctiveActionText: "Adjusted",
  });
  const input = {
    client, context: context({ effectiveRole: "PARTNER_MANAGER" }), actorLabel: "Manager",
    recordId: "food-rec", reason: "Fix note", values: [{ fieldKey: "note", valueText: "Verified" }],
  };
  await assert.rejects(correctPartnerCanonicalLog({ ...input, correctiveActionText: "" }), /Corrective action/);
  await assert.rejects(correctPartnerCanonicalLog({ ...input, values: [row] }), /cannot replace/);
  assert.deepEqual(deleted, []);
  assert.equal(corrections.length, 0);
  await correctPartnerCanonicalLog(input);
  assert.deepEqual(deleted, [{
    recordId: "food-rec", groupKey: "", fieldType: { notIn: ["PHOTO", "FILE", "SIGNATURE"] },
  }]);
  assert.equal(updates[0]!.outOfStandard, true);
  assert.equal(updates[0]!.status, "COMPLETED_WITH_CORRECTIVE_ACTION");
  assert.equal("correctiveActionAt" in updates[0]!, false);
  const prior = corrections[0]!.previousValuesJson as { values: unknown[] };
  assert.deepEqual(prior.values, [row]);
});

for (const kind of ["PHOTO", "FILE", "SIGNATURE"]) {
  test(`Partner scalar correction preserves the original ${kind} and requires matching saved proof`, async () => {
    const { client, evidence, corrections, updates } = world();
    const deleted: unknown[] = [];
    const saved = { fieldKey: "proof", kind };
    const attachments: Array<typeof saved> = [];
    Object.assign(client, {
      operationalEvidenceAttachment: {
        findMany: async ({ where }: { where: unknown }) => {
          assert.deepEqual(where, { recordId: "food-rec", facilityId: "terrace" });
          return attachments;
        },
      },
      operationalEvidenceFieldValue: { deleteMany: async ({ where }: { where: unknown }) => deleted.push(where) },
    });
    const record = evidence[0]!;
    const note = { ...record.templateSnapshotJson.fields[0]!, isRequired: true };
    const proof = { ...note, fieldKey: "proof", fieldType: kind, label: "Proof", displaySequence: 2 };
    const value = {
      fieldKey: "proof", fieldType: kind, label: "Proof", groupKey: "", rowKey: "", rowSequence: 0,
      valueText: kind === "SIGNATURE" ? "Signature" : "saved.png", valueDateTime: null,
      valueNumber: null, valueBoolean: null, valueSelections: [], outOfStandard: false,
    };
    Object.assign(record, { templateSnapshotJson: { fields: [note, proof] }, values: [value] });
    const input = {
      client, context: context({ effectiveRole: "PARTNER_MANAGER" }), actorLabel: "Manager",
      recordId: "food-rec", reason: "Fix note", values: [{ fieldKey: "note", valueText: "Verified" }],
    };
    // A display value alone, the wrong field, or a different kind of evidence cannot satisfy the rule.
    await assert.rejects(correctPartnerCanonicalLog(input), /"Proof" is required/);
    attachments.push({ ...saved, fieldKey: "other" }, { ...saved, kind: kind === "PHOTO" ? "FILE" : "PHOTO" });
    await assert.rejects(correctPartnerCanonicalLog(input), /"Proof" is required/);
    attachments.push(saved);
    await assert.rejects(correctPartnerCanonicalLog({
      ...input, values: [...input.values, { fieldKey: "proof", valueText: "replacement.png" }],
    }), /read-only/);
    await assert.rejects(correctPartnerCanonicalLog({ ...input, values: [] }), /"Note" is required/);
    assert.deepEqual([corrections.length, updates.length, deleted.length], [0, 0, 0]);

    await correctPartnerCanonicalLog(input);
    assert.equal(corrections.length, 1);
    assert.deepEqual((corrections[0]!.previousValuesJson as { values: unknown[] }).values, [value]);
    assert.deepEqual(deleted, [{
      recordId: "food-rec", groupKey: "", fieldType: { notIn: ["PHOTO", "FILE", "SIGNATURE"] },
    }]);
    assert.equal("attachments" in updates[0]!, false);
    const created = (updates[0]!.values as { create: Array<{ fieldKey: string; valueText: string }> }).create;
    assert.deepEqual(created.map((item) => [item.fieldKey, item.valueText]), [["note", "Verified"]]);
  });
}

test("Partner correction uses typed scalar answers and pinned choices, never formatted display text or rows", () => {
  const value = {
    groupKey: "", rowKey: "", rowSequence: 0, label: "Answer", valueNumber: null,
    valueText: null, valueBoolean: null, valueSelections: [], outOfStandard: false,
  };
  const fields = presentSavedRecordFields([
    { ...value, fieldKey: "reading", fieldType: "NUMBER", valueNumber: 0 },
    { ...value, fieldKey: "date", fieldType: "DATE", valueText: "2026-11-12" },
    { ...value, fieldKey: "ready", fieldType: "YES_NO", valueBoolean: false },
    { ...value, fieldKey: "which", fieldType: "MULTI_SELECT", valueSelections: ["A, B", "C"] },
    { ...value, fieldKey: "note", fieldType: "SHORT_TEXT", valueText: "123" },
    { ...value, groupKey: "again", rowKey: "r", fieldKey: "reading", fieldType: "NUMBER", valueNumber: 4 },
  ], {
    snapshotSchemaVersion: 2, kind: "CANONICAL_LOG",
    catalog: { fields: [
      { fieldKey: "reading", unitLabel: "mg/L" }, { fieldKey: "which", allowedSelections: ["A, B", "C", "D"] },
    ] },
  });
  const editors = fields.flatMap((field) => field.editor ? [field.editor] : []);
  assert.equal(editors.length, 5);
  assert.equal(editors.find((editor) => editor.fieldKey === "reading")?.unitLabel, "mg/L");
  assert.deepEqual(editors.find((editor) => editor.fieldKey === "which")?.allowedSelections, ["A, B", "C", "D"]);
  const answers = formAnswersToValues(
    editors,
    Object.fromEntries(editors.map((field) => [field.fieldKey, field.raw])),
    Object.fromEntries(editors.map((field) => [field.fieldKey, field.selections])),
  );
  assert.deepEqual(answers, [
    { fieldKey: "date", valueText: "2026-11-12" },
    { fieldKey: "note", valueText: "123" },
    { fieldKey: "reading", valueNumber: 0 },
    { fieldKey: "ready", valueBoolean: false },
    { fieldKey: "which", valueSelections: ["A, B", "C"] },
  ]);
});
