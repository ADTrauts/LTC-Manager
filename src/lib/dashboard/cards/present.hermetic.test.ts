import assert from "node:assert/strict";
import test from "node:test";

import type { FacilitySession } from "@/lib/auth";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";
import type { CallDownData } from "@/lib/todays-work/call-down";
import { emptyPmRunBoardCounts } from "@/lib/preventive-maintenance/run-board";

import type { DashboardViewer } from "../viewer/types";

import { selectShortcuts } from "./load";
import {
  presentCallOffs,
  presentCoverage,
  presentDepartmentSetup,
  presentGlance,
  presentPm,
  presentRecords,
  presentShiftNow,
  presentTimeline,
} from "./present";

const FN = "dept-fn";

function location(spaceId: string, uncovered: boolean, shiftId?: string): RuntimeLocationState {
  return {
    identity: {
      location: { kind: "SPACE", spaceId, unitId: "unit-1", departmentId: FN, facilityId: "fac-1" },
      displayName: `Room ${spaceId}`,
    },
    coverage: {
      availability: "evaluated",
      planLifecycle: "RUNTIME_VISIBLE",
      slots: shiftId
        ? [
            {
              state: uncovered ? "UNCOVERED" : "COVERED",
              absences: [{ shiftId, employeeId: "ada", assignmentId: "oa-ada" }],
            },
          ]
        : [],
    },
    answers: {
      responsible: {
        need: uncovered ? [{ state: "UNCOVERED" }] : [{ state: "COVERED" }],
      },
    },
  } as unknown as RuntimeLocationState;
}

function callOff(name: string | null): CallDownData {
  return {
    dateIso: "2026-10-21",
    summary: { total: name ? 1 : 0, open: name ? 1 : 0, covered: 0 },
    items: name
      ? [
          {
            id: "shift-ada",
            employeeName: name,
            templateKey: "call-off",
            templateLabel: "Call-off",
            reason: "Call-off",
            reasonDetails: null,
            oldUnitId: null,
            oldUnitName: null,
            newUnitId: "unit-1",
            newUnitName: "Unit",
            mealType: null,
            status: "open",
            statusLabel: "Open",
            changedAt: new Date("2026-10-21T12:00:00.000Z"),
            staffingHref: "/staffing?date=2026-10-21",
            coverageHref: "/staffing/assignments",
          },
        ]
      : [],
  };
}

const coverageBase = {
  departmentIds: [FN],
  coverage: [],
  team: false,
} as const;

test("coverage counts gaps and keeps names off the summary", () => {
  const full = presentCoverage({
    ...coverageBase,
    states: [location("a", true, "shift-ada")],
    callOffs: [callOff("Ada Lovelace")],
    mode: "full",
  });
  assert.equal(full.state, "ready");
  if (full.state !== "ready") return;
  assert.equal(full.model.metrics[0]?.value, 1);
  assert.ok("lines" in full.model);
  assert.equal(full.model.lines.some((row) => row.title === "Ada Lovelace"), true);

  const counted = presentCoverage({
    ...coverageBase,
    states: [location("a", true, "shift-ada")],
    callOffs: [callOff("Ada Lovelace")],
    mode: "summary",
  });
  assert.equal(counted.state, "ready");
  if (counted.state !== "ready") return;
  assert.deepEqual(
    counted.model.metrics.map((row) => row.label),
    ["Coverage gaps", "Call-offs not covered"],
  );
  assert.equal(JSON.stringify(counted.model).includes("Ada"), false);

  const clear = presentCoverage({
    ...coverageBase,
    states: [location("a", false)],
    callOffs: [callOff(null)],
    mode: "full",
  });
  assert.equal(clear.state, "quiet");
});

test("call-offs name who is out, and a covered day is quiet", () => {
  const open = presentCallOffs({ callOffs: [callOff("Ada Lovelace")] });
  assert.equal(open.state, "ready");
  if (open.state === "ready") assert.equal(open.model.lines[0]?.title, "Ada Lovelace");
  assert.equal(presentCallOffs({ callOffs: [callOff(null)] }).state, "quiet");
});

