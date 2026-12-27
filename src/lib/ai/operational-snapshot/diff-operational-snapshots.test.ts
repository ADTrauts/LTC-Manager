import assert from "node:assert/strict";
import test from "node:test";

import { diffOperationalSnapshots } from "@/lib/ai/operational-snapshot/diff-operational-snapshots";
import { enforceSnapshotSize, hashOperationalSnapshot, sanitizeOperationalSnapshot } from "@/lib/ai/operational-snapshot/sanitize-snapshot";
import type { OperationalSnapshot } from "@/lib/ai/operational-snapshot/types";
import { unitWorkspacePath } from "@/lib/ai/operational-snapshot/source-paths";

function baseSnapshot(overrides: Partial<OperationalSnapshot> = {}): OperationalSnapshot {
  return {
    generatedAt: "2026-07-13T14:00:00.000Z",
    facilityLocalTime: "2026-07-13 10:00",
    timezone: "America/New_York",
    serviceDate: "2026-07-13",
    activeDepartment: "DIETARY",
    activeOperation: {
      label: "Lunch preparation",
      phase: "Preparation",
      scheduledTime: "11:30",
      source: "published_cycle",
    },
    readiness: { ready: 4, inProgress: 0, needsAttention: 1 },
    priorityLocations: [
      {
        unitId: "u1",
        name: "2A MLK",
        state: "needs_attention",
        primaryReason: "No server assigned for lunch",
        signals: ["no staffing assigned"],
        sourcePath: unitWorkspacePath("u1"),
      },
    ],
    staffing: { gaps: 1, thinCoverage: 0, openCallDowns: 0 },
    issues: { urgent: 0, high: 1, inProgress: 0, supplyShorts: 0 },
    inspections: { overdue: 0, dueNow: 1, openFindings: 1 },
    handoffs: [
      {
        type: "coverage_gap",
        location: "2A MLK",
        summary: "Coverage gap at 2A MLK",
        sourcePath: "/today/coverage",
      },
    ],
    allowedSourcePaths: [unitWorkspacePath("u1"), "/today/coverage", "/repairs", "/staffing"],
    ...overrides,
  };
}

test("diff with no baseline reports baselineAvailable false and no invented changes", () => {
  const current = baseSnapshot();
  const diff = diffOperationalSnapshots({
    current,
    baseline: null,
    currentHash: hashOperationalSnapshot(current),
  });
  assert.equal(diff.baselineAvailable, false);
  assert.equal(diff.items.length, 0);
});

test("only matched locations establish readiness transitions", () => {
  const baseline = baseSnapshot({
    generatedAt: "2026-07-13T10:00:00.000Z",
    priorityLocations: [
      {
        unitId: "u2",
        name: "West Servery",
        state: "ready",
        primaryReason: "Ready for lunch",
        signals: [],
        sourcePath: unitWorkspacePath("u2"),
      },
      {
        unitId: "u1",
        name: "2A MLK",
        state: "needs_attention",
        primaryReason: "No server assigned",
        signals: [],
        sourcePath: unitWorkspacePath("u1"),
      },
    ],
  });
  const current = baseSnapshot({
    priorityLocations: [
      {
        unitId: "u2",
        name: "West Servery",
        state: "needs_attention",
        primaryReason: "Failed log",
        signals: ["1 failed logs"],
        sourcePath: unitWorkspacePath("u2"),
      },
    ],
  });
  const diff = diffOperationalSnapshots({
    current,
    baseline,
    currentHash: "c",
    baselineHash: "b",
  });
  assert.ok(diff.items.some((i) => /West Servery.*Needs Attention/i.test(i.text)));
  assert.ok(!diff.items.some((i) => i.text.includes("2A MLK")));
  assert.equal(diff.readinessMoves.toNeedsAttention >= 1, true);
  assert.equal(diff.readinessMoves.toReady, 0);

  const ready = baseSnapshot({
    priorityLocations: [{ ...baseline.priorityLocations[1]!, state: "ready" }],
  });
  const verified = diffOperationalSnapshots({ current: ready, baseline, currentHash: "ready" });
  assert.equal(verified.readinessMoves.toReady, 1);
  assert.ok(verified.items.some((i) => i.direction === "improved" && /to Ready/.test(i.text)));
});

test("count changes do not establish individual resolutions", () => {
  const baseline = baseSnapshot({
    staffing: { gaps: 0, thinCoverage: 0, openCallDowns: 1 },
    issues: { urgent: 0, high: 0, inProgress: 0, supplyShorts: 0 },
    inspections: { overdue: 0, dueNow: 0, openFindings: 1 },
  });
  const current = baseSnapshot({
    staffing: { gaps: 1, thinCoverage: 0, openCallDowns: 0 },
    issues: { urgent: 1, high: 0, inProgress: 1, supplyShorts: 1 },
    inspections: { overdue: 1, dueNow: 0, openFindings: 0 },
  });
  const diff = diffOperationalSnapshots({
    current,
    baseline,
    currentHash: "c",
    baselineHash: "b",
  });
  assert.ok(diff.items.some((i) => /coverage gap/i.test(i.text) && i.direction === "new"));
  assert.ok(diff.items.some((i) => /call-off/i.test(i.text) && i.direction === "decreased"));
  assert.ok(diff.items.some((i) => /urgent\/high/i.test(i.text)));
  assert.ok(diff.items.some((i) => /supply shortage/i.test(i.text)));
  assert.ok(diff.items.some((i) => /overdue inspection/i.test(i.text) && i.direction === "new"));
  assert.ok(diff.items.some((i) => /open inspection finding/i.test(i.text) && i.direction === "decreased"));
});

