import { presentRecordForm } from "./record-engine";
import assert from "node:assert/strict";
import test from "node:test";

import {
  calculationCycleErrors,
  evaluateCalculations,
  formatRepeatDetail,
  materializeReusableStructure,
  parseCalculations,
  repeatLogBookSummary,
  validateRepeatSubmission,
  validateRepeatingGroupsForPublish,
  draftCalculations,
  REPEAT_COLUMN_TYPES,
  type RepeatCellInput,
  type RepeatRowInput,
  type CalculationDefinition,
  type RepeatingGroupDefinition,
} from "./template-structure";
import { buildCanonicalLogSubmissionSnapshot, parseLogSubmissionSnapshot } from "./snapshot";

const sanitizer: RepeatingGroupDefinition = {
  groupKey: "sanitizer_readings",
  label: "Sanitizer Readings",
  sectionKey: "dishwasher",
  minRows: 1,
  maxRows: 40,
  displaySequence: 1,
  columns: [
    { columnKey: "reading_time", label: "Time", fieldType: "TIME", isRequired: true, displaySequence: 1 },
    {
      columnKey: "sanitizer_ppm",
      label: "PPM",
      fieldType: "NUMBER",
      isRequired: true,
      displaySequence: 2,
      unitLabel: "ppm",
      minNumber: 150,
      maxNumber: 400,
      correctiveActionTrigger: true,
      correctiveActionRequired: true,
    },
    { columnKey: "notes", label: "Notes", fieldType: "SHORT_TEXT", isRequired: false, displaySequence: 3 },
  ],
};

const calculations: CalculationDefinition[] = [
  {
    calculationKey: "average_ppm",
    label: "Average PPM",
    unitLabel: "ppm",
    decimalPrecision: 1,
    expression: { op: "AVERAGE", groupKey: "sanitizer_readings", columnKey: "sanitizer_ppm" },
  },
  {
    calculationKey: "minimum_ppm",
    label: "Minimum PPM",
    unitLabel: "ppm",
    decimalPrecision: 1,
    expression: { op: "MIN", groupKey: "sanitizer_readings", columnKey: "sanitizer_ppm" },
  },
  {
    calculationKey: "reading_count",
    label: "Reading Count",
    decimalPrecision: 0,
    expression: { op: "COUNT", groupKey: "sanitizer_readings", columnKey: "sanitizer_ppm" },
  },
];

const rows = [
  { groupKey: "sanitizer_readings", rowKey: "row_ab12", rowSequence: 1, cells: [{ columnKey: "reading_time", valueText: "08:00" }, { columnKey: "sanitizer_ppm", valueNumber: 200 }] },
  { groupKey: "sanitizer_readings", rowKey: "row_cd34", rowSequence: 2, cells: [{ columnKey: "reading_time", valueText: "11:30" }, { columnKey: "sanitizer_ppm", valueNumber: 100 }] },
  { groupKey: "sanitizer_readings", rowKey: "row_ef56", rowSequence: 3, cells: [{ columnKey: "reading_time", valueText: "14:45" }, { columnKey: "sanitizer_ppm", valueNumber: 200 }] },
];

test("sanitizer readings keep stable rows and roll the middle reading out of standard", () => {
  const result = validateRepeatSubmission({ groups: [sanitizer], rows });
  assert.equal(result.errors.length, 0);
  assert.equal(result.rows.length, 3);
  assert.deepEqual(result.rows.map((row) => row.rowKey), ["row_ab12", "row_cd34", "row_ef56"]);
  assert.equal(result.outOfStandard, true);
  assert.equal(result.correctiveActionRequired, true);
  assert.match(result.reasons[0] ?? "", /row 2/);
  assert.match(result.reasons[0] ?? "", /100/);
  assert.match(formatRepeatDetail(result)[1] ?? "", /Out of standard/);
  assert.equal(repeatLogBookSummary({ rowCount: 3, exceptionCount: 1 }), "3 readings · 1 exception");
});

test("repeat validation rejects missing required columns, unknown structure, and too many rows", () => {
  const missing = validateRepeatSubmission({
    groups: [sanitizer],
    rows: [{ groupKey: "sanitizer_readings", rowKey: "row_aa", rowSequence: 1, cells: [{ columnKey: "notes", valueText: "only notes" }] }],
  });
  assert.ok(missing.errors.some((error) => error.includes("Time")));
  const unknown = validateRepeatSubmission({
    groups: [sanitizer],
    rows: [{ groupKey: "other", rowKey: "row_aa", rowSequence: 1, cells: [{ columnKey: "nope", valueNumber: 1 }] }],
  });
  assert.ok(unknown.errors.some((error) => error.includes("Unknown")));
  const limited = validateRepeatSubmission({
    groups: [{ ...sanitizer, maxRows: 1 }],
    rows,
  });
  assert.ok(limited.errors.some((error) => error.includes("at most")));
  assert.ok(validateRepeatingGroupsForPublish([{ ...sanitizer, maxRows: 80 }]).length > 0);
});

