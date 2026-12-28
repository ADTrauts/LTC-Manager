import assert from "node:assert/strict";
import test from "node:test";
import type { FacilitySession } from "@/lib/auth";
import { loadCloseoutSnapshot } from "./closeout-snapshot";
import { explainCloseout } from "./explain-closeout";
import { closeoutMissingLabels, validateWorkOrderCloseout } from "./work-order-closeout-gate";

const form = { repairId: "a", departmentId: "d", status: "ASSIGNED", completed: false, canExecute: true, canSupervise: true } as const;
const snapshot = { repairId: "a", departmentId: "d", status: "ASSIGNED", loadedAt: "8:00 AM EST" };

test("reasons follow the live form and saved rows without copying Record labels or work notes", () => {
  const input = {
    workPerformed: "  AB  ", laborEntryCount: 0, hasAsset: true, assetConditionReview: null,
    requirements: [
      { status: "PENDING", templateName: "Private label" },
      { status: "WAIVED", templateName: "Other" },
    ],
  };
  const blocked = validateWorkOrderCloseout(input);
  assert.deepEqual(closeoutMissingLabels(blocked), ["Work performed", "Labor time", "Private label", "Asset condition review"]);
  const answer = explainCloseout(form, snapshot, blocked.missing, false);
  assert.equal(answer?.reasons.length, 4);
  assert.doesNotMatch(JSON.stringify(answer), /Private|Other|AB/);
  const edited = { ...input, workPerformed: "Private note", assetConditionReview: "NO_CHANGE" as const };
  const current = validateWorkOrderCloseout(edited);
  assert.deepEqual(current.missing, ["LABOR", "REQUIRED_RECORD"]);
  assert.doesNotMatch(JSON.stringify(explainCloseout(form, snapshot, current.missing, false)), /Private|Asset|characters/);
  for (const status of ["SATISFIED", "WAIVED"]) {
    const done = validateWorkOrderCloseout({ ...edited, laborEntryCount: 1, requirements: [{ status }] });
    assert.equal(explainCloseout(form, snapshot, done.missing, false), undefined);
  }
});

test("no stale, unauthorized or in-flight closeout explanation", () => {
  for (const change of [{ repairId: "b" }, { departmentId: "x" }, { status: "ON_HOLD" },
    { completed: true }, { canExecute: false }, { canSupervise: false }] as const) {
    assert.equal(explainCloseout({ ...form, ...change }, snapshot, ["LABOR"], false), undefined);
  }
  assert.equal(explainCloseout(form, undefined, ["LABOR"], false), undefined);
  assert.equal(explainCloseout(form, snapshot, ["LABOR"], true), undefined);
});

test("a matching snapshot cannot reopen a terminal Work Order", () => {
  for (const status of ["CANCELLED", "COMPLETED"] as const) {
    assert.equal(explainCloseout({ ...form, status }, { ...snapshot, status }, ["LABOR"], false), undefined);
  }
});

test("only an open order with real responsibility, matching viewer and management authority qualifies", async () => {
  const order = { id: "a", responsibleDepartmentId: "d", completedAt: null, status: "ASSIGNED", unit: { facilityId: "f" } };
  const session = { facilityId: "f" } as FacilitySession;
  const context = { viewerDepartmentIds: ["d"], repairId: "a", timezone: "UTC", now: new Date() };
  const read = async () => ({ facilityId: "f", departmentId: "d", loadedAt: snapshot.loadedAt, timezone: "UTC" });
  const allowed = async (id: string) => id === "d";
  assert.deepEqual(await loadCloseoutSnapshot(session, order, context, allowed, read), snapshot);
  for (const patch of [{ unit: { facilityId: "other" } }, { id: "b" }, { responsibleDepartmentId: null },
    { responsibleDepartmentId: "other" }, { completedAt: new Date() }, { status: "COMPLETED" }, { status: "CANCELLED" }]) {
    assert.equal(await loadCloseoutSnapshot(session, { ...order, ...patch }, context, async () => true, read), undefined);
  }
  assert.equal(await loadCloseoutSnapshot(session, order, context, async () => false, read), undefined);
  assert.equal(await loadCloseoutSnapshot(session, order, context, async () => { throw Error("denied"); }, read), undefined);
  assert.equal(await loadCloseoutSnapshot(session, order, context, allowed, async () => undefined), undefined);
});

test("explaining a blocked closeout leaves the form and the gate's decision intact", () => {
  const input = { workPerformed: "Repair done", laborEntryCount: 0, hasAsset: false,
    assetConditionReview: null, requirements: [{ status: "PENDING", templateName: "Private label" }] };
  const gate = validateWorkOrderCloseout(input);
  const before = structuredClone({ form, snapshot, gate });
  const answer = explainCloseout(form, snapshot, gate.missing, false);
  assert.ok(answer);
  assert.deepEqual(Object.keys(answer).sort(), ["loadedAt", "reasons"]);
  assert.equal(answer.loadedAt, snapshot.loadedAt);
  assert.equal(answer.reasons.length, 2);
  assert.deepEqual({ form, snapshot, gate }, before);
  assert.deepEqual(gate.missing, ["LABOR", "REQUIRED_RECORD"]);
});