test("shift now distinguishes no due Key Points from late work", () => {
  const noDue = presentShiftNow({
    presentation: {
      currentOperations: [{ cycleLabel: "Breakfast", phaseLabel: "Service", windowLabel: null, parentLabel: "Breakfast", phases: [], cycleStableKeys: [] }],
      nextOperation: null,
      keyTimeSummaries: [],
      overdueIncompleteCount: 0,
    } as unknown as Parameters<typeof presentShiftNow>[0]["presentation"],
    states: [],
    mode: "summary",
  });
  assert.equal(noDue.state, "ready");
  if (noDue.state === "ready") assert.equal(noDue.model.metrics[0]?.value, "No Key Points due");

  const late = presentShiftNow({
    presentation: {
      currentOperations: [],
      nextOperation: null,
      keyTimeSummaries: [],
      overdueIncompleteCount: 2,
    } as unknown as Parameters<typeof presentShiftNow>[0]["presentation"],
    states: [],
    mode: "summary",
  });
  assert.equal(late.state, "ready");
  if (late.state === "ready") assert.equal(late.model.metrics[0]?.value, "Late");
});

test("shift now skips an informational NONE marker when choosing First open", () => {
  const result = presentShiftNow({
    presentation: {
      currentOperations: [{ cycleLabel: "Lunch", phaseLabel: "Service", windowLabel: null, parentLabel: "Lunch", phases: [], cycleStableKeys: [] }],
      nextOperation: null,
      keyTimeSummaries: [
        { label: "Service marker", dueLabel: "12:04 PM", completed: 0, total: 2, overdue: 0, occurrenceTracking: "NONE" },
        { label: "Lunch due", dueLabel: "1:15 PM", completed: 0, total: 2, overdue: 0, occurrenceTracking: "REQUIRED" },
      ],
      overdueIncompleteCount: 0,
    } as unknown as Parameters<typeof presentShiftNow>[0]["presentation"],
    states: [],
    mode: "full",
  });
  assert.equal(result.state, "ready");
  if (result.state === "ready") {
    assert.ok("lines" in result.model);
    assert.equal(result.model.lines[0]?.title, "Lunch due");
    assert.equal(result.model.lines[0]?.detail, "1:15 PM");
  }
});

test("an informational marker alone cannot be First open", () => {
  const result = presentShiftNow({
    presentation: {
      currentOperations: [{ cycleLabel: "Lunch", phaseLabel: "Service", windowLabel: null, parentLabel: "Lunch", phases: [], cycleStableKeys: [] }],
      nextOperation: null,
      keyTimeSummaries: [
        { label: "Service marker", dueLabel: "12:04 PM", completed: 0, total: 2, overdue: 0, occurrenceTracking: "NONE" },
      ],
      overdueIncompleteCount: 0,
    } as unknown as Parameters<typeof presentShiftNow>[0]["presentation"],
    states: [],
    mode: "full",
  });
  assert.equal(result.state, "ready");
  if (result.state === "ready") {
    assert.ok("lines" in result.model);
    assert.equal(result.model.lines.length, 0);
  }
});

test("records summary is counts, and a clear day is quiet", () => {
  const clear = presentRecords({ departmentIds: [FN], states: [], requirements: [], mode: "full" });
  assert.equal(clear.state, "quiet");
  const summary = presentRecords({ departmentIds: [FN], states: [], requirements: [], mode: "summary" });
  assert.equal(summary.state, "ready");
  if (summary.state === "ready") assert.equal(summary.model.metrics[0]?.label, "Overdue");
});

test("preventive maintenance with no published plans is not configured", () => {
  const result = presentPm({ counts: emptyPmRunBoardCounts(), publishedPlanCount: 0 });
  assert.equal(result.state, "not_configured");
});

test("department setup summary is complete or not, without the reasons", () => {
  const open = presentDepartmentSetup({
    reasons: [{ capability: "cycles.published", message: "No Operating Rhythm is published." }],
    mode: "summary",
  });
  assert.equal(open.state, "ready");
  if (open.state === "ready") {
    assert.equal(open.model.metrics[0]?.value, "Not complete");
    assert.equal(JSON.stringify(open.model).includes("Operating Rhythm"), false);
  }
  assert.equal(presentDepartmentSetup({ reasons: [], mode: "full" }).state, "quiet");
});

test("a vendor-run glance row keeps the operator name off the summary", () => {
  const result = presentGlance([
    {
      departmentId: FN,
      name: "Food & Nutrition",
      access: "SUMMARY",
      operatingModel: "VENDOR_RUN",
      operatorName: "Metz",
      attention: 1,
      coverageGaps: 0,
      overdueRecords: 2,
      openWorkOrders: 0,
      openRequests: 1,
    },
  ]);
  assert.equal(result.state, "ready");
  if (result.state !== "ready") return;
  const detail = result.model.lines[0]?.detail ?? "";
  assert.match(detail, /Vendor-run/);
  assert.equal(detail.includes("Metz"), false);
  assert.match(detail, /2 overdue Records/);
  assert.equal(result.model.lines[0]?.href, null);

  const managed = presentGlance([
    {
      departmentId: "dept-evs",
      name: "Environmental Services",
      access: "VIEW",
      operatingModel: "SELF_OPERATED",
      operatorName: null,
      attention: 0,
      coverageGaps: 0,
      overdueRecords: 0,
      openWorkOrders: 0,
      openRequests: 0,
    },
  ]);
  assert.equal(managed.state, "ready");
  if (managed.state === "ready") {
    assert.equal(managed.model.lines[0]?.href, "/dashboard?scope=department:dept-evs");
  }
});