test("calculations round 200, 100, and 200 to 166.7, 100, and 3", () => {
  const results = evaluateCalculations({ calculations, rows });
  assert.equal(results.find((row) => row.calculationKey === "average_ppm")?.value, 166.7);
  assert.equal(results.find((row) => row.calculationKey === "minimum_ppm")?.value, 100);
  assert.equal(results.find((row) => row.calculationKey === "reading_count")?.value, 3);
  assert.equal(results[0]?.display, "166.7 ppm");
});

test("scalar arithmetic, aggregates, and divide by zero stay deterministic", () => {
  const scalar = evaluateCalculations({
    calculations: [
      {
        calculationKey: "total",
        label: "Total",
        decimalPrecision: 2,
        expression: { op: "MULTIPLY", left: { op: "FIELD", fieldKey: "quantity" }, right: { op: "LITERAL", value: 2.5 } },
      },
      {
        calculationKey: "ratio",
        label: "Ratio",
        decimalPrecision: 1,
        expression: { op: "DIVIDE", left: { op: "LITERAL", value: 10 }, right: { op: "LITERAL", value: 0 } },
      },
    ],
    scalars: new Map([["quantity", 4]]),
    rows: [],
  });
  assert.equal(scalar[0]?.value, 10);
  assert.equal(scalar[1]?.value, null);
  assert.equal(scalar[1]?.display, "—");
  const aggregates = evaluateCalculations({
    calculations: (["SUM", "MAX"] as const).map((op) => ({
      calculationKey: op.toLowerCase(),
      label: op,
      decimalPrecision: 0,
      expression: { op, groupKey: "sanitizer_readings", columnKey: "sanitizer_ppm" },
    })),
    rows,
  });
  assert.equal(aggregates[0]?.value, 500);
  assert.equal(aggregates[1]?.value, 200);
});

test("publication rejects circular calculations and a renamed label does not change the key", () => {
  const cycle = calculationCycleErrors([
    {
      calculationKey: "a",
      label: "A",
      expression: { op: "ADD", left: { op: "FIELD", fieldKey: "calc:b" }, right: { op: "LITERAL", value: 1 } },
    },
    {
      calculationKey: "b",
      label: "B",
      expression: { op: "ADD", left: { op: "FIELD", fieldKey: "calc:a" }, right: { op: "LITERAL", value: 1 } },
    },
  ]);
  assert.ok(cycle.length > 0);
  const renamed = { ...calculations[0]!, label: "Mean concentration" };
  const value = evaluateCalculations({ calculations: [renamed], rows })[0];
  assert.equal(value?.calculationKey, "average_ppm");
  assert.equal(value?.value, 166.7);
});

test("a published snapshot keeps V1 structure after the live definition changes", () => {
  const snapshot = buildCanonicalLogSubmissionSnapshot({
    catalog: {
      id: "cat",
      stableKey: "sanitizer_reading_log",
      version: 1,
      name: "Sanitizer Reading Log — Certification",
      description: null,
      instructions: null,
      purposeType: "LOG",
      category: "SANITATION",
      recommendedCadence: null,
      sections: [{ sectionKey: "dishwasher", label: "Dishwasher", displaySequence: 1 }],
      fields: [],
      rules: [],
      repeatingGroups: [sanitizer],
      calculations,
    },
    attachment: {
      id: "att",
      stableKey: "att",
      departmentId: "dept",
      status: "ACTIVE",
      localDisplayLabel: null,
      localInstructions: null,
      timingMode: "AD_HOC",
      targetKind: "DEPARTMENT",
      target: { kind: "DEPARTMENT", departmentId: "dep" },
      cycleStableKeys: [],
      dailyWindows: [],
      calendar: { cadence: null, daysOfWeek: [], dayOfMonth: null, dueTimeLocal: null },
      allowAdHoc: true,
    },
    timingContext: {
      scheduleKind: "AD_HOC",
      cycleStableKey: null,
      cycleLabel: null,
      windowStartLocal: null,
      windowEndLocal: null,
      windowOrdinal: null,
    },
  });
  const pinned = parseLogSubmissionSnapshot(snapshot);
  assert.equal(pinned?.catalog.repeatingGroups?.[0]?.columns[1]?.maxNumber, 400);
  const v2 = { ...sanitizer, columns: sanitizer.columns.map((column) => column.columnKey === "sanitizer_ppm" ? { ...column, minNumber: 200 } : column) };
  assert.equal(pinned?.catalog.repeatingGroups?.[0]?.columns[1]?.minNumber, 150);
  assert.equal(v2.columns[1]?.minNumber, 200);
  const historical = evaluateCalculations({ calculations: parseCalculations(pinned?.catalog.calculations ?? []), rows });
  assert.equal(historical[0]?.value, 166.7);
});

