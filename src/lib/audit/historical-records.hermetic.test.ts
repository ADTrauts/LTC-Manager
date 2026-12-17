import assert from "node:assert/strict";
import test from "node:test";

import type { LogExpectationHistorySegment } from "@/lib/canonical-logs/expectation-history";

import {
  auditOperationalRecords,
  recordExportSearchParams,
  scopeAuditSlots,
  type AuditRecordFact,
  type AuditRecordSlot,
} from "./audit-records";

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
