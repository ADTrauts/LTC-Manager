import assert from "node:assert/strict";
import test from "node:test";

import { loadAttention, loadCallOffs, loadShiftNow } from "./cards/load";
import type { DashboardFactPack } from "./facts";
import type { DashboardViewer } from "./viewer/types";

const DAY = "2026-12-14";

function viewer(scope: DashboardViewer["scope"]): DashboardViewer {
  return {
    authority: "SUPERVISOR",
    role: "SUPERVISOR",
    facilityTimezone: "America/New_York",
    serviceDate: DAY,
    scope,
    scopeDepartmentIds: ["dietary"],
    departmentAccess: { dietary: "MANAGE" },
    departments: [{ id: "dietary", name: "Food & Nutrition", key: "DIETARY" }],
    routeFlags: {},
    session: { authKind: "user", role: "SUPERVISOR", uid: "u1", facilityId: "f1" },
  } as unknown as DashboardViewer;
}

function attentionFacts(partial: Partial<DashboardFactPack> = {}): DashboardFactPack {
  return {
    now: new Date("2026-12-14T17:08:00Z"),
    departmentIds: ["dietary"],
    runtimeLocations: async () => [],
    capabilities: async () => new Map([["dietary", { has: new Set(["menus", "records.canonical"]) }]]),
    callOffs: async () => ({ items: [], summary: { total: 0, open: 0, covered: 0 }, dateIso: DAY }),
    assetExceptions: async () => [],
    workOrders: async () => [],
    runLogRequirements: async () => [],
    menus: async () => ({
      menus: [{ id: "house", name: "House menu", spaceIds: ["a"], locationCount: 1, cycleCount: 0 }],
      unavailable: null,
    }),
    ...partial,
  } as unknown as DashboardFactPack;
}

test("a missing Shift now read stays unavailable", async () => {
  const result = await loadShiftNow({
    viewer: viewer({ kind: "TEAM", departmentId: "dietary", teamIds: ["t1"], roomIds: ["a"] }),
    facts: {
      runPresentation: async () => null,
      runtimeLocations: async () => [],
    } as unknown as DashboardFactPack,
    size: "L",
  });
  assert.equal(result.state, "unavailable");
});

test("a successful Team read with no periods is quiet", async () => {
  const result = await loadShiftNow({
    viewer: viewer({ kind: "TEAM", departmentId: "dietary", teamIds: ["t1"], roomIds: ["a"] }),
    facts: {
      runPresentation: async () => ({
        provenance: "NEW_PERIOD_KEY_TIME",
        configuration: "not_configured",
        currentOperations: [],
        nextOperation: null,
        keyTimeSummaries: [],
        overdueIncompleteCount: 0,
      }),
      runtimeLocations: async () => [],
    } as unknown as DashboardFactPack,
    size: "L",
  });
  assert.equal(result.state, "quiet");
});

test("Team attention labels a Department menu notice and keeps it after a records failure", async () => {
  const team = viewer({ kind: "TEAM", departmentId: "dietary", teamIds: ["t1"], roomIds: ["a"] });
  const healthy = await loadAttention({ viewer: team, facts: attentionFacts(), size: "M" });
  assert.equal(healthy.state, "ready");
  if (healthy.state === "ready") {
    assert.equal(healthy.attention[0]?.title, "Department · House menu");
    assert.equal(healthy.attention[0]?.href, "/menus/house");
  }

  const partial = await loadAttention({
    viewer: team,
    facts: attentionFacts({
      runLogRequirements: async () => {
        throw new Error("records unavailable");
      },
    }),
    size: "M",
  });
  assert.equal(partial.state, "ready");
  if (partial.state === "ready") {
    assert.equal(partial.attention[0]?.title, "Department · House menu");
    assert.equal(partial.model.lines.some((line) => line.id === "records-incomplete"), true);
  }
});

