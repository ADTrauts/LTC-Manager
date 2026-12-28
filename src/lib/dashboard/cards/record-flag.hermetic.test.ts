import assert from "node:assert/strict";
import test from "node:test";

import { emptyProjectedLocationView } from "@/lib/locations/load-projected-location";
import { createDashboardFactPack } from "../facts";
import { loadRecords, loadRecordsSummary } from "./load";
import type { CardLoadInput } from "./types";

const day = "2026-12-14";
const revision = "2026-12-14T17:08:00.000Z";
const original = {
  departmentId: "d", attachmentId: "a", displayName: "Food Temperature", targetLabel: "2C",
  productState: "COMPLETED_WITH_EXCEPTION", requirementKey: "key", operationalDateKey: day,
  recordId: "saved", viewRecordHref: "/staffing/logs/records/saved", flagRevision: revision,
};

function input(rows: object[] = [original], viewer = {}, session = {}, facts = {}): CardLoadInput {
  return {
    size: "M",
    viewer: {
      facilityId: "f", serviceDate: day, role: "GM", routeFlags: { canonicalLogsEnabled: true },
      departmentAccess: { d: "MANAGE" },
      session: { scopeKind: "facility", facilityId: "f", authKind: "user", authMethod: "PASSWORD", role: "GM", ...session },
      ...viewer,
    },
    facts: {
      departmentIds: ["d"],
      capabilities: async () => new Map([["d", { has: new Set(["records.canonical"]) }]]),
      runtimeLocations: async () => [],
      runLogRequirements: async () => rows,
      ...facts,
    },
  } as unknown as CardLoadInput;
}

test("only the saved destination carries the observed revision, never a decision about review", async () => {
  const result = await loadRecords(input());
  assert.equal(result.state, "ready");
  const line = result.model.lines[0];
  assert.equal(line.flagRevision, revision);
  assert.equal(line.href, original.viewRecordHref);
  assert.equal(result.model.metrics.find(m => m.label === "Completed")?.value, 1);
  assert.ok(!result.model.metrics.some(m => m.label === "On time"));
  assert.equal(result.model.metrics.find(m => m.label === "Overdue")?.value, 0);
  assert.doesNotMatch(JSON.stringify(result), /needs review|resolved|supervisor review/i);
  assert.ok(!JSON.stringify(await loadRecordsSummary(input())).includes(revision));
});

test("a watch row, ambiguous match or restricted viewer cannot supply explanation context", async () => {
  for (const fixture of [
    { ...input(), size: "S" as const },
    input([original, original]),
    input([{ ...original, flagRevision: undefined }]),
    input([{ ...original, operationalDateKey: "2026-12-13" }]),
    input([{ ...original, viewRecordHref: "/staffing/logs/records/different" }]),
    input([original], { departmentAccess: { d: "VIEW" } }),
    input([original], { role: "STAFF", routeFlags: { canonicalLogsEnabled: false } }),
    input([original], {}, { accessKind: "partner" }),
    input([original], {}, { authMethod: "QUICK_PIN" }),
    input([original], {}, { role: "STAFF" }),
    input([original], {}, { facilityId: "other" }),
  ]) {
    const result = await loadRecords(fixture);
    assert.ok(!JSON.stringify(result).includes(revision));
  }
});

test("missing Records inputs cannot establish a quiet day or zero overdue", async () => {
  const failed = async () => { throw new Error("unavailable"); };
  for (const facts of [{ runtimeLocations: failed }, { runLogRequirements: failed }, { departmentIds: [] }]) {
    const fixture = input([], {}, {}, facts);
    assert.equal((await loadRecords(fixture)).state, "unavailable");
    assert.equal((await loadRecordsSummary(fixture)).state, "unavailable");
  }
  assert.equal((await loadRecords(input([]))).state, "quiet");
});

