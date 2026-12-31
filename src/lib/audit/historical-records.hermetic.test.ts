import { createOperationalRecordWaiver } from "./create-waiver";
import assert from "node:assert/strict";
import test from "node:test";

import { followUpReading } from "@/lib/compliance-report/compose-compliance-report";
import { CATALOG_SEED_DEFINITIONS } from "@/lib/canonical-logs/catalog-seed";
import type { LogExpectationHistorySegment } from "@/lib/canonical-logs/expectation-history";

import {
  auditOperationalRecords,
  auditRecordsToCsv,
  recordExportSearchParams,
  scopeAuditSlots,
  type AuditRecordFact,
  type AuditRecordSlot,
} from "./audit-records";
import { loadAuditOperationalRecords } from "./load-audit-records";

const TZ = "America/New_York";

function segment(
  overrides: Partial<LogExpectationHistorySegment> &
    Pick<LogExpectationHistorySegment, "id" | "effectiveFrom"> & { updatedAt?: Date; createdAt?: Date },
): LogExpectationHistorySegment & { updatedAt?: Date; createdAt?: Date } {
  return {
    stableKey: "cooler-2C",
    facilityId: "facility-1",
    departmentId: "dietary",
    catalogStableKey: "cooler_temperature",
    catalogVersion: 1,
    status: "ACTIVE",
    effectiveTo: null,
    timingMode: "DAILY_WINDOWS",
    allowAdHoc: true,
    calendarCadence: null,
    calendarDaysOfWeek: [],
    calendarDayOfMonth: null,
    calendarDueTimeLocal: null,
    localDisplayLabel: "Cooler",
    localInstructions: null,
    targetKind: "SPACE",
    assetId: null,
    spaceId: "2C",
    unitId: null,
    targetDepartmentId: null,
    dailyWindows: [{ label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 10 }],
    cycleSelections: [],
    catalogDefinition: {
      id: "cat-1",
      name: "Cooler Temperature",
      purposeType: "LOG",
      instructions: null,
      status: "PUBLISHED",
      fields: [],
    },
    updatedAt: overrides.effectiveFrom,
    createdAt: overrides.effectiveFrom,
    ...overrides,
  };
}

function record(requirementKey: string, overrides?: Partial<AuditRecordFact>): AuditRecordFact {
  return {
    id: "rec-2C",
    requirementKey,
    logRequirementKey: requirementKey,
    followsRecordId: null,
    operationalDateKey: "2026-09-14",
    spaceId: "2C",
    templateVersion: 1,
    outOfStandard: false,
    valueNumber: 37,
    valueText: null,
    correctiveActionText: null,
    occurredAt: "2026-09-14T15:57:00.000Z",
    recordedAt: "2026-09-14T16:04:00.000Z",
    recordedByLabel: "Server 2C",
    placeLabelSnapshot: "2C Front Park",
    status: "COMPLETED",
    corrections: [],
    ...overrides,
  };
}

function audit(overrides?: Partial<Parameters<typeof auditOperationalRecords>[0]>) {
  const row = segment({ id: "att-2C", effectiveFrom: new Date("2026-09-01T00:00:00.000Z") });
  return auditOperationalRecords({
    fromDateKey: "2026-09-14",
    toDateKey: "2026-09-14",
    todayKey: "2026-09-16",
    now: new Date("2026-09-16T17:00:00.000Z"),
    facilityTimezone: TZ,
    departmentId: "dietary",
    catalogStableKey: "cooler_temperature",
    segments: [row],
    spaces: [
      { spaceId: "2C", currentLabel: "Renamed 2C" },
      { spaceId: "2D", currentLabel: "2D Delaware Park" },
    ],
    placeNames: [],
    records: [],
    waivers: [],
    ...overrides,
  });
}

test("a selected room cannot broaden audit slots or export links", () => {
  const slots: AuditRecordSlot[] = [
    { ...slot("2C", "2026-09-14"), spaceId: "2C" },
    { ...slot("2D", "2026-09-14"), spaceId: "2D" },
    { ...slot("dept", "2026-09-14"), spaceId: null },
  ];
  assert.deepEqual(
    scopeAuditSlots(slots, null).map((row) => row.spaceId),
    ["2C", "2D", null],
  );
  assert.deepEqual(
    scopeAuditSlots(slots, "2C").map((row) => row.requirementKey),
    ["key-2C"],
  );
  assert.deepEqual(scopeAuditSlots(slots, "no-match"), []);
  const selected = recordExportSearchParams({
    departmentId: "dietary",
    definition: "cooler_temperature",
    from: "2026-09-14",
    to: "2026-09-14",
    spaceId: "2C",
  });
  assert.equal(selected.get("spaceId"), "2C");
  const all = recordExportSearchParams({
    departmentId: "dietary",
    definition: "cooler_temperature",
    from: "2026-09-14",
    to: "2026-09-14",
  });
  assert.equal(all.get("spaceId"), null);
});

