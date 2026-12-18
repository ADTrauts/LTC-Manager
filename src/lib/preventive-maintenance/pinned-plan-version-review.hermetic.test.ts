/**
 * Queue, future-window, and board-order regressions for a stored plan version.
 * A draft or another plan cannot supply the title, a generation window, or a sort rank.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { PmRunBoard } from "@/components/plant-operations/pm-run-board";
import { presentPmRepairDetail } from "@/lib/preventive-maintenance/pm-context";

const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const ZONE = "America/New_York";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const UNAVAILABLE = "Pinned check unavailable";

function pick(row, select, include) {
  if (!row || (!select && !include)) return row;
  const out = select ? {} : { ...row };
  for (const [field, rule] of Object.entries(select || include)) {
    if (!rule) continue;
    const value = row[field];
    out[field] = Array.isArray(value)
      ? value.map((item) => pick(item, rule.select, rule.include))
      : pick(value, rule === true ? undefined : rule.select, rule === true ? undefined : rule.include);
  }
  return out;
}

const authorityId = require.resolve("./authority.ts");
require.cache[authorityId] = {
  id: authorityId,
  filename: authorityId,
  loaded: true,
  exports: {
    resolvePmPlanAuthority: async () => ({
      canView: true,
      canManage: false,
      canSkip: true,
      canDraft: false,
      canPublish: false,
      canRetire: false,
      reason: null,
    }),
  },
};
require.cache[require.resolve("@/lib/department-authority/asset-maintainers")] = {
  id: require.resolve("@/lib/department-authority/asset-maintainers"),
  filename: require.resolve("@/lib/department-authority/asset-maintainers"),
  loaded: true,
  exports: { repairCompanyWhere: async () => ({}), repairVendorExpenseVisible: async () => false },
};
require.cache[require.resolve("@/lib/session-employee")] = {
  id: require.resolve("@/lib/session-employee"),
  filename: require.resolve("@/lib/session-employee"),
  loaded: true,
  exports: { getOperationalEmployeeIdForSession: async () => null },
};
require.cache[require.resolve("@/lib/auth")] = {
  id: require.resolve("@/lib/auth"),
  filename: require.resolve("@/lib/auth"),
  loaded: true,
  exports: {
    getSession: async () => ({
      facilityId: "f",
      uid: "manager",
      role: "MANAGER",
      primaryDepartmentId: "p",
      authKind: "user",
      authMethod: "PASSWORD",
      scopeKind: "facility",
      name: "Manager",
    }),
    isPartnerFacilitySession: () => false,
  },
};
require.cache[require.resolve("@/lib/active-department-context")] = {
  id: require.resolve("@/lib/active-department-context"),
  filename: require.resolve("@/lib/active-department-context"),
  loaded: true,
  exports: { resolveActiveDepartmentForShell: async () => ({ activeDepartmentId: "p", showAllDepartmentNav: false }) },
};
require.cache[require.resolve("next/headers")] = {
  id: require.resolve("next/headers"),
  filename: require.resolve("next/headers"),
  loaded: true,
  exports: { cookies: async () => ({ get: () => undefined }) },
};
require.cache[require.resolve("next/cache")] = {
  id: require.resolve("next/cache"),
  filename: require.resolve("next/cache"),
  loaded: true,
  exports: { unstable_noStore() {} },
};

const unit = { id: "north", name: "North" };
const room = { id: "2C", name: "Front Park" };
const asset = {
  id: "cooler",
  assetCode: "C1",
  name: "Cooler",
  status: "OPERATIONAL",
  criticality: "ROUTINE",
  unitId: "north",
  spaceId: "2D",
  unit,
  space: { id: "2D", name: "Delaware Park" },
  department: { id: "p", name: "Plant Operations" },
  responsibleOrganization: null,
  vendor: null,
};
const writes = [];
let repairs = [];

function delegate(rows) {
  const findMany = async (query = {}) => (await read(rows, query));
  return {
    findMany,
    findFirst: async (query = {}) => (await findMany(query))[0] ?? null,
    findUnique: async (query = {}) => (await findMany(query))[0] ?? null,
    count: async (query = {}) => (await findMany(query)).length,
    create: async () => { writes.push("create"); throw new Error("read attempted a write"); },
    update: async () => { writes.push("update"); throw new Error("read attempted a write"); },
    delete: async () => { writes.push("delete"); throw new Error("read attempted a write"); },
  };
}
async function read(rows, query) {
  return rows().map((row) => pick(row, query.select, query.include));
}

const db = {
  facility: delegate(() => [{ id: "f", timezone: ZONE }]),
  department: delegate(() => [{ id: "p", key: "PLANT", name: "Plant Operations", isActive: true }]),
  unit: delegate(() => [unit]),
  unitSpace: delegate(() => [room]),
  asset: delegate(() => [asset]),
  vendor: delegate(() => []),
  repair: delegate(() => repairs),
  user: delegate(() => [{ id: "manager", facilityId: "f", isActive: true, primaryDepartmentId: "p" }]),
  employee: delegate(() => []),
  facilityDepartmentEntitlement: delegate(() => []),
  facilityBilling: delegate(() => []),
  departmentOperatorRelationship: delegate(() => []),
};
require.cache[require.resolve("@/lib/prisma")] = {
  id: require.resolve("@/lib/prisma"),
  filename: require.resolve("@/lib/prisma"),
  loaded: true,
  exports: { prisma: db },
};

const { loadPmOccurrenceDetail, loadPmRunBoard } = require("./run-load.ts");
const service = require("@/lib/asset-operations/work-order-service");
const QueuePage = require("../../app/(protected)/repairs/page.tsx").default;

const session = {
  facilityId: "f",
  uid: "manager",
  role: "MANAGER",
  primaryDepartmentId: "p",
  authKind: "user",
  authMethod: "PASSWORD",
  scopeKind: "facility",
  name: "Manager",
};

function version(input) {
  return {
    id: input.id ?? "pin-motor",
    planId: input.planId ?? "plan-motor",
    version: 3,
    name: input.name,
    status: input.status ?? "SUPERSEDED",
    intervalMonths: 1,
    generationLeadDays: input.lead ?? 2,
    priority: input.priority ?? "MEDIUM",
    effectiveDate: input.status === "DRAFT" ? null : new Date("2026-11-01T00:00:00.000Z"),
    anchorDate: new Date(`${input.date}T00:00:00.000Z`),
    maintenanceCategory: { label: "Cooling", archivedAt: null },
    procedureVersion: null,
    recordRequirements: [{ templateName: input.evidence ?? "Checklist", templateVersion: 1, catalogDefinitionId: "form" }],
  };
}

function occurrence(input) {
  const pin = version(input);
  const successor = { ...pin, id: "new-motor", planId: "plan-motor", status: "PUBLISHED", name: "New successor motor", version: 4, generationLeadDays: 2, priority: "LOW" };
  const job = {
    id: input.repairId ?? "vendorC",
    repairCode: `WO-${input.repairId ?? "vendorC"}`,
    title: "Service motor",
    description: "Verified repair text",
    status: input.assigned === false ? "OPEN" : "ASSIGNED",
    priority: "MEDIUM",
    workOrderKind: "PREVENTIVE",
    unitId: "north",
    unit,
    spaceId: "2C",
    space: room,
    assetId: "cooler",
    asset,
    responsibleDepartmentId: "p",
    requestingDepartmentId: "d",
    responsibleDepartment: { id: "p", name: "Plant Operations" },
    assignedEmployeeId: input.assigned === false ? null : "tech",
    assignedEmployee: input.assigned === false ? null : { firstName: "Alex", lastName: "Tech" },
    vendor: null,
    issue: null,
    maintenanceCategory: null,
    pmOccurrenceId: input.occurrenceId ?? "motor",
    dueAt: new Date("2026-12-17T05:00:00.000Z"),
    requestedAt: new Date("2026-12-14T04:55:00.000Z"),
  };
  const row = {
    id: input.occurrenceId ?? "motor",
    planId: "plan-motor",
    planVersionId: "pin-motor",
    scheduledDate: new Date(`${input.date}T00:00:00.000Z`),
    status: "OPEN",
    skipReason: null,
    skippedAt: null,
    skippedByUser: null,
    completedAt: null,
    plan: {
      id: "plan-motor",
      facilityId: "f",
      departmentId: "p",
      status: "PUBLISHED",
      asset,
      versions: input.kind === "valid" ? [pin, successor] : [successor],
    },
    planVersion: pin,
    workOrders: [job],
  };
  job.pmOccurrence = row;
  return { row, job };
}

function install(list) {
  const facts = list.map((item) => item.row);
  repairs = list.map((item) => item.job);
  db.preventiveMaintenanceOccurrence = delegate(() => facts);
  db.preventiveMaintenancePlan = delegate(() => facts.map((row) => ({ ...row.plan, occurrences: [row] })));
  db.facility.findFirst = async () => ({ timezone: ZONE });
}

function markup(board) {
  return renderToStaticMarkup(React.createElement(PmRunBoard, {
    departmentId: "p",
    publishedPlanCount: board.publishedPlanCount,
    canConfigure: true,
    canDraft: true,
    grouped: board.grouped,
    counts: board.counts,
    view: "attention",
  }));
}

const input = { facilityId: "f", departmentId: "p", now: NOW, client: db };

test("queue, list, and single repair reads use the verified plan title", async () => {
  for (const [label, kind, valid] of [
    ["published", "valid", true],
    ["superseded", "valid", true],
    ["other plan", "other", false],
    ["draft", "draft", false],
  ]) {
    const name = label === "published" ? "Probe published" : label === "superseded" ? "Probe superseded" : `Probe ${label}`;
    const status = label === "published" ? "PUBLISHED" : label === "draft" ? "DRAFT" : "SUPERSEDED";
    const planId = kind === "other" ? "plan-other" : "plan-motor";
    const built = occurrence({
      name,
      status,
      planId,
      date: "2026-12-14",
      kind: kind === "other" || kind === "draft" ? kind : "valid",
      evidence: `Checklist ${label}`,
    });
    if (label === "superseded") built.row.planVersion.status = "SUPERSEDED";
    install([built]);
    const expected = valid ? name : UNAVAILABLE;
    const element = await QueuePage({ searchParams: Promise.resolve({ status: "ALL" }) });
    const html = renderToStaticMarkup(element);
    assert.match(html, new RegExp(`Preventive Maintenance · ${expected} · Scheduled Dec 14, 2026`), label);
    assert.equal(html.includes(valid ? "Pinned check unavailable" : name), false, label);
    const listed = await service.listWorkOrders(session, input);
    const loaded = await service.loadWorkOrder(session, { ...input, repairId: "vendorC" });
    assert.equal(listed[0]?.preventive?.planName, expected, label);
    assert.equal(loaded.preventive?.planName, expected, label);
    assert.equal(listed[0]?.workOrder?.pmOccurrence?.planVersion?.name, expected, label);
    assert.equal(loaded.workOrder?.pmOccurrence?.planVersion?.name, expected, label);
    assert.deepEqual(
      [listed[0]?.workOrder?.id, listed.openCount, loaded.workOrder?.id, loaded.workOrder?.title],
      ["vendorC", 1, "vendorC", "Service motor"],
      label,
    );
  }
  assert.deepEqual(writes, []);
});

test("an unverified lead window cannot hide or duplicate a future check", async () => {
  for (const kind of ["valid", "draft", "other"]) {
    const seen = [];
    for (const lead of [2, 0]) {
      const built = occurrence({
        name: "Plan motor",
        date: "2026-12-17",
        lead,
        kind,
        status: kind === "draft" ? "DRAFT" : "SUPERSEDED",
        planId: kind === "other" ? "another-plan" : "plan-motor",
      });
      install([built]);
      const board = await loadPmRunBoard(session, input);
      const detail = await loadPmOccurrenceDetail(session, { ...input, occurrenceId: "motor" });
      const html = markup(board);
      const visible = kind !== "valid" || lead === 2;
      assert.deepEqual(
        [detail.row?.occurrenceId, detail.row?.scheduledDate, detail.row?.spaceId],
        ["motor", "2026-12-17", "2C"],
        `${kind} ${lead}`,
      );
      assert.equal(html.includes('data-testid="pm-run-row-motor"'), visible, `${kind} ${lead} row`);
      assert.equal(html.includes('data-testid="pm-run-empty"'), !visible, `${kind} ${lead} empty`);
      assert.deepEqual(detail.row?.workOrders?.map((row) => row.id), ["vendorC"], `${kind} ${lead}`);
      assert.equal(board.counts.needsConfiguration, 0, `${kind} ${lead}`);
      assert.equal(board.grouped.projected.some((row) => row.planId === "plan-motor" && row.scheduledDate === "2026-12-17"), false, `${kind} ${lead}`);
      if (kind === "valid") {
        assert.equal(board.counts.dueSoon, lead === 2 ? 1 : 0, `${kind} ${lead}`);
      } else {
        assert.equal(detail.row?.timeline?.entry.ownerStatusLabel, "Scheduled", `${kind} ${lead}`);
        const repairDetail = presentPmRepairDetail({
          now: NOW,
          timeZone: ZONE,
          departmentId: "p",
          assetId: "cooler",
          repair: { ...built.job, space: room },
          occurrence: built.row,
          authorizedRepairs: built.row.workOrders,
        });
        assert.equal(repairDetail?.timeline?.entry.ownerStatusLabel, "Scheduled", `${kind} ${lead}`);
        assert.equal(board.counts.dueSoon, 0, `${kind} ${lead}`);
        assert.equal(html.includes(UNAVAILABLE), true, `${kind} ${lead}`);
      }
      seen.push([board.counts.dueSoon, html.includes('data-testid="pm-run-row-motor"')]);
    }
    if (kind !== "valid") assert.deepEqual(seen[1], seen[0], kind);
  }
});

test("an unverified priority cannot reorder Due today, and a verified urgent check still can", async () => {
  for (const kind of ["valid", "draft", "other"]) {
    const order = [];
    for (const priority of ["MEDIUM", "URGENT"]) {
      const motor = occurrence({
        name: "Plan motor",
        occurrenceId: "motor",
        repairId: "motor",
        date: "2026-12-16",
        lead: 2,
        priority,
        assigned: false,
        kind,
        status: kind === "draft" ? "DRAFT" : "PUBLISHED",
        planId: kind === "other" ? "another-plan" : "plan-motor",
      });
      const fan = occurrence({
        name: "Plan fan",
        occurrenceId: "fan",
        repairId: "fan",
        date: "2026-12-16",
        lead: 2,
        priority: "HIGH",
        assigned: false,
        kind: "valid",
        status: "PUBLISHED",
        planId: "plan-fan",
      });
      fan.row.planId = "plan-fan";
      fan.row.plan.id = "plan-fan";
      fan.row.planVersion.id = "pin-fan";
      fan.row.planVersion.planId = "plan-fan";
      fan.row.planVersionId = "pin-fan";
      install([motor, fan]);
      const loaded = await loadPmRunBoard(session, input);
      assert.deepEqual([loaded.counts.dueToday, loaded.counts.unassigned], [2, 2], `${kind} ${priority}`);
      const ids = (group) => loaded.grouped[group].map((row) => row.occurrenceId);
      order.push([ids("dueToday"), ids("unassigned")]);
    }
    if (kind === "valid") {
      assert.deepEqual(order[0], [["fan", "motor"], ["fan", "motor"]]);
      assert.deepEqual(order[1], [["motor", "fan"], ["motor", "fan"]]);
    } else {
      assert.deepEqual(order[1][0], order[0][0], `${kind} due today`);
      assert.deepEqual(order[1][1], order[0][1], `${kind} unassigned`);
    }
  }
  assert.deepEqual(writes, []);
});
