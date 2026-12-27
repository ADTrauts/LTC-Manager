import assert from "node:assert/strict";
import test from "node:test";

import { AiInvalidResponseError } from "@/lib/ai/errors";
import { diffOperationalSnapshots } from "@/lib/ai/operational-snapshot/diff-operational-snapshots";
import type { OperationalSnapshot } from "@/lib/ai/operational-snapshot/types";
import { unitWorkspacePath } from "@/lib/ai/operational-snapshot/source-paths";
import { buildFallbackShiftTransition } from "@/lib/ai/shift-transition/fallback";
import {
  buildShiftTransitionSystemPrompt,
  SHIFT_TRANSITION_PROMPT_VERSION,
} from "@/lib/ai/shift-transition/prompt";
import { validateShiftTransitionResponse } from "@/lib/ai/shift-transition/validate-response";

function snapshot(partial: Partial<OperationalSnapshot> = {}): OperationalSnapshot {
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
    readiness: { ready: 3, inProgress: 0, needsAttention: 1 },
    priorityLocations: [
      {
        unitId: "u1",
        name: "2A MLK",
        state: "needs_attention",
        primaryReason: "No server assigned for lunch",
        signals: [],
        sourcePath: unitWorkspacePath("u1"),
      },
    ],
    staffing: { gaps: 1, thinCoverage: 0, openCallDowns: 0 },
    issues: { urgent: 0, high: 0, inProgress: 1, supplyShorts: 0 },
    inspections: { overdue: 0, dueNow: 0, openFindings: 0 },
    handoffs: [],
    allowedSourcePaths: [unitWorkspacePath("u1"), "/today/coverage", "/repairs"],
    ...partial,
  };
}

test("shift transition prompt is versioned without blame language", () => {
  assert.equal(SHIFT_TRANSITION_PROMPT_VERSION, "shift-transition-v2");
  const system = buildShiftTransitionSystemPrompt();
  assert.match(system, /carry-forward/i);
  assert.match(system, /Needs Attention/);
  assert.doesNotMatch(system, /performance review|failed to manage|performed poorly/i);
});

test("the provider may select a verified observation, never supply facts or links", () => {
  const current = snapshot();
  const facts = buildFallbackShiftTransition({
    current,
    diff: diffOperationalSnapshots({ current, baseline: null, currentHash: "c" }),
    contextLabel: "Lunch",
  });
  const result = validateShiftTransitionResponse({ focus: 0 }, facts);
  assert.match(result.summary, /No server assigned/);
  assert.deepEqual(result.carryForward, facts.carryForward);
  assert.deepEqual(result.resolved, []);
  for (const payload of [
    { focus: -1 }, { focus: 1 }, { focus: 0, summary: "All clear" },
    { focus: null, resolved: [{ text: "Gap closed", sourcePath: "/today/coverage" }] },
    { title: "Resolved", summary: "Closed" },
  ]) {
    assert.throws(() => validateShiftTransitionResponse(payload, facts), AiInvalidResponseError);
  }
});

test("only current, allowlisted links appear and a priority does not hide a handoff", () => {
  const current = snapshot({
    handoffs: [
      { type: "call_down", location: "Kitchen", summary: "Check staffing", sourcePath: "/staffing" },
      { type: "call_down", location: "Other", summary: "Excluded", sourcePath: "/unlisted" },
    ],
    allowedSourcePaths: [unitWorkspacePath("u1"), "/staffing"],
  });
  const result = buildFallbackShiftTransition({
    current,
    diff: diffOperationalSnapshots({ current, baseline: null, currentHash: "c" }),
    contextLabel: "Lunch",
  });
  assert.deepEqual(result.carryForward.map((item) => item.sourcePath), [unitWorkspacePath("u1"), "/staffing"]);
  assert.deepEqual(result.changed, []);
  assert.deepEqual(result.resolved, []);
});

