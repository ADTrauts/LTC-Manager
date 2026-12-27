import assert from "node:assert/strict";
import test from "node:test";

import type { FacilitySession } from "@/lib/auth";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";
import type { loadPresenceCallOffs } from "@/lib/scheduling/load-presence-call-offs";
import { resolveBriefScope } from "./brief-scope";
import { buildOperationalSnapshot } from "./build-operational-snapshot";

const session = { facilityId: "f" } as FacilitySession;
const nav = { activeDepartmentId: "d", activeOperationalDepartmentKey: "DIETARY", showAllDepartmentNav: false };
const viewer = {
  facilityId: "f", scope: { kind: "DEPARTMENT", departmentId: "d" },
  departments: [{ id: "d", key: "DIETARY" }], departmentAccess: { d: "MANAGE" },
} as unknown as DashboardViewer;

test("brief access rejects stale selection, fallback scopes and summary-only viewers before reading cards", async () => {
  let selected = viewer;
  let reads = 0;
  const readers = {
    loadViewer: async () => selected,
    loadReadableCards: async () => { reads++; return ["call_offs"]; },
  };
  assert.equal(await resolveBriefScope(session, nav, "PLANT", readers), null);
  assert.equal(await resolveBriefScope(session, { ...nav, activeDepartmentId: null }, null, readers), null);
  for (const change of [
    { facilityId: "other" },
    { scope: { kind: "FACILITY" } },
    { scope: { kind: "DEPARTMENT", departmentId: "other" } },
    { departmentAccess: { d: "SUMMARY" } },
    { departmentAccess: { d: "VIEW" } },
  ]) {
    selected = { ...viewer, ...change } as DashboardViewer;
    assert.equal(await resolveBriefScope(session, nav, "DIETARY", readers), null);
  }
  assert.equal(reads, 0);
  selected = viewer;
  assert.equal(await resolveBriefScope(session, nav, "DIETARY", {
    ...readers, loadReadableCards: async () => ["shift_now"],
  }), null);
  assert.deepEqual(await resolveBriefScope(session, nav, "DIETARY", readers), {
    facilityId: "f", departmentId: "d", departmentKey: "DIETARY", includeOperation: false,
  });
});

test("the Department reader gets the same clock and only its aggregate enters the snapshot", async () => {
  const now = new Date("2026-07-13T14:00:00Z");
  for (const total of [0, 7]) {
    const snapshot = await buildOperationalSnapshot({
      facilityId: "f", departmentId: "d", departmentContext: "DIETARY", now,
    }, {}, {
      loadFacilityTimezone: async () => "UTC",
      loadPresenceCallOffs: async (id, options) => {
        assert.equal(id, "f");
        assert.deepEqual(options, { departmentId: "d", now });
        return {
          summary: { total },
          items: Array.from({ length: total }, () => ({ employeeName: "Private Person", reason: "Private reason" })),
        } as unknown as Awaited<ReturnType<typeof loadPresenceCallOffs>>;
      },
      loadPublishedOperationWindow: async () => assert.fail("No access to Shift now"),
    });
    assert.equal(snapshot.departmentId, "d");
    assert.equal(snapshot.staffing.openCallDowns, total);
    assert.equal(snapshot.handoffs.length, total > 0 ? 1 : 0);
    assert.equal(snapshot.staffing.gaps, null);
    assert.equal(snapshot.readiness, null);
    assert.equal(snapshot.issues, null);
    assert.equal(snapshot.inspections, null);
    assert.doesNotMatch(JSON.stringify(snapshot), /Private|employeeName|reason/i);
  }
  await assert.rejects(buildOperationalSnapshot({ facilityId: "f" }), /authorized Department/);
});