test("a retired definition keeps the saved record and both clocks", () => {
  const retired = segment({
    id: "att-2C",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    catalogDefinition: {
      id: "cat-1",
      name: "Cooler Temperature",
      purposeType: "LOG",
      instructions: null,
      status: "RETIRED",
      fields: [],
    },
  });
  const preview = audit({ segments: [retired] });
  const key = preview.slots[0]?.requirementKey;
  assert.ok(key);
  const saved = audit({ segments: [retired], records: [record(key)] });
  assert.equal(saved.slots[0]?.slotState, "COMPLETE");
  assert.equal(saved.slots[0]?.record?.id, "rec-2C");
  assert.equal(saved.slots[0]?.record?.occurredAt, "2026-09-14T15:57:00.000Z");
  assert.equal(saved.slots[0]?.record?.recordedAt, "2026-09-14T16:04:00.000Z");
  assert.equal(saved.slots[0]?.record?.valueNumber, 37);
});

test("an in-place edit and an overlap do not invent a miss", () => {
  const edited = segment({
    id: "att-2C",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    updatedAt: new Date("2026-09-16T17:00:00.000Z"),
  });
  const editedResult = audit({ segments: [edited] });
  assert.equal(editedResult.slots.filter((row) => row.slotState === "NOT_COMPLETE").length, 0);

  const older = segment({ id: "att-old", effectiveFrom: new Date("2026-09-01T00:00:00.000Z") });
  const newer = segment({
    id: "att-new",
    stableKey: "cooler-2C-next",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
  });
  for (const segments of [
    [older, newer],
    [newer, older],
  ]) {
    const result = audit({ segments });
    assert.equal(result.slots.filter((row) => row.slotState === "NOT_COMPLETE").length, 0);
  }
});

test("a successor schedule replaces only the later day", () => {
  const first = segment({
    id: "att-first",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    effectiveTo: new Date("2026-09-14T00:00:00.000Z"),
    dailyWindows: [{ label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 10 }],
  });
  const successor = segment({
    id: "att-next",
    stableKey: "cooler-2C-v2",
    effectiveFrom: new Date("2026-09-15T00:00:00.000Z"),
    dailyWindows: [{ label: "Lunch", startLocal: "13:00", endLocal: "14:00", displaySequence: 10 }],
  });
  const result = audit({
    fromDateKey: "2026-09-14",
    toDateKey: "2026-09-15",
    segments: [first, successor],
  });
  assert.deepEqual(
    result.slots.map((row) => [row.serviceDate, row.windowStartLocal, row.attachmentStableKey]),
    [
      ["2026-09-14", "11:00", "cooler-2C"],
      ["2026-09-15", "13:00", "cooler-2C-v2"],
    ],
  );
});

test("today's elapsed requirement is overdue and a past absence is missed", () => {
  const today = audit({
    todayKey: "2026-09-14",
    now: new Date("2026-09-14T17:00:00.000Z"),
  });
  assert.equal(today.slots[0]?.slotState, "OVERDUE");
  const past = audit({ todayKey: "2026-09-16" });
  assert.equal(past.slots[0]?.slotState, "NOT_COMPLETE");
});

test("a date with no covering configuration is empty rather than missed", () => {
  const later = segment({ id: "att-later", effectiveFrom: new Date("2026-10-01T00:00:00.000Z") });
  const result = audit({ segments: [later] });
  assert.equal(result.slots.length, 0);
});

test("a renamed room, waiver, correction, follow-up, and inspection stay with the saved record", () => {
  const preview = audit();
  const key = preview.slots[0]!.requirementKey;
  const saved = record(key, {
    placeLabelSnapshot: "2C Front Park",
    correctiveActionText: "Door closed.",
    outOfStandard: true,
    status: "COMPLETED_WITH_CORRECTIVE_ACTION",
    corrections: [
      {
        previousValue: "39",
        reason: "Entry error",
        actorLabel: "Ada",
        recordedAt: "2026-09-14T16:06:00.000Z",
      },
    ],
    inspection: {
      percentage: 80,
      outcome: "PASS_WITH_EXCEPTIONS",
      criticalFailureCount: 0,
      questions: [],
    },
  });
  const followUp = record(`followup|${saved.id}`, {
    id: "rec-follow",
    followsRecordId: saved.id,
    requirementKey: `followup|${saved.id}`,
    logRequirementKey: null,
    valueNumber: 36,
  });
  const adHoc = record("ad-hoc-reading", {
    id: "rec-ad-hoc",
    requirementKey: "ad-hoc-reading",
    logRequirementKey: "ad-hoc-reading",
    valueNumber: 40,
  });
  const result = audit({
    records: [saved, followUp, adHoc],
    placeNames: [
      {
        placeId: "2C",
        placeKind: "SPACE",
        previousLabel: "2C Front Park",
        newLabel: "Renamed 2C",
        effectiveFromKey: "2026-10-01",
      },
    ],
    waivers: [
      {
        requirementKey: "other-requirement",
        operationalDateKey: "2026-09-14",
        reason: "Not this slot",
        actorLabel: "Bea",
        recordedAt: "2026-09-14T16:00:00.000Z",
      },
    ],
  });
  const slotRow = result.slots[0];
  assert.equal(slotRow?.slotState, "COMPLETE_WITH_CORRECTIVE_ACTION");
  assert.equal(slotRow?.placeLabel, "2C Front Park");
  assert.equal(slotRow?.corrections[0]?.previousValue, "39");
  assert.equal(slotRow?.followUps[0]?.id, "rec-follow");
  assert.equal(slotRow?.inspection?.percentage, 80);
  assert.equal(result.slots.filter((row) => row.record?.id === "rec-ad-hoc").length, 0);
  assert.notEqual(slotRow?.slotState, "WAIVED");
});

