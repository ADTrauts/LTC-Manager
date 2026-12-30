import assert from "node:assert/strict";
import test from "node:test";

import { presentSavedRecordFields } from "./load-run-log-record";
import { displayMeasurementFields, parseLogSubmissionSnapshot, readDisplaySnapshot } from "./snapshot";

const stableKey = "low_temp_chemical_dishwasher_log";
const field = {
  fieldKey: "sanitizer_concentration", label: "Sanitizer concentration / temperature",
  fieldType: "NUMBER", unitLabel: "ppm / °F", helpText: null,
  displaySequence: 1, isRequired: true, minNumber: 50, maxNumber: 200,
};
const reading = {
  ...field, valueNumber: 115, valueText: null, valueBoolean: null, valueSelections: [], outOfStandard: false,
};
const saved = (localDisplayLabel: string | null) => ({
  kind: "CANONICAL_LOG", snapshotSchemaVersion: 2, catalog: { stableKey, fields: [field] },
  attachment: { localDisplayLabel, localInstructions: "Always use ppm" },
});

test("Run, Log Book and correction use the declared unit and preserve the original snapshot", () => {
  const original = saved("Sanitizer concentration (ppm)");
  const [ppm] = displayMeasurementFields(stableKey, original.attachment.localDisplayLabel, [field]);
  assert.equal(ppm!.unitLabel, "ppm");
  assert.equal(ppm!.label, "Sanitizer concentration");
  const [record] = presentSavedRecordFields([reading], original);
  assert.equal(record!.displayValue, "115 ppm");
  assert.equal(record!.editor?.unitLabel, "ppm");
  assert.doesNotMatch(record!.rangeLabel!, /°F/);
  assert.equal(parseLogSubmissionSnapshot(original)?.catalog.fields[0]?.unitLabel, "ppm / °F");
});

test("Identical readings use the saved declaration, never the value or free-form notes", () => {
  assert.equal(presentSavedRecordFields([reading], saved("Final rinse temperature (°F)"))[0]?.displayValue, "115 °F");
  for (const label of [null, "Dishwasher", "Sanitizer concentration (ppm) / °F"]) {
    const projected = readDisplaySnapshot(saved(label))?.catalog.fields[0];
    assert.equal(projected?.unitLabel, null);
    assert.match(projected!.label, /unit unspecified/);
  }
});

test("Native typed fields, other forms and repeating columns retain their own unit", () => {
  const native = { ...field, unitLabel: "mg/L" };
  assert.equal(displayMeasurementFields(stableKey, "Sanitizer concentration (ppm)", [native])[0], native);
  assert.equal(displayMeasurementFields("another_form", "Sanitizer concentration (ppm)", [field])[0], field);
  const record = saved("Sanitizer concentration (ppm)");
  const snapshot = { ...record, catalog: { ...record.catalog, repeatingGroups: [
    { groupKey: "rinse", label: "Rinse", columns: [{ columnKey: field.fieldKey, unitLabel: "°F" }] },
  ] } };
  const values = [reading, { ...reading, groupKey: "rinse", rowKey: "one" }];
  assert.deepEqual(presentSavedRecordFields(values, snapshot).map(f => f.displayValue), ["115 ppm", "115 °F"]);
});