test("a partial card retains known alerts without totals or explanation shortcuts", async () => {
  const fixture = input([original], {}, {}, { runtimeLocations: async () => { throw new Error("offline"); } });
  const result = await loadRecords(fixture);
  assert.equal(result.state, "ready");
  assert.deepEqual(result.model.metrics, []);
  assert.equal(result.model.lines[0].href, original.viewRecordHref);
  assert.equal(result.model.lines[0].flagRevision, undefined);
  assert.equal(result.model.lines[1].id, "records-incomplete");
  assert.equal((await loadRecordsSummary(fixture)).state, "unavailable");
});

for (const mode of ["empty", "warning", "returned error", "diagnostic", "disabled", "no view", "thrown"] as const) {
  test(`Records distinguishes a successful empty room list from a failed projection (${mode})`, async () => {
    const complete = mode === "empty" || mode === "warning";
    for (const hasAlert of [false, true]) {
      const fixture = input(hasAlert ? [original] : [], {
        scope: { kind: "DEPARTMENT", departmentId: "d" },
        scopeDepartmentIds: ["d"], departments: [{ id: "d", key: "DIETARY" }],
      });
      let reads = 0;
      const pack = createDashboardFactPack(fixture.viewer, {
        loadLocationsView: async () => {
          reads++;
          if (mode === "thrown") throw new Error("private diagnostic");
          const view = emptyProjectedLocationView("f", "LOCATIONS", "private diagnostic");
          if (mode !== "diagnostic") {
            view.lensKey = "department:d";
            view.diagnostics = mode === "warning" ? [{ ...view.diagnostics[0], severity: "WARNING" }] : [];
          }
          return {
            enabled: mode !== "disabled", view: mode === "no view" ? null : view, projectedUnitIds: [],
            error: mode === "returned error" ? "private diagnostic" : null, metrics: null,
          };
        },
      });
      const card = { ...fixture, facts: { ...fixture.facts, runtimeLocations: pack.runtimeLocations } };
      const [full, summary] = await Promise.all([loadRecords(card), loadRecordsSummary(card)]);
      assert.equal(reads, 1);
      assert.doesNotMatch(JSON.stringify([full, summary]), /private diagnostic/);
      assert.equal(summary.state, complete ? "ready" : "unavailable");
      if (!hasAlert) {
        assert.equal(full.state, complete ? "quiet" : "unavailable");
        if (summary.state === "ready") assert.deepEqual(summary.model.metrics.map(m => m.value), [0, 0, 0]);
        continue;
      }
      assert.equal(full.state, "ready");
      assert.equal(full.model.lines[0].href, original.viewRecordHref);
      assert.equal(full.model.lines[0].flagRevision, complete ? revision : undefined);
      assert.equal(full.model.lines.some(line => line.id === "records-incomplete"), !complete);
      assert.equal(full.model.metrics.length, complete ? 3 : 0);
    }
  });
}

test("one failed Department Run preserves another Department's alert without asserting totals", async () => {
  for (const departmentIds of [["d", "other"], ["other", "d"]]) {
    for (const failed of [false, true]) {
      const fixture = input([original], { departmentAccess: { d: "MANAGE", other: "MANAGE" } }, {}, {
        departmentIds,
        capabilities: async () => new Map(departmentIds.map(id => [id, { has: new Set(["records.canonical"]) }])),
        runLogRequirements: async (id: string) => {
          if (id === "d") return [original];
          if (failed) throw new Error("private diagnostic");
          return [];
        },
      });
      const [card, summary] = await Promise.all([loadRecords(fixture), loadRecordsSummary(fixture)]);
      assert.equal(card.state, "ready");
      assert.equal(card.model.lines[0].href, original.viewRecordHref);
      assert.equal(card.model.lines[0].flagRevision, failed ? undefined : revision);
      assert.equal(card.model.lines.some(line => line.id === "records-incomplete"), failed);
      assert.equal(card.model.metrics.length, failed ? 0 : 3);
      assert.equal(summary.state, failed ? "unavailable" : "ready");
      assert.doesNotMatch(JSON.stringify([card, summary]), /private diagnostic/);
      if (failed) assert.ok(!JSON.stringify([card, summary]).includes(revision));
    }
  }
});