function viewer(access: "MANAGE" | "VIEW"): DashboardViewer {
  return {
    facilityId: "fac-1",
    facilityTimezone: "America/New_York",
    serviceDate: "2026-10-21",
    session: { facilityId: "fac-1", role: "MANAGER", authKind: "user", uid: "u1" } as FacilitySession,
    role: "MANAGER",
    authority: "MANAGER",
    employeeId: null,
    layoutOwner: null,
    ledDepartmentIds: [],
    departments: [{ id: FN, key: "DIETARY", name: "Food & Nutrition", sortOrder: 1 }],
    scopeDepartmentIds: [FN],
    departmentAccess: { [FN]: access },
    operators: {},
    scope: { kind: "DEPARTMENT", departmentId: FN },
    availableScopes: [],
    notices: [],
    canCustomize: false,
    routeFlags: {},
  } as DashboardViewer;
}

test("shortcuts drop legacy actions, and view mode drops write actions", () => {
  const manage = selectShortcuts(viewer("MANAGE")).map((action) => action.id);
  assert.equal(manage.includes("new-inspection"), false);
  assert.equal(manage.includes("operations-center"), false);
  assert.equal(manage.includes("report-issue"), true);
  const view = selectShortcuts(viewer("VIEW")).map((action) => action.id);
  assert.equal(view.includes("report-issue"), false);
});

test("unverified staffing never becomes a quiet card or a verified zero", () => {
  for (const [availability, expected] of [
    ["feature_disabled", "Staffing unavailable"],
    ["unavailable", "Staffing unavailable"],
    ["no_published_expectations", "No staffing plan"],
  ] as const) {
    const room = { ...location("a", false), coverage: { availability, planLifecycle: null, slots: [] } };
    for (const mode of ["full", "summary"] as const) {
      const result = presentCoverage({ ...coverageBase, states: [room], callOffs: [], mode });
      assert.equal(result.state, "ready");
      assert.ok(result.model.metrics.some((row) => row.value === expected && row.tone === "attention"));
      assert.ok(!result.model.metrics.some((row) => row.value === 0));
    }
    const gap = location("b", true);
    const mixed = presentCoverage({ ...coverageBase, states: [room, gap], callOffs: [], mode: "full" });
    assert.equal(mixed.state, "ready");
    assert.equal(mixed.model.metrics[0]?.value, 1);
    assert.ok("lines" in mixed.model && mixed.model.lines.some((row) => row.title === expected));
    const team = presentCoverage({ ...coverageBase, team: true, places: new Set(["b"]), states: [room, gap], callOffs: [], mode: "summary" });
    assert.equal(team.state, "ready");
    assert.ok(!team.model.metrics.some((row) => row.value === expected));
  }
});

test("service timing distinguishes a missing plan, no due work, and completed tracked Key Points", () => {
  const base = {
    provenance: "NEW_PERIOD_KEY_TIME",
    currentOperations: [],
    nextOperation: null,
    overdueIncompleteCount: 0,
    configuration: "configured",
    keyTimeSummaries: [],
  } as const;
  const marker = { label: "Service", dueLabel: "1 PM", total: 1, completed: 1, overdue: 0 };
  for (const [patch, expected] of [
    [{ configuration: "not_configured" }, "No service plan."],
    [{ keyTimeSummaries: [{ ...marker, occurrenceTracking: "NONE" }] }, "No Key Points due."],
    [{ keyTimeSummaries: [{ ...marker, completed: 0, total: 0 }] }, "No Key Points due."],
    [{ keyTimeSummaries: [{ ...marker, occurrenceTracking: "REQUIRED" }] }, "Tracked Key Points complete."],
  ] as const) {
    const presentation = { ...base, ...patch } as unknown as Parameters<typeof presentTimeline>[0]["presentation"];
    for (const card of [
      presentTimeline({ presentation, summary: null, mode: "full" }),
      presentShiftNow({ presentation, states: [], mode: "full" }),
    ]) {
      assert.equal(card.state, "quiet");
      assert.equal(card.message, expected);
    }
  }
  assert.equal(presentTimeline({ presentation: null, summary: null, mode: "summary" }).state, "unavailable");
});