test("a waiver is not completion", () => {
  const preview = audit();
  const key = preview.slots[0]!.requirementKey;
  const result = audit({
    waivers: [
      {
        requirementKey: key,
        operationalDateKey: "2026-09-14",
        reason: "Cooler offline.",
        actorLabel: "Bea",
        recordedAt: "2026-09-14T16:00:00.000Z",
      },
    ],
  });
  assert.equal(result.slots[0]?.slotState, "WAIVED");
  assert.equal(result.slots[0]?.record, null);
});

test("overnight windows and facility clock changes keep the owner's local window", () => {
  const overnight = segment({
    id: "att-night",
    effectiveFrom: new Date("2026-03-01T00:00:00.000Z"),
    dailyWindows: [{ label: "Night", startLocal: "22:00", endLocal: "06:00", displaySequence: 10 }],
  });
  const spring = audit({
    fromDateKey: "2026-03-08",
    toDateKey: "2026-03-08",
    todayKey: "2026-03-10",
    now: new Date("2026-03-10T16:00:00.000Z"),
    segments: [overnight],
  });
  const fall = audit({
    fromDateKey: "2026-11-01",
    toDateKey: "2026-11-01",
    todayKey: "2026-11-03",
    now: new Date("2026-11-03T16:00:00.000Z"),
    segments: [overnight],
  });
  for (const result of [spring, fall]) {
    assert.equal(result.slots.length, 1);
    assert.equal(result.slots[0]?.windowStartLocal, "22:00");
    assert.equal(result.slots[0]?.windowEndLocal, "06:00");
    assert.equal(result.slots[0]?.slotState, "NOT_COMPLETE");
  }

  const midday = segment({
    id: "att-mid",
    effectiveFrom: new Date("2026-03-01T00:00:00.000Z"),
  });
  const springMid = audit({
    fromDateKey: "2026-03-08",
    toDateKey: "2026-03-08",
    todayKey: "2026-03-10",
    now: new Date("2026-03-10T16:00:00.000Z"),
    segments: [midday],
  });
  const fallMid = audit({
    fromDateKey: "2026-11-01",
    toDateKey: "2026-11-01",
    todayKey: "2026-11-03",
    now: new Date("2026-11-03T16:00:00.000Z"),
    segments: [midday],
  });
  assert.equal(springMid.slots[0]?.windowStartLocal, "11:00");
  assert.equal(fallMid.slots[0]?.windowStartLocal, "11:00");
  assert.equal(springMid.slots[0]?.slotState, "NOT_COMPLETE");
  assert.equal(fallMid.slots[0]?.slotState, "NOT_COMPLETE");
});

test("duplicate display windows count one dated requirement", () => {
  const row = segment({
    id: "att-2C",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    dailyWindows: [
      { label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 1 },
      { label: "Duplicate", startLocal: "11:00", endLocal: "12:00", displaySequence: 2 },
    ],
  });
  const open = audit({ segments: [row] });
  assert.equal(open.slots.length, 1);
  assert.equal(open.slots[0]?.slotState, "NOT_COMPLETE");
  const saved = audit({ segments: [row], records: [record(open.slots[0]!.requirementKey)] });
  assert.deepEqual(saved.slots.map((slotRow) => slotRow.record?.id), ["rec-2C"]);

  const distinct = segment({
    id: "att-2C",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    dailyWindows: [
      { label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 1 },
      { label: "Lunch", startLocal: "13:00", endLocal: "14:00", displaySequence: 2 },
    ],
  });
  assert.equal(audit({ segments: [distinct] }).slots.length, 2);
});

test("a retained note does not override a completed owner status", () => {
  const key = audit().slots[0]!.requirementKey;
  const saved = audit({
    records: [record(key, { status: "COMPLETED", correctiveActionText: "Door closed", outOfStandard: false })],
  });
  assert.equal(saved.slots[0]?.slotState, "COMPLETE");
  assert.equal(saved.slots[0]?.record?.correctiveActionText, "Door closed");
});