test("inserting a reusable section copies structure and later component edits do not change the copy", () => {
  const component = {
    sections: [{ sectionKey: "supervisor_verification", label: "Supervisor Verification", displaySequence: 1 }],
    fields: [
      { fieldKey: "supervisor_notes", label: "Supervisor Notes", fieldType: "LONG_TEXT" },
      { fieldKey: "supervisor_attestation", label: "Attestation", fieldType: "ATTESTATION" },
      { fieldKey: "supervisor_signature", label: "Signature", fieldType: "SIGNATURE" },
    ],
    rules: [{ sourceFieldKey: "supervisor_attestation", actions: [{ targetFieldKey: "supervisor_notes" }] }],
  };
  const first = materializeReusableStructure({
    componentStableKey: "supervisor_verification",
    componentVersion: 1,
    structure: component,
    existingFieldKeys: ["supervisor_notes"],
    existingSectionKeys: [],
  });
  assert.equal(first.fields?.[0]?.fieldKey, "supervisor_notes_2");
  assert.equal(first.rules?.[0]?.sourceFieldKey, "supervisor_attestation");
  assert.equal(first.sections?.[0]?.sourceComponentVersion, 1);
  const second = materializeReusableStructure({
    componentStableKey: "supervisor_verification",
    componentVersion: 1,
    structure: component,
    existingFieldKeys: first.fields?.map((field) => field.fieldKey) ?? [],
    existingSectionKeys: ["supervisor_verification"],
  });
  assert.notEqual(second.sections?.[0]?.sectionKey, first.sections?.[0]?.sectionKey);
  component.fields.push({ fieldKey: "supervisor_title", label: "Title", fieldType: "SHORT_TEXT" });
  assert.equal(first.fields?.length, 3);
  assert.equal(first.sections?.[0]?.sourceComponentStableKey, "supervisor_verification");
});

test("acknowledgement is the answer type across timing modes and optional notes", () => {
  for (const timingMode of ["AD_HOC", "DAILY_WINDOWS", "OPERATIONAL_CYCLE", "CALENDAR"] as const) {
    assert.equal(presentRecordForm({ purposeType: "LOG", timingMode, fieldTypes: ["OPTIONAL_COMMENT", "ATTESTATION"] }), "ACKNOWLEDGEMENT");
  }
  assert.equal(presentRecordForm({ purposeType: "LOG", fieldTypes: ["ATTESTATION", "TEMPERATURE"] }), "READING");
  assert.equal(presentRecordForm({ purposeType: "LOG", fieldTypes: ["OPTIONAL_COMMENT"] }), "READING");
});

test("a mixed row supports every published answer type and preserves false, zero and N/A", () => {
  const examples: Record<string, Omit<RepeatCellInput, "columnKey">> = {
    TEMPERATURE: { valueNumber: -2 }, NUMBER: { valueNumber: 0 }, YES_NO: { valueBoolean: false },
    PASS_NEEDS_ATTENTION: { valueText: "PASS" }, COMPLIANCE: { valueText: "NOT_APPLICABLE" },
    SHORT_TEXT: { valueText: " Cart 2 " }, LONG_TEXT: { valueText: "Inspected seals" },
    OPTIONAL_COMMENT: {}, SINGLE_SELECT: { valueText: "Left" }, MULTI_SELECT: { valueSelections: ["Left", "Right"] },
    DATE: { valueText: "2028-02-29" }, TIME: { valueText: "00:00" },
  };
  assert.deepEqual(new Set(Object.keys(examples)), REPEAT_COLUMN_TYPES);
  const group = {
    ...sanitizer, groupKey: "checks", label: "Checks",
    columns: Object.keys(examples).map((key, index) => ({
      columnKey: key, label: key, fieldType: key, displaySequence: index + 1,
      isRequired: true, allowedSelections: ["Left", "Right"],
    })),
  };
  const run = (replace = examples) => validateRepeatSubmission({
    groups: [group],
    rows: [{ groupKey: "checks", rowKey: "cart", rowSequence: 1,
      cells: Object.entries({ ...examples, ...replace }).map(([columnKey, answer]) => ({ columnKey, ...answer })) }],
  });
  const result = run();
  assert.deepEqual(result.errors, []);
  assert.equal(result.outOfStandard, false);
  const byKey = new Map(result.rows[0]!.cells.map((cell) => [cell.columnKey, cell]));
  assert.equal(byKey.get("NUMBER")?.valueNumber, 0);
  assert.equal(byKey.get("YES_NO")?.valueBoolean, false);
  assert.equal(byKey.get("SHORT_TEXT")?.valueText, "Cart 2");
  assert.deepEqual(byKey.get("MULTI_SELECT")?.valueSelections, ["Left", "Right"]);
  for (const [key, answer] of Object.entries({
    DATE: { valueText: "2026-02-29" }, TIME: { valueText: "24:01" }, NUMBER: { valueNumber: Infinity },
    TEMPERATURE: { valueText: "3" }, PASS_NEEDS_ATTENTION: { valueText: "NO" },
    COMPLIANCE: { valueText: "NA" }, SHORT_TEXT: { valueText: "  " }, LONG_TEXT: { valueBoolean: true },
    OPTIONAL_COMMENT: { valueNumber: 5 }, YES_NO: { valueBoolean: false, valueText: "Yes" },
    MULTI_SELECT: { valueSelections: ["Left", "Left"] }, SINGLE_SELECT: { valueText: "Rear" },
  })) {
    const bad = run({ [key]: answer });
    assert.deepEqual(bad.issues.map((issue) => [issue.rowKey, issue.columnKey]), [["cart", key]]);
  }
});

