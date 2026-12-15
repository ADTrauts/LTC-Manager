import assert from "node:assert/strict";
import test from "node:test";

import { presentWorkOrder } from "@/lib/asset-operations/work-order-semantics";
import { queryWorkOrderQueue, workOrderQueueWhere } from "@/lib/asset-operations/work-order-service";
import { loadAttention, loadGlance, loadMaintenance } from "@/lib/dashboard/cards/load";
import type { DashboardFactPack } from "@/lib/dashboard/facts";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";

const NOW = new Date("2026-12-15T17:08:00.000Z");
const DEPARTMENT = "plant";

function viewer(partial: Record<string, unknown> = {}): DashboardViewer {
  return {
    role: "FACILITY_ADMINISTRATOR",
    scope: { kind: "DEPARTMENT", departmentId: DEPARTMENT },
    scopeDepartmentIds: [DEPARTMENT],
    routeFlags: {},
    session: { facilityId: "facility", role: "FACILITY_ADMINISTRATOR", authKind: "user" },
    departments: [{ id: DEPARTMENT, name: "Plant" }],
    operators: {},
    departmentAccess: { [DEPARTMENT]: "MANAGE" },
    ...partial,
  } as unknown as DashboardViewer;
}

function order(partial: {
  id?: string;
  status?: string;
  priority?: string;
  dueAt?: Date | null;
  assetId?: string | null;
  title?: string;
}) {
  const workOrder = {
    id: partial.id ?? "wo",
    repairCode: "R-7",
    title: partial.title ?? "Repair cooler",
    status: partial.status ?? "ASSIGNED",
    priority: partial.priority ?? "MEDIUM",
    dueAt: partial.dueAt === undefined ? NOW : partial.dueAt,
    responsibleDepartmentId: DEPARTMENT,
    requestingDepartmentId: "dietary",
    unitId: "unit-2c",
    unit: { name: "2C" },
    spaceId: "2C",
    assetId: partial.assetId === undefined ? "cooler" : partial.assetId,
    assignedEmployeeId: "tech",
  };
  return { workOrder, presentation: presentWorkOrder(workOrder) };
}

function facts(partial: Record<string, unknown>): DashboardFactPack {
  return {
    departmentIds: [DEPARTMENT],
    now: NOW,
    timezone: "America/New_York",
    runtimeLocations: async () => [],
    capabilities: async () => new Map([[DEPARTMENT, { has: new Set(["maintenance.shared"]) }]]),
    callOffs: async () => ({ items: [], dateIso: "2026-12-15", summary: { total: 0, open: 0, covered: 0 } }),
    assetExceptions: async () => [],
    workOrders: async () => [],
    ...partial,
  } as unknown as DashboardFactPack;
}

test("one repair is counted once, and its deadline reaches attention", async () => {
  const row = order({});
  const input = {
    viewer: viewer(),
    size: "M" as const,
    facts: facts({
      assetExceptions: async () => [
        {
          group: "Equipment",
          status: "Repair cooler",
          temporal: "NotConfirmed",
          unitId: "unit-2c",
          unitName: "2C",
          sourceHref: "/repairs/wo",
          availableActions: [],
          sortRank: 1,
          workOrderId: "wo",
          assetId: "cooler",
        },
      ],
      workOrders: async () => [row],
    }),
  };
  const [card, attention] = await Promise.all([loadMaintenance(input), loadAttention(input)]);
  const lines = card.state === "ready" ? card.model.lines.filter((line) => line.href === "/repairs/wo") : [];
  const alerts = attention.attention?.filter((item) => item.href === "/repairs/wo") ?? [];
  assert.equal(card.state, "ready");
  assert.equal(card.state === "ready" ? card.model.metrics.find((metric) => metric.label === "Open")?.value : null, 1);
  assert.equal(lines.length, 1);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]?.severity, "act_now");
  assert.equal(alerts[0]?.dueAt, NOW.toISOString());
  assert.match(alerts[0]?.detail ?? "", /12:08 PM/);
});

test("a location-only overdue repair reaches attention, and urgency is not lateness", async () => {
  const overdue = order({ id: "location-only", assetId: null, dueAt: new Date(+NOW - 60_000) });
  const urgent = order({ id: "later", assetId: null, priority: "URGENT", dueAt: new Date(+NOW + 3_600_000), title: "Soon" });
  for (const [label, row, severity] of [
    ["overdue", overdue, "act_now"],
    ["urgent", urgent, "due_soon"],
  ] as const) {
    const input = {
      viewer: viewer(),
      size: "M" as const,
      facts: facts({ workOrders: async () => [row] }),
    };
    const [card, attention] = await Promise.all([loadMaintenance(input), loadAttention(input)]);
    assert.equal(card.state, "ready", label);
    const line = card.state === "ready" ? card.model.lines.find((item) => item.href === `/repairs/${row.workOrder.id}`) : null;
    const alert = attention.attention?.find((item) => item.href === `/repairs/${row.workOrder.id}`);
    assert.equal(line?.tone === "late", severity === "act_now", label);
    assert.equal(alert?.severity, severity, label);
    assert.equal(alert?.dueAt, row.workOrder.dueAt?.toISOString(), label);
    if (label === "urgent") assert.match(line?.detail ?? "", /Urgent/);
  }
});