test("only current handoff details appear and ordering is deterministic", () => {
  const baseline = baseSnapshot({
    allowedSourcePaths: ["/repairs/1"],
    handoffs: [
      {
        type: "open_repair",
        location: "Kitchen",
        summary: "Dishwasher open",
        sourcePath: "/repairs/1",
      },
    ],
  });
  const current = baseSnapshot({
    handoffs: [
      {
        type: "coverage_gap",
        location: "2A MLK",
        summary: "Coverage gap at 2A MLK",
        sourcePath: "/today/coverage",
      },
    ],
  });
  const a = diffOperationalSnapshots({ current, baseline, currentHash: "c", baselineHash: "b" });
  const b = diffOperationalSnapshots({ current, baseline, currentHash: "c", baselineHash: "b" });
  assert.deepEqual(
    a.items.map((i) => i.sortKey),
    b.items.map((i) => i.sortKey),
  );
  assert.ok(a.items.some((i) => i.direction === "new" && /Coverage gap/i.test(i.text)));
  assert.doesNotMatch(JSON.stringify(a), /Dishwasher|resolved|repairs\/1/i);
});

test("diff output does not include PII-shaped fields", () => {
  const baseline = baseSnapshot();
  const current = baseSnapshot({
    staffing: { gaps: 2, thinCoverage: 0, openCallDowns: 1 },
  });
  const diff = diffOperationalSnapshots({
    current,
    baseline,
    currentHash: "c",
    baselineHash: "b",
  });
  const json = JSON.stringify(diff);
  assert.doesNotMatch(json, /employeeName|email|@example\.com/i);
});

test("a seventh call-off displaces an open item, even when all seven still exist", () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({
    type: "call_down", location: `Room ${i}`, summary: `Call-off ${i}`, sourcePath: "/staffing",
  }));
  const baseline = sanitizeOperationalSnapshot(baseSnapshot({ handoffs: rows.slice(1) }));
  const current = sanitizeOperationalSnapshot(baseSnapshot({ handoffs: rows }));
  assert.equal(baseline.handoffs.length, 6);
  assert.equal(current.handoffs.length, 6);
  const three = enforceSnapshotSize(current, JSON.stringify(current).length - 1);
  const none = enforceSnapshotSize(current, 1);
  assert.deepEqual([three.handoffs.length, none.handoffs.length], [3, 0]);
  for (const sample of [current, three, none]) {
    const diff = diffOperationalSnapshots({ current: sample, baseline, currentHash: "sample" });
    assert.doesNotMatch(JSON.stringify(diff), /resolved|improved|Call-off 6/i);
  }
});

test("lists can lose a row at the same address without establishing a resolution", () => {
  const current = baseSnapshot();
  const baseline = baseSnapshot({ handoffs: [
    ...current.handoffs, { ...current.handoffs[0]!, summary: "Other handoff" },
  ] });
  assert.deepEqual(diffOperationalSnapshots({ current, baseline, currentHash: "a" }).items, []);
});

test("different days and Departments cannot supply changes or prior links", () => {
  const current = baseSnapshot();
  for (const change of [
    { serviceDate: "2026-07-12" }, { activeDepartment: "EVS" as const },
    { departmentId: "different" }, { timezone: "UTC-other" },
  ]) {
    const baseline = baseSnapshot({ ...change, allowedSourcePaths: ["/repairs/old"] });
    const diff = diffOperationalSnapshots({ current, baseline, currentHash: "c" });
    assert.equal(diff.baselineAvailable, false);
    assert.equal(diff.baselineHash, null);
    assert.deepEqual(diff.items, []);
    assert.ok(!diff.allowedSourcePaths.includes("/repairs/old"));
  }
});

test("unmeasured metrics cannot become decreases and current permissions govern links", () => {
  const baseline = baseSnapshot();
  const current = baseSnapshot({
    issues: null, inspections: null, readiness: null,
    staffing: { gaps: null, thinCoverage: null, openCallDowns: baseline.staffing.openCallDowns },
    allowedSourcePaths: [],
  });
  for (const [left, right] of [[current, baseline], [baseline, current]] as const) {
    const diff = diffOperationalSnapshots({ current: left, baseline: right, currentHash: "new" });
    assert.deepEqual(diff.items, []);
  }
  const changed = { ...current, staffing: { ...current.staffing, openCallDowns: 20 } };
  const diff = diffOperationalSnapshots({ current: changed, baseline, currentHash: "new" });
  assert.deepEqual(diff.allowedSourcePaths, []);
  assert.equal(diff.items.length, 1);
  assert.equal(diff.items[0]?.sourcePath, null);
});