test("repeated choices respect the action policy independently of row order", () => {
  for (const [fieldType, answer] of [
    ["YES_NO", { valueBoolean: false }], ["PASS_NEEDS_ATTENTION", { valueText: "NEEDS_ATTENTION" }],
    ["COMPLIANCE", { valueText: "NON_COMPLIANT" }],
  ] as const) {
    for (const required of [false, true]) {
      const group = { ...sanitizer, columns: [{
        fieldType, columnKey: "result", label: "Result", displaySequence: 1,
        correctiveActionTrigger: true, correctiveActionRequired: required,
      }] };
      const result = validateRepeatSubmission({
        groups: [group], rows: [{ ...rows[0]!, rowKey: "asset", cells: [{ columnKey: "result", ...answer }] }],
      });
      assert.deepEqual(result.errors, []);
      assert.equal(result.outOfStandard, true);
      assert.equal(result.correctiveActionRequired, required);
      assert.match(result.reasons[0]!, /row 1.*Result/);
    }
  }
});

test("row keys and positions are scoped to the group and ambiguous input is rejected", () => {
  const first = rows[0]!;
  const second = rows[1]!;
  const other = { ...sanitizer, groupKey: "station" };
  const good = validateRepeatSubmission({ groups: [sanitizer, other],
    rows: [second, { ...first, groupKey: "station" }, first] });
  assert.deepEqual(good.errors, []);
  assert.equal(good.rows[0]?.rowKey, first.rowKey);
  assert.equal(good.rows[2]?.groupKey, "station");
  for (const invalid of [
    { ...second, rowKey: first.rowKey }, { ...second, rowSequence: first.rowSequence },
    { ...second, rowKey: " " }, { ...second, rowSequence: 1.5 }, { ...second, rowSequence: 0 },
    { ...second, cells: [...second.cells, second.cells[0]] }, { ...second, cells: [null] },
    { ...second, cells: null }, null,
  ]) {
    const result = validateRepeatSubmission({ groups: [sanitizer], rows: [first, invalid as RepeatRowInput] });
    assert.ok(result.errors.length > 0);
  }
  const group = { ...sanitizer, columns: sanitizer.columns.map((c) => ({ ...c, isRequired: false })) };
  const repeat = validateRepeatSubmission({ groups: [group], rows: [{ ...first, cells: [] }] });
  assert.ok(repeat.errors.length);
  assert.deepEqual(draftCalculations({ calculations, repeat, visibleKeys: new Set(), values: [] }), []);
});

test("invalid groups, columns, limits and choices cannot be published", () => {
  for (const group of [
    { ...sanitizer, minRows: 0.5 }, { ...sanitizer, maxRows: 0 }, { ...sanitizer, columns: [] },
    { ...sanitizer, columns: [null] }, { ...sanitizer, columns: [{ ...sanitizer.columns[1], minNumber: 500 }] },
    { ...sanitizer, columns: [{ ...sanitizer.columns[0], fieldType: "MULTI_SELECT", allowedSelections: ["A", "A"] }] },
  ]) assert.ok(validateRepeatingGroupsForPublish([group as RepeatingGroupDefinition]).length);
});