test("a failed maintenance read is not an empty queue, and a partial read keeps the verified repair", async () => {
  const failed = {
    viewer: viewer(),
    size: "M" as const,
    facts: facts({
      assetExceptions: async () => {
        throw new Error("assets");
      },
      workOrders: async () => {
        throw new Error("repairs");
      },
    }),
  };
  const [card, attention, glance] = await Promise.all([
    loadMaintenance(failed),
    loadAttention(failed),
    loadGlance(failed),
  ]);
  assert.equal(card.state, "unavailable");
  assert.equal(attention.state, "unavailable");
  assert.equal(glance.state, "ready");
  assert.match(JSON.stringify(glance.state === "ready" ? glance.model.lines : []), /incomplete/i);

  const partial = {
    viewer: viewer(),
    size: "M" as const,
    facts: facts({
      assetExceptions: async () => {
        throw new Error("assets");
      },
      workOrders: async () => [order({})],
    }),
  };
  const kept = await loadMaintenance(partial);
  assert.equal(kept.state, "ready");
  assert.equal(kept.state === "ready" ? kept.model.lines.some((line) => line.id === "maintenance-incomplete") : false, true);
  assert.equal(kept.state === "ready" ? kept.model.lines.some((line) => line.href === "/repairs/wo") : false, true);
  const keptAttention = await loadAttention(partial);
  assert.equal(keptAttention.state, "ready");
  assert.equal(
    keptAttention.state === "ready" ? keptAttention.model.lines.some((line) => line.id === "maintenance-incomplete") : false,
    true,
  );
});

test("an empty team and an unverified room set stay quiet without reading repairs", async () => {
  let reads = 0;
  const input = {
    viewer: viewer({ scope: { kind: "TEAM", roomIds: [] } }),
    size: "M" as const,
    facts: facts({
      workOrders: async () => {
        reads += 1;
        return [order({})];
      },
    }),
  };
  const card = await loadMaintenance(input);
  const attention = await loadAttention(input);
  assert.equal(card.state, "quiet");
  assert.equal(attention.state, "quiet");
  assert.equal(reads, 0);
});

test("an older open repair stays in the count behind a full page of newer closed repairs", async () => {
  const seen: { status?: { in?: string[] }; take?: number }[] = [];
  const client = {
    repair: {
      count: async ({ where }: { where: { status?: { in?: string[] } } }) => {
        seen.push(where);
        return 81;
      },
      findMany: async ({ where, take }: { where: { status?: { in?: string[] } }; take: number }) => {
        seen.push({ ...where, take });
        return [{ id: "old-open" }];
      },
    },
  };
  const queue = await queryWorkOrderQueue(client as never, { facilityId: "facility", departmentId: DEPARTMENT });
  assert.equal(queue.openCount, 81);
  assert.equal(queue.detailIncomplete, true);
  assert.equal(queue.rows.length, 1);
  assert.equal(seen.every((where) => where.status?.in?.includes("OPEN") && !where.status.in.includes("COMPLETED")), true);
  const listed = Object.assign([order({ id: "old-open" })], { openCount: 81, detailIncomplete: true });
  const card = await loadMaintenance({
    viewer: viewer(),
    size: "M",
    facts: facts({ workOrders: async () => listed }),
  });
  assert.equal(card.state === "ready" ? card.model.metrics.find((metric) => metric.label === "Open")?.value : null, 81);
  const glance = await loadGlance({
    viewer: viewer(),
    size: "M",
    facts: facts({ workOrders: async () => listed }),
  });
  assert.match(JSON.stringify(glance.state === "ready" ? glance.model.lines : []), /81 open repairs/);
});

test("two repairs with one title stay two, and a linked issue keeps its own row", async () => {
  const sameTitle = [order({ id: "one", title: "Cooler" }), order({ id: "two", title: "Cooler" })];
  const card = await loadMaintenance({
    viewer: viewer(),
    size: "M",
    facts: facts({
      assetExceptions: async () => [
        {
          group: "Equipment",
          status: "Cooler will not hold temperature",
          temporal: "Late",
          unitId: "unit-2c",
          unitName: "2C",
          sourceHref: "/assets/issues/issue-1",
          availableActions: [],
          sortRank: 1,
          issueId: "issue-1",
          workOrderId: "one",
        },
      ],
      workOrders: async () => sameTitle,
    }),
  });
  assert.equal(card.state === "ready" ? card.model.metrics.find((metric) => metric.label === "Open")?.value : null, 3);
  const titles = card.state === "ready" ? card.model.lines.map((line) => line.title) : [];
  assert.equal(titles.filter((title) => title === "Cooler").length, 2);
  assert.equal(titles.includes("Cooler will not hold temperature"), true);
});

test("the open queue is shared by the responsible department and does not grant a second identity", () => {
  const where = workOrderQueueWhere({ facilityId: "facility", departmentId: DEPARTMENT });
  assert.deepEqual(where.OR, [
    { responsibleDepartmentId: DEPARTMENT },
    { requestingDepartmentId: DEPARTMENT },
  ]);
  assert.equal(where.status.in.includes("CANCELLED"), false);
});
