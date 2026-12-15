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

test("one repair stays Plant's overdue row no matter which department answers first", async () => {
  const row = order({});
  const viewerBoth = viewer({
    scope: { kind: "FACILITY" },
    scopeDepartmentIds: ["plant", "dietary"],
    departments: [
      { id: "plant", name: "Plant" },
      { id: "dietary", name: "Food" },
    ],
    departmentAccess: { plant: "MANAGE", dietary: "MANAGE" },
  });
  const base = facts({
    departmentIds: ["plant", "dietary"],
    capabilities: async () => new Map([
      ["plant", { has: new Set(["maintenance.shared"]) }],
      ["dietary", { has: new Set(["maintenance.shared"]) }],
    ]),
  });
  for (const first of ["plant", "dietary"]) {
    const attention = await loadAttention({
      viewer: viewerBoth,
      size: "M",
      facts: {
        ...base,
        workOrders: async (id: string) => {
          if (id !== first) await new Promise((resolve) => setImmediate(resolve));
          return id === "dietary" ? [] : [row];
        },
        assetExceptions: async (id: string) => id === "dietary"
          ? [{
              group: "Asset",
              status: "Assigned · R-7",
              temporal: "NotConfirmed",
              unitId: "unit-2c",
              unitName: "2C",
              sourceHref: "/repairs/wo",
              availableActions: [],
              sortRank: 1,
              workOrderId: "wo",
            }]
          : [],
      } as unknown as DashboardFactPack,
    });
    const alerts = attention.attention?.filter((item) => item.href === "/repairs/wo") ?? [];
    assert.equal(alerts.length, 1, first);
    assert.equal(alerts[0]?.departmentId, "plant", first);
    assert.equal(alerts[0]?.severity, "act_now", first);
    assert.equal(alerts[0]?.dueAt, NOW.toISOString(), first);
  }
  const glance = await loadGlance({
    viewer: viewerBoth,
    size: "M",
    facts: { ...base, workOrders: async () => [row] } as unknown as DashboardFactPack,
  });
  const lines = glance.state === "ready" ? glance.model.lines : [];
  assert.equal(lines.filter((line) => /open repair/i.test(line.detail ?? "")).length, 1);
  assert.match(lines.find((line) => line.id === "plant")?.detail ?? "", /open repair/i);
});

test("summary omits repair details, and a view keeps the deadline", async () => {
  const row = order({});
  const other = {
    group: "Asset",
    status: "Assigned · OTHER-99",
    temporal: "NotConfirmed" as const,
    unitId: "unit-2c",
    unitName: "2C",
    sourceHref: "/repairs/other",
    availableActions: [],
    sortRank: 1,
    workOrderId: "other",
  };
  const facility = viewer({
    scope: { kind: "FACILITY" },
    scopeDepartmentIds: ["plant", "dietary"],
    departments: [
      { id: "plant", name: "Plant" },
      { id: "dietary", name: "Food" },
    ],
    departmentAccess: { plant: "VIEW", dietary: "SUMMARY" },
    operators: { dietary: { operatingModel: "VENDOR_RUN", operatorName: "Food partner" } },
  });
  const attention = await loadAttention({
    viewer: facility,
    size: "S",
    facts: facts({
      departmentIds: ["plant", "dietary"],
      capabilities: async () => new Map([
        ["plant", { has: new Set(["maintenance.shared"]) }],
        ["dietary", { has: new Set(["maintenance.shared"]) }],
      ]),
      workOrders: async (id: string) => {
        if (id === "dietary") throw new Error("source unavailable");
        return [row];
      },
      assetExceptions: async (id: string) => (id === "dietary" ? [other] : []),
    }),
  });
  const rendered = JSON.stringify(attention.state === "ready" ? attention.model.lines : attention);
  assert.equal(rendered.includes("OTHER-99"), false);
  assert.equal(rendered.includes("/repairs/other"), false);
  assert.match(rendered, /\/repairs\/wo/);
  assert.equal(attention.attention?.[0]?.dueAt, NOW.toISOString());
  assert.equal(attention.state === "ready" ? attention.model.lines.some((line) => line.id === "maintenance-incomplete") : false, true);

  const tomorrow = order({ id: "tomorrow", dueAt: new Date(+NOW + 86_400_000) });
  const dates = await loadAttention({
    viewer: viewer(),
    size: "M",
    facts: facts({ workOrders: async () => [row, tomorrow] }),
  });
  const details = dates.attention?.map((item) => item.detail) ?? [];
  assert.equal(details.length, 2);
  assert.notEqual(details[0], details[1]);
  assert.match(details.join("\n"), /Overdue/);
  assert.match(details.join("\n"), /Due/);
});