test("uncertain schedule keeps the saved reading and does not invent a miss", () => {
  const edited = segment({
    id: "att-2C",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    updatedAt: new Date("2026-09-16T17:00:00.000Z"),
  });
  const healthy = segment({
    id: "att-2D",
    stableKey: "cooler-2D",
    spaceId: "2D",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
  });
  const healthyKey = audit({ segments: [healthy] }).slots[0]!.requirementKey;
  const editedKey = audit().slots[0]!.requirementKey;
  const result = audit({
    segments: [edited, healthy],
    records: [
      record(editedKey, { id: "rec-2C", valueNumber: 37 }),
      record(healthyKey, { id: "rec-2D", spaceId: "2D", valueNumber: 39 }),
    ],
  });
  const uncertain = result.slots.filter((row) => row.spaceId === "2C");
  const sibling = result.slots.filter((row) => row.spaceId === "2D");
  assert.deepEqual(uncertain.map((row) => row.slotState), ["UNAVAILABLE"]);
  assert.equal(uncertain[0]?.record?.valueNumber, 37);
  assert.equal(uncertain[0]?.waiverAllowed, false);
  assert.equal(uncertain.some((row) => row.slotState === "NOT_COMPLETE"), false);
  assert.deepEqual(sibling.map((row) => [row.slotState, row.record?.id]), [["COMPLETE", "rec-2D"]]);
});

test("a shared catalog keeps the room reading and the unit gap in either order", () => {
  const room = segment({
    id: "att-2C",
    stableKey: "cooler-2C",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
  });
  const unit = segment({
    id: "unit-a",
    stableKey: "unit-key",
    targetKind: "UNIT",
    spaceId: null,
    unitId: "north",
    localDisplayLabel: "Unit check",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    updatedAt: new Date("2026-09-16T16:30:00.000Z"),
  });
  const roomKey = audit({ segments: [room] }).slots[0]!.requirementKey;
  const saved = record(roomKey, {
    logAttachmentId: "att-2C",
    attachmentStableKey: "cooler-2C",
    departmentId: "dietary",
    valueNumber: 37,
  });
  for (const segments of [
    [unit, room],
    [room, unit],
  ]) {
    const result = audit({ segments, records: [saved] });
    assert.deepEqual(
      result.slots
        .map((row) => [row.requirementSegmentId, row.slotState, row.record?.id ?? null, row.record?.valueNumber ?? null])
        .sort(),
      [
        ["att-2C", "COMPLETE", "rec-2C", 37],
        ["unit-a", "UNAVAILABLE", null, null],
      ],
    );
    assert.deepEqual(
      scopeAuditSlots(result.slots, "2C").map((row) => [row.requirementSegmentId, row.slotState]),
      [["att-2C", "COMPLETE"]],
    );
  }
});

test("an unavailable schedule keeps the linked follow-up and the saved response labels", () => {
  const edited = segment({
    id: "att-2C",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    updatedAt: new Date("2026-09-16T16:30:00.000Z"),
  });
  const saved = record("room-key", {
    logAttachmentId: "att-2C",
    attachmentStableKey: "cooler-2C",
    departmentId: "dietary",
    valueNumber: 37,
    scalarResponses: [{ column: "Temperature", value: "37", unit: "°F", outOfStandard: false }],
    repeatResponses: [{ group: "trays", row: "1", column: "Follow check", value: "38", unit: "", outOfStandard: false }],
  });
  const followUp = record("followup|rec-2C|case", {
    id: "rec-follow",
    followsRecordId: saved.id,
    logRequirementKey: null,
    departmentId: "dietary",
    valueNumber: 36,
  });
  const result = audit({ segments: [edited], records: [saved, followUp] });
  assert.equal(result.slots.length, 1);
  assert.equal(result.slots[0]?.slotState, "UNAVAILABLE");
  assert.equal(result.slots[0]?.record?.valueNumber, 37);
  assert.equal(result.slots[0]?.waiverAllowed, false);
  assert.deepEqual(result.slots[0]?.followUps.map((row) => row.id), ["rec-follow"]);
  assert.equal(result.slots[0]?.scalarResponses?.[0]?.column, "Temperature");
  assert.deepEqual(
    result.slots[0]?.repeatResponses?.map((row) => [row.column, row.row]),
    [["Follow check", "1"]],
  );
});

test("the same evaluation instant classifies a noon window once", () => {
  const row = segment({
    id: "att-2C",
    effectiveFrom: new Date("2026-12-01T00:00:00.000Z"),
  });
  const input = {
    fromDateKey: "2026-12-14",
    toDateKey: "2026-12-14",
    todayKey: "2026-12-14",
    segments: [row],
  };
  const beforeNoon = audit({ ...input, now: new Date("2026-12-14T16:59:00.000Z") });
  const afterNoon = audit({ ...input, now: new Date("2026-12-14T17:01:00.000Z") });
  assert.equal(beforeNoon.slots[0]?.slotState, "DUE");
  assert.equal(afterNoon.slots[0]?.slotState, "OVERDUE");
  assert.equal(beforeNoon.slots[0]?.requirementKey, afterNoon.slots[0]?.requirementKey);
});