test("failed menu or records reads are not a healthy all-clear", async () => {
  const team = viewer({ kind: "TEAM", departmentId: "dietary", teamIds: ["t1"], roomIds: ["a"] });
  const emptyMenus = attentionFacts({
    menus: async () => ({ menus: [], unavailable: null }),
  });
  const thrownMenus = await loadAttention({
    viewer: team,
    facts: attentionFacts({
      menus: async () => {
        throw new Error("menus unavailable");
      },
      runLogRequirements: async () => [],
    }),
    size: "M",
  });
  const unavailableMenus = await loadAttention({
    viewer: team,
    facts: attentionFacts({
      menus: async () => ({ menus: [], unavailable: "Menus are not available in this database yet." }),
    }),
    size: "M",
  });
  const thrownRecords = await loadAttention({
    viewer: team,
    facts: {
      ...emptyMenus,
      runLogRequirements: async () => {
        throw new Error("records unavailable");
      },
    },
    size: "M",
  });
  assert.equal(thrownMenus.state, "unavailable");
  assert.equal(unavailableMenus.state, "unavailable");
  assert.equal(thrownRecords.state, "unavailable");
});

test("Department attention keeps the owner menu title", async () => {
  const result = await loadAttention({
    viewer: viewer({ kind: "DEPARTMENT", departmentId: "dietary" }),
    facts: attentionFacts(),
    size: "M",
  });
  assert.equal(result.state, "ready");
  if (result.state === "ready") assert.equal(result.attention[0]?.title, "House menu");
});

test("Shift now keeps service hours and late work if staffing cannot load", async () => {
  const result = await loadShiftNow({
    viewer: viewer({ kind: "DEPARTMENT", departmentId: "dietary" }),
    facts: {
      runPresentation: async () => ({
        configuration: "configured",
        currentOperations: [{ cycleLabel: "Lunch", phaseLabel: "Service", windowLabel: "11 AM–2 PM" }],
        nextOperation: null,
        keyTimeSummaries: [],
        overdueIncompleteCount: 1,
      }),
      runtimeLocations: async () => { throw new Error("unavailable"); },
    } as unknown as DashboardFactPack,
    size: "L",
  });
  assert.equal(result.state, "ready");
  assert.ok(result.model.metrics.some((row) => row.value === "Lunch · Service · 11 AM–2 PM"));
  assert.ok(result.model.metrics.some((row) => row.value === "Late" && row.tone === "late"));
  assert.ok(result.model.metrics.some((row) => row.value === "Staffing unavailable" && row.tone === "attention"));
});

test("unverified staffing is a warning, never a fabricated attention item or an all-clear", async () => {
  const result = await loadAttention({
    viewer: viewer({ kind: "DEPARTMENT", departmentId: "dietary" }),
    facts: attentionFacts({
      runtimeLocations: async () => [{
        identity: { location: { departmentId: "dietary", spaceId: "a" } },
        coverage: { availability: "no_published_expectations", planLifecycle: null, slots: [] },
        answers: { pace: "idle" },
        evidence: { items: [] },
      }] as unknown as Awaited<ReturnType<DashboardFactPack["runtimeLocations"]>>,
      menus: async () => ({ menus: [], unavailable: null }),
    }),
    size: "M",
  });
  assert.equal(result.state, "ready");
  assert.equal(result.attention.length, 0);
  assert.deepEqual(result.model.metrics, []);
  assert.ok(result.model.lines.some((row) => row.id === "coverage-incomplete" && row.title === "No staffing plan"));
});

test("a Team cannot infer no call-offs when its room's staffing is unavailable", async () => {
  const room = (spaceId: string, unavailable: boolean) => ({
    identity: { location: { departmentId: "dietary", spaceId } },
    coverage: {
      availability: unavailable ? "unavailable" : "evaluated",
      planLifecycle: unavailable ? null : "RUNTIME_VISIBLE",
      slots: [],
    },
  });
  for (const missing of [true, false]) {
    const result = await loadCallOffs({
      viewer: viewer({ kind: "TEAM", departmentId: "dietary", teamIds: ["t1"], roomIds: ["a"] }),
      facts: {
        ...attentionFacts(),
        runtimeLocations: async () => [room("a", missing), room("b", !missing)],
        callOffs: async () => ({
          items: [{ id: "private-shift", employeeName: "Other room" }],
          summary: { total: 1, open: 1, covered: 0 }, dateIso: DAY,
        }),
      } as unknown as DashboardFactPack,
      size: "M",
    });
    assert.equal(result.state, missing ? "unavailable" : "quiet");
    assert.doesNotMatch(JSON.stringify(result), /private-shift|Other room/);
  }
});
