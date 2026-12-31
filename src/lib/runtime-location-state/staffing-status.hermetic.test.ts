import assert from "node:assert/strict";
import test from "node:test";

import { readStaffingBatch } from "./prefetch";
import { staffingCaution, staffingCautionForRooms } from "./staffing-status";
import type { RuntimeCoverageSlot, RuntimeLocationState } from "./types";

test("a staffing read failure discards the batch on display boards and propagates everywhere else", async () => {
  const failure = new Error("staffing unavailable");
  const partial = () => Promise.all([Promise.resolve(["assigned"]), Promise.reject(failure)]);
  await assert.rejects(readStaffingBatch(partial(), "required"), error => error === failure);
  assert.equal(await readStaffingBatch(partial(), "display"), null);
  const empty = [[], [], [], []];
  assert.equal(await readStaffingBatch(Promise.resolve(empty), "display"), empty);
});

test("a missing plan or unknown staffing in any room survives grouping in either order", () => {
  const room = (availability: RuntimeLocationState["coverage"]["availability"],
    planLifecycle: RuntimeLocationState["coverage"]["planLifecycle"] = null) => ({
    coverage: { availability, planLifecycle, slots: [] },
  });
  const known = [room("not_applicable"), room("evaluated", "RUNTIME_VISIBLE")];
  assert.equal(staffingCautionForRooms([]), null);
  assert.equal(staffingCautionForRooms(known), null);
  assert.equal(staffingCautionForRooms([room("evaluated")]), "Staffing unavailable");
  const mixed = [...known, room("evaluated", "DRAFT"), room("evaluated", "MISSING")];
  assert.equal(staffingCautionForRooms(mixed), "No staffing plan");
  mixed.push(room("unavailable"));
  assert.equal(staffingCautionForRooms(mixed), "Staffing unavailable");
  assert.equal(staffingCautionForRooms(mixed.reverse()), "Staffing unavailable");
});

test("a draft or unconfirmed slot calls for caution while a known shortage keeps its own status", () => {
  const slot = (state: RuntimeCoverageSlot["state"]): RuntimeCoverageSlot => ({
    expectationId: "server", templateStableKey: "breakfast", templateVersion: 1,
    roleKey: "SERVER", roleLabel: "Server", requiredCount: 2, filledCount: 1,
    state, cycleStableKey: "breakfast", assignmentIds: [], assignmentRefs: [],
  });
  for (const state of ["NOT_YET_ASSIGNED", "NOT_CONFIRMED", "AT_RISK", "UNCOVERED", "COVERED"] as const) {
    assert.equal(staffingCaution({ availability: "evaluated", planLifecycle: "RUNTIME_VISIBLE", slots: [slot(state)] }),
      state === "NOT_YET_ASSIGNED" || state === "NOT_CONFIRMED" ? "Staffing unconfirmed" : null);
  }
  assert.equal(staffingCaution({ availability: "evaluated", planLifecycle: "DRAFT", slots: [] }), "Staffing unconfirmed");
});