type SavedField = {
  valueSelections?: string[];
  fieldKey: string;
  fieldType: string;
  label: string;
  valueNumber: number | null;
  valueText: string | null;
  groupKey?: string;
  rowKey?: string;
  rowSequence?: number;
};

async function dishwasherReport(input: {
  original: SavedField[];
  recheck: SavedField[];
  uncertain?: boolean;
  pinned?: boolean;
}) {
  const seed = CATALOG_SEED_DEFINITIONS.find((row) => row.stableKey === "low_temp_chemical_dishwasher_log");
  assert.ok(seed);
  const attachment = {
    ...segment({ id: "dishwasher", effectiveFrom: new Date("2026-09-01") }),
    stableKey: "dishwasher-2C",
    localDisplayLabel: "Dishwasher",
    catalogStableKey: seed.stableKey,
    catalogDefinition: { ...seed, id: "dishwasher-form", status: "PUBLISHED" },
  };
  const rows: object[] = [];
  const empty = { findMany: async () => [] };
  const client = {
    facility: { findUnique: async () => ({ timezone: TZ }) },
    logAttachment: { findMany: async () => [attachment] },
    operationalEvidenceRecord: { findMany: async () => rows },
    operationalRecordWaiver: empty,
    placeNameChange: empty,
    unitSpace: { findMany: async () => [{ id: "2C", name: "Front Park" }] },
    departmentOperationalCycle: empty,
  } as unknown as Parameters<typeof loadAuditOperationalRecords>[0];
  const read = () => loadAuditOperationalRecords(client, {
    facilityId: "facility-1",
    departmentId: "dietary",
    fromDateKey: "2026-09-14",
    toDateKey: "2026-09-14",
    now: new Date("2026-09-16T17:00:00Z"),
  });
  const key = (await read()).slots[0]!.requirementKey;
  const original = {
    ...record(key),
    departmentId: "dietary",
    operationalDate: new Date("2026-09-14"),
    occurredAt: new Date("2026-09-14T15:57:00Z"),
    recordedAt: new Date("2026-09-14T16:04:00Z"),
    logAttachmentId: attachment.id,
    attachmentStableKey: attachment.stableKey,
    templateSnapshotJson: input.pinned === false ? null : {
      kind: "CANONICAL_LOG", snapshotSchemaVersion: 2, catalog: attachment.catalogDefinition,
    },
  };
  rows.push({
    ...original, values: input.original, outOfStandard: true,
    status: "COMPLETED_WITH_CORRECTIVE_ACTION", correctiveActionText: "Adjusted",
  }, {
    ...original, values: input.recheck, id: "recheck", followsRecordId: original.id,
    requirementKey: "followup|rec-2C|1", logRequirementKey: null,
    occurredAt: new Date("2026-09-14T16:15:00Z"), recordedAt: new Date("2026-09-14T16:16:00Z"),
  });
  if (input.uncertain) attachment.updatedAt = new Date("2026-09-15T16:00:00Z");
  return (await read()).slots;
}

const resultField = (valueText: string): SavedField => ({
  fieldKey: "result", label: "Result", fieldType: "PASS_NEEDS_ATTENTION", valueText, valueNumber: null,
});
const readingField = (valueNumber: number): SavedField => ({
  fieldKey: "sanitizer_concentration", label: "Concentration", fieldType: "NUMBER", valueNumber, valueText: null,
});

for (const uncertain of [false, true]) {
  test(`dishwasher reading and recheck survive field-key order, uncertain schedule = ${uncertain}`, async () => {
    const rows = await dishwasherReport({
      uncertain,
      // The database orders result before sanitizer_concentration.
      original: [resultField("NEEDS_ATTENTION"), readingField(32)],
      recheck: [resultField("PASS"), readingField(87)],
    });
    assert.equal(rows.length, 1);
    const first = rows[0]!;
    assert.equal(first.slotState, uncertain ? "UNAVAILABLE" : "COMPLETE_WITH_CORRECTIVE_ACTION");
    assert.deepEqual(first.scalarResponses?.map((row) => row.value), ["32", "Needs attention"]);
    const csv = auditRecordsToCsv(rows).split("\n")[1]!.split(",");
    assert.deepEqual(
      [first.record?.valueNumber, first.followUps[0]?.valueNumber, csv[11], csv[16]],
      [32, 87, "32", "87"],
    );
  });
}