test("a truncated issue page warns on attention, and a failed work-order read keeps the exception", async () => {
  const issues = Object.assign(
    [{
      group: "Asset",
      status: "Reported · 2C",
      temporal: "NotConfirmed" as const,
      unitId: "u",
      unitName: "2C",
      sourceHref: "/asset-issues/i1",
      availableActions: [],
      sortRank: 1,
      issueId: "i1",
    }],
    { detailIncomplete: true },
  );
  const attention = await loadAttention({
    viewer: viewer(),
    size: "M",
    facts: facts({ assetExceptions: async () => issues, workOrders: async () => [] }),
  });
  assert.equal(attention.state === "ready" ? attention.model.lines.some((line) => line.id === "maintenance-incomplete") : false, true);

  const survived = await loadMaintenance({
    viewer: viewer(),
    size: "M",
    facts: facts({
      workOrders: async () => {
        throw new Error("source unavailable");
      },
      assetExceptions: async () => [{
        group: "Asset",
        status: "Assigned · R-7",
        temporal: "NotConfirmed" as const,
        unitId: "u",
        unitName: "2C",
        sourceHref: "/repairs/wo",
        availableActions: [],
        sortRank: 1,
        workOrderId: "wo",
      }],
    }),
  });
  assert.equal(survived.state, "ready");
  assert.equal(survived.state === "ready" ? survived.model.lines.some((line) => line.href === "/repairs/wo") : false, true);
  assert.equal(survived.state === "ready" ? survived.model.lines.some((line) => line.id === "maintenance-incomplete") : false, true);
});