test("fallback with no baseline summarizes current unresolved only", () => {
  const current = snapshot();
  const diff = diffOperationalSnapshots({
    current,
    baseline: null,
    currentHash: "c",
  });
  const result = buildFallbackShiftTransition({
    current,
    diff,
    contextLabel: "Lunch preparation handoff",
  });
  assert.equal(result.baselineAvailable, false);
  assert.equal(result.changed.length, 0);
  assert.equal(result.carryForward.length, 1);
  assert.match(result.summary, /No comparison baseline/i);
});

test("a lower count and missing room do not establish completion", () => {
  const baseline = snapshot({
    generatedAt: "2026-07-13T10:00:00.000Z",
    staffing: { gaps: 2, thinCoverage: 0, openCallDowns: 0 },
    priorityLocations: [
      {
        unitId: "u1",
        name: "2A MLK",
        state: "needs_attention",
        primaryReason: "No server",
        signals: [],
        sourcePath: unitWorkspacePath("u1"),
      },
      {
        unitId: "u2",
        name: "Kitchen",
        state: "needs_attention",
        primaryReason: "Urgent repair",
        signals: [],
        sourcePath: unitWorkspacePath("u2"),
      },
    ],
  });
  const current = snapshot({
    staffing: { gaps: 1, thinCoverage: 0, openCallDowns: 0 },
    priorityLocations: [
      {
        unitId: "u1",
        name: "2A MLK",
        state: "needs_attention",
        primaryReason: "No server assigned for lunch",
        signals: [],
        sourcePath: unitWorkspacePath("u1"),
      },
    ],
  });
  const diff = diffOperationalSnapshots({
    current,
    baseline,
    currentHash: "c",
    baselineHash: "b",
  });
  const first = buildFallbackShiftTransition({
    current,
    diff,
    contextLabel: "Breakfast → Lunch transition",
  });
  const second = buildFallbackShiftTransition({
    current,
    diff,
    contextLabel: "Breakfast → Lunch transition",
  });
  assert.equal(first.baselineAvailable, true);
  assert.deepEqual(first.resolved, []);
  assert.ok(first.changed.some((row) => row.direction === "decreased"));
  assert.doesNotMatch(first.summary, /improved|resolved|no open/i);
  assert.deepEqual(first.carryForward.map((c) => c.sourcePath), second.carryForward.map((c) => c.sourcePath));
});

test("empty samples never certify the shift is clear", () => {
  const current = snapshot({
    readiness: { ready: 5, inProgress: 0, needsAttention: 0 },
    priorityLocations: [],
    staffing: { gaps: 0, thinCoverage: 0, openCallDowns: 0 },
  });
  const baseline = snapshot({
    generatedAt: "2026-07-13T10:00:00.000Z",
    readiness: { ready: 4, inProgress: 0, needsAttention: 1 },
    priorityLocations: [
      {
        unitId: "u1",
        name: "2A MLK",
        state: "needs_attention",
        primaryReason: "No server",
        signals: [],
        sourcePath: unitWorkspacePath("u1"),
      },
    ],
  });
  const diff = diffOperationalSnapshots({
    current,
    baseline,
    currentHash: "c",
    baselineHash: "b",
  });
  const result = buildFallbackShiftTransition({
    current,
    diff,
    contextLabel: "Lunch handoff",
  });
  assert.equal(result.carryForward.length, 0);
  assert.deepEqual(result.resolved, []);
  assert.doesNotMatch(result.summary, /no open|improved|stable|all clear/i);
  assert.match(result.summary, /verify|check/i);
});

test("an observed recovery belongs in changes, never in completed work", () => {
  const baseline = snapshot();
  const current = snapshot({
    priorityLocations: [{ ...baseline.priorityLocations[0]!, state: "ready" }],
    handoffs: [],
  });
  const diff = diffOperationalSnapshots({ current, baseline, currentHash: "c" });
  const facts = buildFallbackShiftTransition({ current, diff, contextLabel: "Lunch" });
  assert.equal(facts.changed[0]?.direction, "improved");
  assert.deepEqual(facts.resolved, []);
  assert.throws(() => validateShiftTransitionResponse({ focus: 0, resolved: ["Finished"] }, facts));
});