test("a measured zero is valid without a snapshot and a repeating cell cannot replace it", async () => {
  const cell = { ...readingField(99), groupKey: "stations", rowKey: "row-1", rowSequence: 1 };
  const rows = await dishwasherReport({
    original: [cell, resultField("NEEDS_ATTENTION"), readingField(0)],
    recheck: [readingField(87), resultField("PASS")],
    pinned: false,
  });
  assert.deepEqual([rows[0]?.record?.valueNumber, rows[0]?.followUps[0]?.valueNumber], [0, 87]);
  assert.equal(rows[0]?.repeatResponses?.[0]?.value, "99");
});

test("a text-only answer remains visible", async () => {
  const rows = await dishwasherReport({ original: [resultField("NEEDS_ATTENTION")], recheck: [resultField("PASS")] });
  assert.equal(rows[0]?.record?.valueText, "NEEDS_ATTENTION");
});

for (const uncertain of [false, true]) {
  test(`a linked next-day recheck stays with its parent inside the range, uncertain = ${uncertain}`, () => {
    const attachment = segment({ id: "att-2C", effectiveFrom: new Date("2026-09-01") });
    const key = audit({ segments: [attachment] }).slots[0]!.requirementKey;
    const parent = record(key, {
      logAttachmentId: attachment.id, departmentId: "dietary", valueNumber: 45,
      outOfStandard: true, status: "COMPLETED_WITH_CORRECTIVE_ACTION",
    });
    const follow = record("followup|rec-2C|1", {
      id: "recheck", followsRecordId: parent.id, logRequirementKey: null,
      logAttachmentId: attachment.id, departmentId: "dietary", valueNumber: 36,
      operationalDateKey: "2026-09-15",
      occurredAt: "2026-09-15T04:01:00Z", recordedAt: "2026-09-15T04:03:00Z",
    });
    if (uncertain) attachment.updatedAt = new Date("2026-09-15T16:00:00Z");
    const input = { segments: [attachment], records: [parent, follow] };
    const rows = audit({ ...input, toDateKey: "2026-09-15" }).slots;
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.slotState, uncertain ? "UNAVAILABLE" : "COMPLETE_WITH_CORRECTIVE_ACTION");
    assert.equal(rows[1]?.slotState, "NOT_COMPLETE");
    assert.equal(rows[1]?.record, null);
    const csv = auditRecordsToCsv(rows).split("\n")[1]!.split(",");
    assert.deepEqual([rows[0]?.followUps.map((item) => item.valueNumber), csv[16]], [[36], "36"]);
    assert.deepEqual(audit({ ...input, records: [parent] }).slots[0]?.followUps, []);
  });
}

for (const uncertain of [false, true]) {
  test(`a failed recheck and its passing recheck stay on the original check, uncertain = ${uncertain}`, () => {
    const attachment = segment({ id: "att-2C", effectiveFrom: new Date("2026-09-01") });
    const key = audit({ segments: [attachment] }).slots[0]!.requirementKey;
    const original = record(key, {
      logAttachmentId: attachment.id, attachmentStableKey: attachment.stableKey, departmentId: "dietary",
      valueNumber: 55, outOfStandard: true, status: "COMPLETED_WITH_CORRECTIVE_ACTION",
    });
    const failed = record("followup|rec-2C|1", {
      id: "first", followsRecordId: original.id, logRequirementKey: null, logAttachmentId: attachment.id,
      valueNumber: 45, unit: "°F", outOfStandard: true, status: "COMPLETED_WITH_CORRECTIVE_ACTION",
      occurredAt: "2026-09-14T16:30:00Z", recordedAt: "2026-09-14T16:32:00Z",
    });
    const passed = record("followup|first|2", {
      id: "second", followsRecordId: failed.id, logRequirementKey: null, logAttachmentId: attachment.id,
      valueNumber: 36, unit: "°F", operationalDateKey: "2026-09-15",
      occurredAt: "2026-09-15T04:01:00Z", recordedAt: "2026-09-15T04:03:00Z",
    });
    if (uncertain) attachment.updatedAt = new Date("2026-09-15T16:00:00Z");
    const input = { segments: [attachment], records: [passed, failed, original, passed] };
    const rows = audit({ ...input, toDateKey: "2026-09-15" }).slots;
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.slotState, uncertain ? "UNAVAILABLE" : "COMPLETE_WITH_CORRECTIVE_ACTION");
    assert.equal(rows[0]?.record?.id, original.id);
    assert.deepEqual(rows[0]?.followUps.map((r) => [r.id, r.followsRecordId, r.outOfStandard, followUpReading(r)]), [
      ["first", original.id, true, "45 °F"], ["second", failed.id, false, "36 °F"],
    ]);
    assert.equal(rows[1]?.slotState, "NOT_COMPLETE");
    assert.equal(rows[1]?.record, null);
    assert.deepEqual(rows[1]?.followUps, []);
    const [header, recordLine] = auditRecordsToCsv(rows).split("\n");
    const column = (name: string) => recordLine!.split(",")[header!.split(",").indexOf(name)];
    assert.equal(column("followUp"), "45|36");
    assert.equal(column("followUpIds"), "first|second");
    assert.equal(column("followUpUnits"), "°F|°F");
    assert.deepEqual(audit(input).slots[0]?.followUps.map((r) => r.id), ["first"]);
  });
}

