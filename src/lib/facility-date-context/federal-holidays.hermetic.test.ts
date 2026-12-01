import assert from "node:assert/strict";
import test from "node:test";
import { federalHolidayReferenceById, federalHolidayReferencesForYear } from "./federal-holidays";

test("nationwide actual and federally observed dates keep linked, addressable identities", () => {
  const independence = federalHolidayReferencesForYear(2027).filter((ref) => ref.label === "Independence Day");
  assert.deepEqual(independence.map((ref) => [ref.kind, ref.serviceDate]), [
    ["actual", "2027-07-04"], ["observed", "2027-07-05"],
  ]);
  assert.equal(independence[0].relatedId, independence[1].id);
  assert.equal(independence[1].relatedId, independence[0].id);
  assert.equal(independence[0].classificationKey, independence[1].classificationKey);
  assert.deepEqual(federalHolidayReferenceById(independence[1].id), independence[1]);
});

test("a Saturday New Year's Day contributes its observed entry to the preceding civil year", () => {
  const observed = federalHolidayReferencesForYear(2027).find((ref) => ref.serviceDate === "2027-12-31");
  assert.ok(observed?.relatedId);
  assert.equal(observed.kind, "observed");
  const actual = federalHolidayReferenceById(observed.relatedId);
  assert.equal(actual?.serviceDate, "2028-01-01");
  assert.equal(actual?.relatedId, observed.id);
  assert.ok(!federalHolidayReferencesForYear(2028).some((ref) => ref.id === observed.id));
});

test("all eleven 2026 statutory dates agree with the nationwide reference and weekdays appear once", () => {
  const refs = federalHolidayReferencesForYear(2026);
  assert.deepEqual(refs.filter((ref) => ref.kind === "actual").map((ref) => ref.serviceDate), [
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-04",
    "2026-09-07", "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25",
  ]);
  assert.deepEqual(refs.filter((ref) => ref.kind === "observed").map((ref) => ref.serviceDate), ["2026-07-03"]);
  assert.equal(federalHolidayReferenceById("us-federal:thanksgiving:2026:observed"), null);
  assert.equal(federalHolidayReferenceById("unknown"), null);
  assert.deepEqual(federalHolidayReferencesForYear(2020), []);
});
