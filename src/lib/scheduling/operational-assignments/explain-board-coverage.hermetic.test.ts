import assert from "node:assert/strict";
import test from "node:test";
import type { PlanningCoverageDay } from "../coverage-expectations/load-planning-day";
import type { ResolvedCoverageExpectation } from "../coverage-expectations/types";
import { buildDietaryCoverageSummary } from "./build-coverage-summary";
import { explainCoverageSlot } from "./explain-board-coverage";

const scope = { facilityId: "home", departmentId: "d" };
const date = "2026-12-28";
const snapshot = { ...scope, timezone: "America/New_York", loadedAt: "Dec 27, 2026, 8:30 PM EST" };
const plan = { ...scope, serviceDate: date, status: "CONFIRMED" as const };
const space = { id: "room", name: "Untrusted text", unitId: "unit", unit: null };
const need: ResolvedCoverageExpectation = {
  id: "item", roleKey: "SERVER", roleLabel: "Server", requiredCount: 2, spaceId: space.id, unitId: null,
  templateId: "template", templateVersion: 2, templateStableKey: "meals", templateStatus: "PUBLISHED",
  provenance: "EXPLICIT_LOCATION", effectiveFrom: date, effectiveTo: null, cycleStableKey: null,
  cycleLabel: null, detail: "Private note",
};
const day = {
  ...scope, serviceDateKey: date, timezone: snapshot.timezone, windows: new Map(), templates: [{}],
  locations: [{ space, expectations: [need], applicableCycles: [] }],
  isCalledOff: (id: string) => id === "called-off",
} as unknown as PlanningCoverageDay;
const assignment = {
  employeeId: "one", roleKey: "SERVER", status: "PLANNED", id: "a", coveredSpaceIds: ["room"],
  unitId: "unit", unitName: "Unit",
};
type Input = Parameters<typeof buildDietaryCoverageSummary>[1];
async function row(change: Partial<Input> = {}) {
  const result = await buildDietaryCoverageSummary({} as Parameters<typeof buildDietaryCoverageSummary>[0], {
    ...scope, serviceDateKey: date, planStatus: plan.status, assignments: [assignment], scheduledEmployeeIds: ["one", "two"],
    assignedEmployeeIds: ["one"], callOffEmployeeIds: [], day, boardExplanation: { snapshot, plan }, ...change,
  });
  return result.rows[0];
}

test("only the board opts in and the reason cannot change the count or expose names", async () => {
  const { explanation, ...original } = await row();
  assert.match(explanation ?? "", /short by 1/);
  assert.doesNotMatch(explanation ?? "", /Untrusted|Private/);
  assert.deepEqual(await row({ boardExplanation: undefined }), original);
  assert.equal((await row({ asOf: new Date() })).explanation, undefined);
});

test("pending, draft matches, gaps and covered needs follow the Assignment owner", async () => {
  assert.match((await row({ planStatus: null, boardExplanation: { snapshot, plan: null }, assignments: [] })).explanation ?? "", /pending/);
  assert.match((await row({ planStatus: "DRAFT", boardExplanation: { snapshot, plan: { ...plan, status: "DRAFT" } } })).explanation ?? "", /provisional/);
  const second = { ...assignment, status: "ACTIVE", id: "b", employeeId: "two" };
  for (const change of [{ employeeId: "one" }, { employeeId: "called-off" }, { roleKey: "COOK" },
    { coveredSpaceIds: ["sibling"] }, { status: "COMPLETED" }]) {
    const result = await row({ assignments: [assignment, { ...second, ...change }] });
    assert.equal(result.state, "AT_RISK");
    assert.equal(result.filledCount, 1);
    assert.match(result.explanation ?? "", /short by 1/);
  }
  assert.match((await row({ assignments: [] })).explanation ?? "", /scheduled shift alone/);
  assert.match((await row({ assignments: [assignment, second] })).explanation ?? "", /cannot confirm attendance/);
});

test("crossed days, plans, personnel and Departments leave the original row without a reason", async () => {
  for (const change of [
    { serviceDateKey: "2026-12-29" }, { departmentId: "other" }, { facilityId: "away" },
    { planStatus: "DRAFT" }, { assignments: [{ ...assignment, employeeId: null }] },
    { day: { ...day, timezone: "UTC" } }, { boardExplanation: { snapshot, plan: { ...plan, serviceDate: "2026-12-29" } } },
    { boardExplanation: { snapshot, plan: { ...plan, departmentId: "other" } } },
  ]) {
    const result = await row(change);
    assert.equal(result.explanation, undefined);
    assert.deepEqual(result, await row({ ...change, boardExplanation: undefined }));
  }
});

test("a full count with a risk flag has no proven cause here, and a wrong or unpublished target stays silent", () => {
  const slot = { expectation: need, filledCount: 1, state: "AT_RISK" as const, fillingAssignmentIds: ["a"] };
  assert.equal(explainCoverageSlot({ ...slot, filledCount: 2 }, space, plan.status), undefined);
  assert.equal(explainCoverageSlot(slot, { ...space, id: "other" }, plan.status), undefined);
  assert.equal(explainCoverageSlot({ ...slot, expectation: { ...need, templateStatus: "DRAFT" } }, space, plan.status), undefined);
  const unit = { ...slot, expectation: { ...need, spaceId: null, unitId: space.unitId } };
  assert.match(explainCoverageSlot(unit, space, "REOPENED") ?? "", /short by 1/);
  assert.equal(explainCoverageSlot(unit, { ...space, unitId: "other" }, plan.status), undefined);
});

test("a valid plan cannot carry a reason across viewer scopes or time zones", async () => {
  const original = await row({ boardExplanation: undefined });
  assert.match((await row()).explanation ?? "", /short by 1/);
  for (const change of [{ facilityId: "away" }, { departmentId: "other" }, { timezone: "UTC" }]) {
    assert.deepEqual(await row({ boardExplanation: { snapshot: { ...snapshot, ...change }, plan } }), original);
  }
});