test("rechecks cannot bridge missing, out-of-scope, or mismatched links", () => {
  const original = record(audit().slots[0]!.requirementKey, { logAttachmentId: "att-2C" });
  const first = record("followup|rec-2C|1", {
    id: "first", followsRecordId: original.id, logRequirementKey: null, logAttachmentId: "att-2C",
  });
  const second = record("followup|first|2", {
    id: "second", followsRecordId: first.id, logRequirementKey: null, logAttachmentId: "att-2C",
  });
  for (const excluded of [
    { ...first, followsRecordId: "missing" },
    { ...first, operationalDateKey: "2026-09-15" },
    { ...first, departmentId: "evs" },
    { ...first, logAttachmentId: "att-2D" },
    { ...first, attachmentStableKey: "cooler-2D" },
    { ...first, spaceId: "2D" },
  ]) {
    assert.deepEqual(audit({ records: [original, excluded, second] }).slots[0]?.followUps, []);
  }
});

test("recheck lookup excludes dates outside the report, other departments and unrelated parents", () => {
  const parent = record(audit().slots[0]!.requirementKey, { departmentId: "dietary" });
  const follow = record("followup|rec-2C|1", {
    id: "valid", logRequirementKey: null, followsRecordId: parent.id, departmentId: "dietary",
  });
  const records = [
    parent,
    follow,
    { ...follow, id: "tomorrow", operationalDateKey: "2026-09-15" },
    { ...follow, id: "yesterday", operationalDateKey: "2026-09-13" },
    { ...follow, id: "other", departmentId: "evs" },
    { ...follow, id: "another-parent", followsRecordId: "rec-2D" },
  ];
  assert.deepEqual(audit({ records }).slots[0]?.followUps.map((row) => row.id), ["valid"]);
});

function slot(room: string, serviceDate: string): AuditRecordSlot {
  return {
    serviceDate,
    departmentId: "dietary",
    catalogStableKey: "cooler_temperature",
    catalogVersion: 1,
    definitionLabel: "Cooler",
    recordForm: "Reading",
    requirementSegmentId: `att-${room}`,
    attachmentStableKey: `cooler-${room}`,
    spaceId: room,
    assetId: null,
    unitId: null,
    cycleStableKey: null,
    windowStartLocal: "11:00",
    windowEndLocal: "12:00",
    requirementKey: `key-${room}`,
    slotState: "NOT_COMPLETE",
    placeLabel: room,
    placeLabelCertainty: "CURRENT_LABEL",
    record: null,
    followUps: [],
    corrections: [],
    waiver: null,
    waiverAllowed: true,
    source: "CANONICAL_RECORD",
  };
}

test("equipment scope uses the exact assignment and preserves its captured room after a move", () => {
  const machine = segment({
    id: "machine", effectiveFrom: new Date("2026-09-01"), targetKind: "ASSET", assetId: "a17", spaceId: null,
  });
  const input = { segments: [machine], assetLabels: new Map([["a17", "Washer · A17"]]) };
  const key = audit(input).slots[0]!.requirementKey;
  const rows = audit({
    ...input, records: [
      record(key, { logAttachmentId: machine.id, valueNumber: 0, unit: "ppm" }),
      record("followup|rec-2C|123", {
        id: "recheck", logAttachmentId: machine.id, followsRecordId: "rec-2C", valueNumber: 5, unit: "ppm",
      }),
    ],
  }).slots;
  assert.equal(rows[0]!.placeLabel, "Washer · A17 (current name) · Recorded at 2C Front Park");
  assert.equal(rows[0]!.followUps[0]?.unit, "ppm");
  assert.deepEqual(scopeAuditSlots(rows, "2C"), []);
  assert.deepEqual(scopeAuditSlots(rows, "2C", "a17"), []);
  assert.deepEqual(scopeAuditSlots(rows, null, "a17"), rows);
  assert.deepEqual(scopeAuditSlots(rows, null, "a19"), []);
  const link = recordExportSearchParams({
    departmentId: "dietary", definition: "washer", from: "2026-09-14", to: "2026-09-14", assetId: "a17",
  });
  assert.equal(link.get("assetId"), "a17");
  assert.equal(link.has("spaceId"), false);
  const csv = auditRecordsToCsv(rows);
  assert.match(csv, /,COMPLETE,0,/);
  assert.ok(csv.includes(key));
  assert.match(csv, /rec-2C,a17,ppm,,,recheck,ppm/);
  const quoted = audit({ ...input, records: [record(key, { valueNumber: null, valueText: 'Door, "checked"' })] });
  assert.ok(auditRecordsToCsv(quoted.slots).includes('"Door, ""checked"""'));
  assert.equal(audit(input).slots[0]?.placeLabel, "Washer · A17 (current name)");
});