test("a failed read does not count the same repair twice, and the owner count ignores page order", async () => {
  const row = order({});
  const facility = viewer({
    scope: { kind: "FACILITY" },
    scopeDepartmentIds: ["plant", "dietary"],
    departments: [
      { id: "plant", name: "Plant" },
      { id: "dietary", name: "Food" },
    ],
    departmentAccess: { plant: "VIEW", dietary: "MANAGE" },
  });
  const shared = facts({
    departmentIds: ["plant", "dietary"],
    capabilities: async () => new Map([
      ["plant", { has: new Set(["maintenance.shared"]) }],
      ["dietary", { has: new Set(["maintenance.shared"]) }],
    ]),
  });
  const failedDietary = await loadMaintenance({
    viewer: facility,
    size: "M",
    facts: {
      ...shared,
      workOrders: async (id: string) => {
        if (id === "dietary") throw new Error("temporary read error");
        return Object.assign([row], { openCount: 1, detailIncomplete: false });
      },
      assetExceptions: async (id: string) => id === "dietary"
        ? [{
            group: "Asset",
            status: "Assigned · R-7",
            temporal: "NotConfirmed" as const,
            unitId: "u",
            unitName: "2C",
            sourceHref: "/repairs/wo",
            availableActions: [],
            sortRank: 1,
            workOrderId: "wo",
          }]
        : [],
    } as unknown as DashboardFactPack,
  });
  const lines = failedDietary.state === "ready" ? failedDietary.model.lines.filter((line) => line.href === "/repairs/wo") : [];
  assert.equal(lines.length, 1);
  assert.equal(failedDietary.state === "ready" ? failedDietary.model.metrics.find((metric) => metric.label === "Open")?.value : null, 1);

  const undated = await loadAttention({
    viewer: facility,
    size: "M",
    facts: {
      ...shared,
      workOrders: async (id: string) => {
        if (id === "dietary") throw new Error("temporary read error");
        return [order({ dueAt: null })];
      },
      assetExceptions: async () => [{
        group: "Asset",
        status: "Assigned · R-7",
        temporal: "NotConfirmed" as const,
        unitId: "u",
        unitName: "2C",
        sourceHref: "/repairs/wo",
        availableActions: [],
        sortRank: 1,
        workOrderId: "wo",
      }],
    } as unknown as DashboardFactPack,
  });
  assert.equal((undated.attention ?? []).some((item) => item.href === "/repairs/wo" && (item.severity === "act_now" || item.severity === "due_soon")), false);

  const summary = viewer({
    ...facility,
    departmentAccess: { plant: "SUMMARY", dietary: "VIEW" },
  });
  const hidden = await loadAttention({
    viewer: summary,
    size: "M",
    facts: { ...shared, workOrders: async () => [row] } as unknown as DashboardFactPack,
  });
  assert.equal(hidden.state === "ready" ? hidden.model.lines.filter((line) => line.href === "/repairs/wo").length : 0, 0);

  const own = Array.from({ length: 80 }, (_, index) => order({ id: `own${index}`, dueAt: new Date(+NOW + index * 60_000) }));
  for (const row of own) row.workOrder.responsibleDepartmentId = "dietary";
  const foreign = order({ id: "foreign", dueAt: new Date(+NOW + 100 * 60_000) });
  const client = {
    repair: {
      count: async ({ where }: { where: { responsibleDepartmentId?: string; OR?: unknown[] } }) => {
        const source = where.responsibleDepartmentId
          ? [foreign, ...own].filter((item) => item.workOrder.responsibleDepartmentId === where.responsibleDepartmentId)
          : [foreign, ...own];
        return source.length;
      },
      findMany: async ({ where, take }: { where: { OR?: { responsibleDepartmentId?: string; requestingDepartmentId?: string }[] }; take: number }) => {
        const matched = [foreign, ...own].filter((item) =>
          where.OR?.some((clause) =>
            clause.responsibleDepartmentId === item.workOrder.responsibleDepartmentId
            || clause.requestingDepartmentId === item.workOrder.requestingDepartmentId,
          ),
        );
        return matched.slice(0, take).map((item) => item.workOrder);
      },
    },
  };
  const dietaryQueue = await queryWorkOrderQueue(client as never, { facilityId: "facility", departmentId: "dietary" });
  const plantQueue = await queryWorkOrderQueue(client as never, { facilityId: "facility", departmentId: "plant" });
  assert.equal(dietaryQueue.openCount, 80);
  assert.equal(plantQueue.openCount, 1);
  const card = await loadMaintenance({
    viewer: facility,
    size: "M",
    facts: {
      ...shared,
      workOrders: async (id: string) => Object.assign(
        (id === "dietary" ? dietaryQueue.rows : plantQueue.rows).map((workOrder) => ({
          workOrder,
          presentation: presentWorkOrder(workOrder),
        })),
        { openCount: id === "dietary" ? dietaryQueue.openCount : plantQueue.openCount, detailIncomplete: false },
      ),
    } as unknown as DashboardFactPack,
  });
  const glance = await loadGlance({
    viewer: facility,
    size: "M",
    facts: {
      ...shared,
      workOrders: async (id: string) => Object.assign(
        (id === "dietary" ? dietaryQueue.rows : plantQueue.rows).map((workOrder) => ({
          workOrder,
          presentation: presentWorkOrder(workOrder),
        })),
        { openCount: id === "dietary" ? dietaryQueue.openCount : plantQueue.openCount },
      ),
    } as unknown as DashboardFactPack,
  });
  assert.equal(card.state === "ready" ? card.model.metrics.find((metric) => metric.label === "Open")?.value : null, 81);
  assert.match(glance.state === "ready" ? glance.model.lines.find((line) => line.id === "dietary")?.detail ?? "" : "", /\b80 open repairs\b/);
});

test("a selected requester keeps status without counting a different department's repair", async () => {
  for (const departmentAccess of [{ plant: "VIEW", dietary: "MANAGE" }, { dietary: "MANAGE" }]) {
    const input = {
      viewer: viewer({
        scope: { kind: "DEPARTMENT", departmentId: "dietary" },
        scopeDepartmentIds: Object.keys(departmentAccess),
        departmentAccess,
      }),
      size: "M" as const,
      facts: facts({
        departmentIds: ["dietary"],
        workOrders: async () => [order({ assetId: null })],
      }),
    };
    const [card, attention] = await Promise.all([loadMaintenance(input), loadAttention(input)]);
    assert.equal(card.state, "quiet");
    const rows = attention.attention?.filter((item) => item.href === "/repairs/wo");
    assert.deepEqual(rows?.map((item) => [item.departmentId, item.severity]), [["dietary", "watch"]]);
  }
});

