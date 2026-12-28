import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import ts from "typescript";

import { loadCallOffs, loadCoverage, loadMaintenance, loadPm, loadRecords } from "@/lib/dashboard/cards/load";
import { dashboardHrefForViewer, isDashboardHrefAuthorized } from "@/lib/dashboard/drill-down";
import type { DashboardFactPack } from "@/lib/dashboard/facts";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";

const DAY = "2026-12-14";

function loadCardView() {
  const file = "src/components/dashboard/dashboard-screen.tsx";
  const source = readFileSync(file, "utf8");
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const functions = ast.statements.filter(
    (node) => ts.isFunctionDeclaration(node) && ["lineLimit", "loadCardView"].includes(node.name?.text ?? ""),
  );
  assert.equal(functions.length, 2);
  const compiled = ts.transpileModule(functions.map((node) => node.getText(ast)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(
    "isDashboardHrefAuthorized",
    "dashboardHrefForViewer",
    `${compiled}\nreturn loadCardView`,
  )(isDashboardHrefAuthorized, dashboardHrefForViewer) as (input: {
    viewer: DashboardViewer;
    facts: DashboardFactPack;
    eligible: {
      card: { id: string; load: typeof loadCoverage };
      form: "full" | "summary";
      accessMode: "MANAGE" | "SUMMARY" | "VIEW";
      drillDown?: { href: string };
    };
    size: "S" | "M";
    faultCardId: string | null;
  }) => Promise<{ state: string; headerHref: string | null; metrics: { label: string; value: unknown }[]; lines: { title: string; id?: string }[]; message: string }>;
}

test("a small Dashboard card keeps the known issue and the incomplete warning", async () => {
  const view = loadCardView();
  const viewer = {
    role: "FACILITY_ADMINISTRATOR",
    scope: { kind: "FACILITY" },
    scopeDepartmentIds: ["dietary", "other"],
    routeFlags: {},
    session: { facilityId: "f", role: "FACILITY_ADMINISTRATOR", authKind: "user" },
  } as unknown as DashboardViewer;
  const facts = {
    departmentIds: ["dietary", "other"],
    runtimeLocations: async () => [],
    callOffs: async (id: string) => {
      if (id !== "dietary") throw new Error("synthetic unavailable read");
      return {
        dateIso: DAY,
        summary: { total: 1, open: 1, covered: 0 },
        items: [{
          id: "shift-A",
          employeeId: "A",
          employeeName: "A Pilot",
          templateKey: "call-off",
          templateLabel: "Call-off",
          reason: "Childcare unavailable",
          reasonDetails: null,
          oldUnitId: null,
          oldUnitName: null,
          newUnitId: null,
          newUnitName: null,
          mealType: null,
          status: "open",
          statusLabel: "Call-off",
          changedAt: new Date(`${DAY}T16:00:00.000Z`),
          staffingHref: `/staffing?date=${DAY}`,
          coverageHref: `/staffing/assignments?date=${DAY}`,
        }],
      };
    },
    dailyCoverage: async (id: string) => ({
      summary: { floorUncoveredCount: id === "dietary" ? 1 : 0 },
      employees: [],
    }),
  } as unknown as DashboardFactPack;
  for (const size of ["S", "M"] as const) {
    for (const [id, load] of [["coverage", loadCoverage], ["call_offs", loadCallOffs]] as const) {
      const result = await view({
        viewer,
        facts,
        faultCardId: null,
        size,
        eligible: { card: { id, load }, form: "full", accessMode: "MANAGE" },
      });
      const shown = JSON.stringify(result.state === "ready" ? [result.metrics, result.lines] : result.message);
      assert.match(shown, /partial|unavailable|incomplete/i);
      assert.match(shown, id === "coverage" ? /floor/i : /Recorded|A Pilot/);
      if (id === "call_offs") {
        assert.ok(result.lines.some(line => /incomplete/i.test(line.title)));
        if (size === "S") assert.doesNotMatch(shown, /A Pilot|Childcare unavailable/);
        else assert.match(shown, /Childcare unavailable/);
      }
    }
  }
});

test("a small or summary maintenance card keeps the incomplete work order warning", async () => {
  const view = loadCardView();
  const viewer = {
    role: "FACILITY_ADMINISTRATOR",
    scope: { kind: "DEPARTMENT", departmentId: "plant" },
    scopeDepartmentIds: ["plant"],
    routeFlags: {},
    session: { facilityId: "f", role: "FACILITY_ADMINISTRATOR", authKind: "user" },
    departments: [{ id: "plant", name: "Plant" }],
    operators: {},
    departmentAccess: { plant: "MANAGE" },
  } as unknown as DashboardViewer;
  const facts = {
    departmentIds: ["plant"],
    now: new Date("2026-12-15T17:08:00.000Z"),
    timezone: "America/New_York",
    assetExceptions: async () => {
      throw new Error("synthetic unavailable read");
    },
    workOrders: async () => [
      {
        workOrder: {
          id: "wo",
          title: "Repair cooler",
          repairCode: "R-7",
          status: "ASSIGNED",
          dueAt: new Date("2026-12-15T17:08:00.000Z"),
          unit: { name: "2C" },
        },
        presentation: { status: "ASSIGNED", priority: "MEDIUM" },
      },
    ],
  } as unknown as DashboardFactPack;
  for (const access of [
    { size: "S" as const, form: "full" as const, accessMode: "MANAGE" as const },
    { size: "M" as const, form: "summary" as const, accessMode: "SUMMARY" as const },
  ]) {
    const result = await view({
      viewer,
      facts,
      faultCardId: null,
      size: access.size,
      eligible: { card: { id: "maintenance", load: loadMaintenance }, form: access.form, accessMode: access.accessMode },
    });
    assert.equal(result.state, "ready");
    assert.ok(result.lines.some((line) => line.id === "maintenance-incomplete"));
    assert.equal(result.lines.some((line) => line.title === "Repair cooler"), false);
    assert.ok(result.metrics.some((metric) => metric.label === "Open"));
  }
});

test("a small preventive maintenance card keeps due soon and the incomplete warning", async () => {
  const view = loadCardView();
  const viewer = {
    role: "FACILITY_ADMINISTRATOR",
    scope: { kind: "FACILITY" },
    scopeDepartmentIds: ["plant", "other"],
    routeFlags: {},
    session: { facilityId: "f", role: "FACILITY_ADMINISTRATOR", authKind: "user" },
    departments: [
      { id: "plant", name: "Plant" },
      { id: "other", name: "Other" },
    ],
    operators: {},
    departmentAccess: { plant: "MANAGE", other: "MANAGE" },
  } as unknown as DashboardViewer;
  const counts = {
    overdue: 0,
    dueToday: 0,
    dueSoon: 1,
    unassigned: 0,
    needsConfiguration: 1,
    completed: 0,
    skipped: 0,
    projected: 0,
  };
  const facts = {
    departmentIds: ["plant", "other"],
    capabilities: async () =>
      new Map([
        ["plant", { has: new Set(["plant.maintenance"]) }],
        ["other", { has: new Set(["plant.maintenance"]) }],
      ]),
    pmBoard: async (id: string) => {
      if (id === "other") throw new Error("database connection denied");
      return { authority: { canView: true }, counts, publishedPlanCount: 1 };
    },
  } as unknown as DashboardFactPack;
  for (const size of ["S", "M"] as const) {
    const result = await view({
      viewer,
      facts,
      faultCardId: null,
      size,
      eligible: { card: { id: "pm_due", load: loadPm }, form: "full", accessMode: "MANAGE" },
    });
    assert.equal(result.state, "ready");
    assert.ok(result.metrics.some((metric) => metric.label === "Due soon" && metric.value === 1));
    assert.ok(result.metrics.some((metric) => metric.label === "Needs configuration"));
    assert.ok(result.lines.some((line) => line.id === "pm-incomplete"));
  }
  const restricted = await view({
    viewer: { ...viewer, departmentAccess: { plant: "SUMMARY", other: "NONE" } },
    facts: {
      departmentIds: ["plant"],
      capabilities: async () => new Map([["plant", { has: new Set(["plant.maintenance"]) }]]),
      pmBoard: async () => ({ authority: { canView: false }, counts, publishedPlanCount: 0 }),
    } as unknown as DashboardFactPack,
    faultCardId: null,
    size: "S",
    eligible: { card: { id: "pm_due", load: loadPm }, form: "full", accessMode: "VIEW" },
  });
  assert.equal(restricted.state, "quiet");
  assert.equal(restricted.message, "Preventive maintenance is restricted.");
  assert.notEqual(restricted.message, "Preventive maintenance is up to date.");

  // General access can allow navigation even when the PM owner denies it.
  for (const size of ["S", "M"] as const) {
    for (const canView of [false, true]) {
      const card = await view({
        viewer,
        facts: {
          departmentIds: ["plant"],
          capabilities: async () => new Map([["plant", { has: new Set(["plant.maintenance"]) }]]),
          pmBoard: async () => ({
            authority: { canView },
            counts: { ...counts, dueSoon: 0, needsConfiguration: 0 },
            publishedPlanCount: 1,
          }),
        } as unknown as DashboardFactPack,
        eligible: {
          card: { id: "pm_due", load: loadPm },
          form: "full",
          accessMode: "MANAGE",
          drillDown: { href: "/preventive-maintenance" },
        },
        size,
        faultCardId: null,
      });
      assert.equal(card.state, "quiet");
      assert.equal(card.headerHref, canView ? "/preventive-maintenance" : null);
    }
  }
});

test("the small Records card signals known attention without showing partial totals or row details", async () => {
  const view = loadCardView();
  const viewer = {
    role: "MANAGER", facilityId: "f", serviceDate: DAY, departmentAccess: { dietary: "MANAGE" },
    routeFlags: { canonicalLogsEnabled: true },
    session: { facilityId: "f", role: "MANAGER", scopeKind: "facility", authKind: "user", authMethod: "PASSWORD" },
  } as unknown as DashboardViewer;
  const alert = {
    departmentId: "dietary", attachmentId: "a", displayName: "Food Temperature", targetLabel: "2C",
    productState: "COMPLETED_WITH_EXCEPTION", requirementKey: "key", operationalDateKey: DAY,
    recordId: "saved", viewRecordHref: "/staffing/logs/records/saved", flagRevision: "private revision",
  };
  for (const known of [true, false]) {
    const facts = {
      departmentIds: ["dietary"],
      capabilities: async () => new Map([["dietary", { has: new Set(["records.canonical"]) }]]),
      runtimeLocations: async () => { throw new Error("private diagnostic"); },
      runLogRequirements: async () => known ? [alert] : [],
    } as unknown as DashboardFactPack;
    const result = await view({
      viewer, facts, faultCardId: null, size: "S",
      eligible: { card: { id: "records_due", load: loadRecords }, form: "full", accessMode: "MANAGE" },
    });
    assert.equal(result.state, known ? "ready" : "unavailable");
    assert.deepEqual(result.metrics, []);
    assert.doesNotMatch(JSON.stringify(result), /private|Food Temperature|2C|records\/saved/);
    if (known) {
      assert.equal(result.lines.length, 1);
      assert.match(result.lines[0].title, /need attention.*could not be checked/);
    } else {
      assert.deepEqual(result.lines, []);
    }
  }
});