test("wrong owner and wrong department cannot waive or satisfy a matching key", () => {
  const requirementKey = audit().slots[0]!.requirementKey;
  const waiver = {
    requirementKey, operationalDateKey: "2026-09-14", reason: "Unit closed", actorLabel: null,
    recordedAt: "2026-09-16T17:00:00Z", departmentId: "dietary", logAttachmentId: "att-2C",
  };
  for (const other of [{ departmentId: "outside" }, { logAttachmentId: "another" }]) {
    const rows = audit({ records: [record(requirementKey, other)], waivers: [{ ...waiver, ...other }] });
    assert.equal(rows.slots[0]?.slotState, "NOT_COMPLETE");
  }
  assert.equal(audit({ waivers: [{ ...waiver, logAttachmentId: null }] }).slots[0]?.slotState, "WAIVED");
  assert.equal(audit({ records: [record(requirementKey)], waivers: [waiver] }).slots[0]?.slotState, "COMPLETE");
});

test("waiver submission rereads an actual past, unfilled requirement before writing", async () => {
  const attachment = { ...segment({ id: "att-2C", effectiveFrom: new Date("2026-09-01") }), waiverAllowed: true };
  const empty = { findMany: async () => [] };
  let writes = 0;
  const client = {
    facility: { findUnique: async () => ({ timezone: TZ }) },
    logAttachment: { findFirst: async () => attachment, findMany: async () => [attachment] },
    operationalEvidenceRecord: { ...empty, findFirst: async () => null },
    operationalRecordWaiver: { ...empty, create: async () => { writes++; return { id: "w" }; } },
    placeNameChange: empty, unitSpace: empty, departmentOperationalCycle: empty,
  } as unknown as Parameters<typeof createOperationalRecordWaiver>[0];
  const input = {
    facilityId: "facility-1", departmentId: "dietary", logAttachmentId: attachment.id,
    reason: "Closed", operationalDateKey: "2026-09-14", recordedAt: new Date("2026-09-16T17:00:00Z"),
    requirementKey: audit({ segments: [attachment] }).slots[0]!.requirementKey, actorMaySubmit: true,
  };
  for (const invalid of [
    { requirementKey: "other" }, { operationalDateKey: "2026-09-13" }, { operationalDateKey: "2026-02-29" },
    { recordedAt: new Date("2026-09-14T16:00:00Z") }, { actorMaySubmit: false },
  ]) await assert.rejects(createOperationalRecordWaiver(client, { ...input, ...invalid }));
  assert.equal(writes, 0);
  assert.deepEqual(await createOperationalRecordWaiver(client, input), { id: "w" });
  assert.equal(writes, 1);
});

test("report rows retain repeated selections and separate answers with shared column keys", async () => {
  const cell = {
    fieldKey: "area", label: "Area", fieldType: "MULTI_SELECT", groupKey: "stations",
    rowKey: "first", rowSequence: 1, valueNumber: null, valueText: null, valueSelections: ["Bench", "Sink"],
  };
  const [slot] = await dishwasherReport({
    original: [{ ...cell, rowKey: "next", rowSequence: 2, valueSelections: ["Floor"] }, cell],
    recheck: [],
  });
  assert.deepEqual(slot?.repeatResponses?.map((row) => [row.row, row.value]), [
    ["first", "Bench, Sink"], ["next", "Floor"],
  ]);
});

test("repeated rechecks keep saved readings and column keys without creating another scheduled check", async () => {
  const cell = { ...readingField(0), groupKey: "basins", rowKey: "opaque-key", rowSequence: 1 };
  const slots = await dishwasherReport({
    original: [cell],
    recheck: [{ ...cell, valueNumber: 197, rowKey: "second", rowSequence: 2 }, { ...cell, valueNumber: 193 }],
  });
  assert.equal(slots.length, 1);
  assert.equal(slots[0]?.repeatResponses?.[0]?.fieldKey, "sanitizer_concentration");
  const follow = slots[0]!.followUps[0]!;
  assert.equal(follow.valueNumber, null);
  assert.match(followUpReading(follow), /basins 1 · Concentration: 193.*basins 2 · Concentration: 197/);
  assert.doesNotMatch(followUpReading(follow), /opaque-key/);
  assert.match(auditRecordsToCsv(slots), /basins 1 · Concentration: 193/);
});

test("text rechecks retain the saved decision instead of an empty reading", async () => {
  const slots = await dishwasherReport({ original: [resultField("NEEDS_ATTENTION")], recheck: [resultField("PASS")] });
  assert.match(followUpReading(slots[0]!.followUps[0]!), /Result: Pass/);
});