test("a denied owner read cannot be recovered as a detail link from the requester", async () => {
  for (const access of ["SUMMARY", "VIEW"]) {
    const input = {
      viewer: viewer({
        scope: { kind: "FACILITY" },
        scopeDepartmentIds: ["plant", "dietary"],
        departmentAccess: { plant: access, dietary: "VIEW" },
      }),
      size: "M" as const,
      facts: facts({
        departmentIds: ["plant", "dietary"],
        workOrders: async (id: string) => {
          if (id === "plant") throw Object.assign(new Error("denied"), { authorizationDenied: true });
          return [order({ assetId: null })];
        },
      }),
    };
    const [card, attention] = await Promise.all([loadMaintenance(input), loadAttention(input)]);
    assert.equal(card.state, "quiet", access);
    assert.doesNotMatch(JSON.stringify([card, attention]), /Repair cooler|R-7|\/repairs\/wo/, access);
  }
});

test("standalone equipment counts once with and without an independent repair", async () => {
  const outage = {
    group: "Equipment",
    status: "Out of service · COOL-1",
    temporal: "Late",
    unitId: "unit-2c",
    unitName: "2C",
    sourceHref: "/assets/eq",
    availableActions: [],
    sortRank: 475,
    assetId: "eq",
  };
  for (const orders of [[], [order({ assetId: null })]]) {
    const input = {
      viewer: viewer(),
      size: "M" as const,
      facts: facts({ assetExceptions: async () => [outage, { ...outage }], workOrders: async () => orders }),
    };
    const card = await loadMaintenance(input);
    assert.equal(card.state, "ready");
    if (card.state !== "ready") throw new Error("Expected the equipment outage on the card");
    assert.equal(card.model.metrics.find((metric) => metric.label === "Open")?.value, 1 + orders.length);
    assert.equal(card.model.lines.filter((line) => line.href === "/assets/eq").length, 1);
    const attention = await loadAttention(input);
    assert.ok(attention.attention?.some((item) => item.href === "/assets/eq" && item.severity === "act_now"));
  }
});

test("the only surviving repair exception belongs to its selected owner after a read failure", async () => {
  for (const plant of ["VIEW", "SUMMARY"]) {
    const input = {
      viewer: viewer({
        scope: { kind: "FACILITY" },
        scopeDepartmentIds: ["plant", "dietary"],
        departmentAccess: { plant, dietary: "MANAGE" },
      }),
      size: "M" as const,
      facts: facts({
        departmentIds: ["plant", "dietary"],
        workOrders: async () => { throw new Error("temporary read error"); },
        assetExceptions: async (id: string) => {
          if (id === "plant") throw new Error("temporary read error");
          return [{
            group: "Asset",
            status: "Assigned · R-7",
            temporal: "NotConfirmed",
            unitId: "unit-2c",
            unitName: "2C",
            sourceHref: "/repairs/wo",
            availableActions: [],
            sortRank: 492,
            workOrderId: "wo",
            workOrderOwnerDepartmentId: "plant",
          }];
        },
      }),
    };
    const [card, attention] = await Promise.all([loadMaintenance(input), loadAttention(input)]);
    if (plant === "SUMMARY") {
      assert.doesNotMatch(JSON.stringify([card, attention]), /R-7|\/repairs\/wo/);
      continue;
    }
    for (const result of [card, attention]) {
      assert.equal(result.state, "ready");
      if (result.state !== "ready") throw new Error("Expected partial results");
      assert.equal(result.model.lines.filter((line) => line.href === "/repairs/wo").length, 1);
      assert.ok(result.model.lines.some((line) => line.id === "maintenance-incomplete"));
    }
    assert.equal(attention.attention?.find((row) => row.href === "/repairs/wo")?.departmentId, "plant");
  }
});

test("the open queue is shared by the responsible department and does not grant a second identity", () => {
  const where = workOrderQueueWhere({ facilityId: "facility", departmentId: DEPARTMENT });
  assert.deepEqual(where.OR, [
    { responsibleDepartmentId: DEPARTMENT },
    { requestingDepartmentId: DEPARTMENT },
  ]);
  assert.equal(where.status.in.includes("CANCELLED"), false);
});
