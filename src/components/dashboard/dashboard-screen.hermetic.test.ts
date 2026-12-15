import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import ts from "typescript";

import { loadCallOffs, loadCoverage } from "@/lib/dashboard/cards/load";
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
    eligible: { card: { id: string; load: typeof loadCoverage }; form: "full"; accessMode: "MANAGE" };
    size: "S" | "M";
    faultCardId: string | null;
  }) => Promise<{ state: string; metrics: { label: string; value: unknown }[]; lines: { title: string }[]; message: string }>;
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
