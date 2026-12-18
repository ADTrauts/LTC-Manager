/**
 * A stored Preventive Maintenance check keeps its pinned version.
 * A draft, another plan, a missing row, or a mismatched id cannot supply the title,
 * procedure, category, evidence, or plan link, and cannot drop the check.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { preventiveMaintenancePlanHref } from "@/lib/department-administration";
import { presentPmRepairDetail } from "@/lib/preventive-maintenance/pm-context";
import type { PmRunRowInput } from "@/lib/preventive-maintenance/run-board";

const ZONE = "America/New_York";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const SCHEDULED = new Date("2026-12-14T00:00:00.000Z");
const UNAVAILABLE = "Pinned check unavailable";
const SUCCESSOR = "New successor motor";
const DEPARTMENT = "p";
const PLAN = "plan-motor";
const PIN = "pin-motor";

const require = createRequire(import.meta.url);
const authorityId = require.resolve("./authority.ts");
let allowed = true;
require.cache[authorityId] = {
  id: authorityId,
  filename: authorityId,
  loaded: true,
  exports: {
    resolvePmPlanAuthority: async () => ({
      canView: allowed,
      canManage: false,
      canSkip: allowed,
      canDraft: false,
      canPublish: false,
      canRetire: false,
      reason: null,
    }),
  },
} as NodeModule;
const { loadPmOccurrenceDetail, loadPmRunBoard } = require("./run-load.ts") as typeof import("./run-load");

const unit = { id: "north", name: "North" };
const room = { id: "2C", name: "Front Park" };
const asset = {
  id: "cooler",
  name: "Cooler",
  assetCode: "C1",
  status: "OPERATIONAL",
  unitId: unit.id,
  spaceId: "2D",
  unit,
  space: { id: "2D", name: "Delaware Park" },
};
const repair = {
  id: "vendorC",
  repairCode: "WO-vendorC",
  status: "ASSIGNED",
  assignedEmployeeId: "tech",
  priority: "MEDIUM",
  unitId: unit.id,
  spaceId: room.id,
  unit,
  space: room,
  assignedEmployee: { firstName: "Alex", lastName: "Tech" },
};

type VersionInput = {
  id?: string;
  planId?: string;
  status?: string;
  name?: string;
  evidence?: string;
  procedure?: string;
  category?: string;
};

function version(input: VersionInput) {
  return {
    id: input.id ?? PIN,
    planId: input.planId ?? PLAN,
    version: input.status === "PUBLISHED" && input.id !== PIN ? 4 : 3,
    name: input.name ?? "Inspect cooler motor",
    status: input.status ?? "SUPERSEDED",
    intervalMonths: 1,
    generationLeadDays: 2,
    priority: "MEDIUM",
    effectiveDate: new Date("2026-11-01T00:00:00.000Z"),
    anchorDate: SCHEDULED,
    maintenanceCategory: { label: input.category ?? "Cooling", archivedAt: null },
    procedureVersion: {
      version: 2,
      title: input.procedure ?? "Cooler procedure",
      article: { title: input.procedure ?? "Cooler procedure", category: "PROCEDURE" },
    },
    recordRequirements: [{ templateName: input.evidence ?? "Checklist motor", templateVersion: 1, catalogDefinitionId: "form" }],
  };
}

const successor = version({
  id: "new-motor",
  status: "PUBLISHED",
  name: SUCCESSOR,
  evidence: "Successor checklist",
  procedure: "Successor procedure",
  category: "Replacement",
});

function occurrence(input: VersionInput & { omitVersion?: boolean }) {
  const pin = input.omitVersion ? null : version(input);
  return {
    id: "motor",
    planId: PLAN,
    planVersionId: PIN,
    scheduledDate: SCHEDULED,
    status: "OPEN",
    skipReason: null,
    skippedAt: null,
    skippedByUser: null,
    completedAt: null,
    completedWorkOrderId: null,
    plan: { id: PLAN, facilityId: "f", departmentId: DEPARTMENT, status: "PUBLISHED", asset },
    planVersion: pin,
    workOrders: [repair],
  };
}

function storedRows(grouped: { [key: string]: unknown }): PmRunRowInput[] {
  return Object.values(grouped).filter(Array.isArray).flat().filter((row) => row.occurrenceId);
}

const writes: string[] = [];
let facts = [occurrence({})];

const client = {
  facility: { findFirst: async () => ({ timezone: ZONE }) },
  preventiveMaintenancePlan: {
    findMany: async () => facts.map((row) => ({
      ...row.plan,
      departmentId: DEPARTMENT,
      versions: row.planVersion?.status === "PUBLISHED" || row.planVersion?.status === "SUPERSEDED"
        ? [row.planVersion, successor]
        : [successor],
      occurrences: [row],
    })),
    count: async () => 1,
  },
  preventiveMaintenanceOccurrence: {
    findFirst: async () => facts[0] ?? null,
  },
  user: { count: async () => 1 },
};
for (const action of ["create", "update", "delete", "upsert", "createMany", "updateMany", "deleteMany"]) {
  for (const model of Object.keys(client)) {
    (client as Record<string, Record<string, unknown>>)[model][action] = async () => {
      writes.push(`${model}.${action}`);
      throw new Error(`Read attempted ${model}.${action}`);
    };
  }
}

const session = {
  role: "MANAGER",
  facilityId: "f",
  primaryDepartmentId: DEPARTMENT,
  authKind: "user",
  authMethod: "PASSWORD",
} as never;

async function detail() {
  return loadPmOccurrenceDetail(session, {
    facilityId: "f",
    departmentId: DEPARTMENT,
    occurrenceId: "motor",
    now: NOW,
    client: client as never,
  });
}

async function board() {
  return loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: DEPARTMENT,
    now: NOW,
    client: client as never,
  });
}

function repairContext(input: VersionInput & { omitVersion?: boolean }) {
  const row = occurrence(input);
  return presentPmRepairDetail({
    now: NOW,
    timeZone: ZONE,
    departmentId: DEPARTMENT,
    assetId: asset.id,
    repair: { id: repair.id, workOrderKind: "PREVENTIVE", unitId: unit.id, space: { id: room.id } },
    occurrence: {
      id: row.id,
      planId: row.planId,
      planVersionId: row.planVersionId,
      scheduledDate: row.scheduledDate,
      status: row.status,
      plan: { asset: { name: asset.name } },
      planVersion: row.planVersion,
    },
    authorizedRepairs: [{ id: repair.id, status: repair.status, spaceId: room.id, unitId: unit.id }],
  });
}

test("a published or superseded pin keeps its own title, evidence, and plan link", async () => {
  for (const [label, input, title] of [
    ["published", { status: "PUBLISHED", name: "Probe published", evidence: "Checklist published" }, "Probe published"],
    ["superseded", { name: "Probe superseded", evidence: "Checklist superseded" }, "Probe superseded"],
  ] as const) {
    facts = [occurrence(input)];
    const loaded = await detail();
    const rows = storedRows((await board()).grouped);
    const context = repairContext(input);
    assert.equal(loaded.row?.planName, title, label);
    assert.equal(loaded.row?.occurrenceId, "motor", label);
    assert.equal(loaded.row?.scheduledDate, "2026-12-14", label);
    assert.equal(loaded.row?.occurrenceStatus, "OPEN", label);
    assert.match(loaded.row?.locationLabel ?? "", /Front Park/, label);
    assert.equal(loaded.versionNumber, input.status === "PUBLISHED" ? 4 : 3, label);
    assert.equal(loaded.cadenceSummary, "Monthly", label);
    assert.equal(loaded.planHref, preventiveMaintenancePlanHref(DEPARTMENT, PLAN), label);
    assert.equal(loaded.row?.categoryLabel, "Cooling", label);
    assert.match(loaded.row?.procedureLabel ?? "", /Cooler procedure/, label);
    assert.equal(rows.length, 1, label);
    assert.equal(rows[0]?.planName, title, label);
    assert.equal(rows.some((row) => row.planName === SUCCESSOR), false, label);
    assert.equal(context?.planName, title, label);
    assert.deepEqual(context?.requirementLabels, [input.evidence ?? "Checklist superseded"], label);
    assert.equal(context?.occurrenceId, "motor", label);
  }
});

test("an unverified pin stays on the board without the successor or its evidence", async () => {
  facts = [occurrence({ name: "Probe superseded", evidence: "Checklist superseded" })];
  const valid = await board();
  assert.equal(valid.counts.overdue, 1);
  assert.equal(storedRows(valid.grouped)[0]?.planName, "Probe superseded");
  const cases = [
    ["other plan", { planId: "plan-other", name: "Probe other plan", evidence: "Checklist other plan" }],
    ["draft", { status: "DRAFT", name: "Probe draft", evidence: "Checklist draft" }],
    ["mismatched version", { id: "pin-other", name: "Probe mismatched", evidence: "Checklist mismatched" }],
    ["missing version", { omitVersion: true, name: "Probe missing", evidence: "Checklist missing" }],
  ] as const;
  for (const [label, input] of cases) {
    facts = [occurrence(input)];
    const loaded = await detail();
    const listed = await board();
    const rows = storedRows(listed.grouped);
    const encoded = JSON.stringify({ detail: loaded.row, rows, context: repairContext(input) });
    assert.equal(rows.length, 1, label);
    assert.equal(listed.counts.overdue, valid.counts.overdue, label);
    assert.equal(loaded.row?.occurrenceId, "motor", label);
    assert.equal(loaded.row?.scheduledDate, "2026-12-14", label);
    assert.equal(loaded.row?.occurrenceStatus, "OPEN", label);
    assert.match(loaded.row?.locationLabel ?? "", /Front Park/, label);
    assert.equal(loaded.row?.planName, UNAVAILABLE, label);
    assert.equal(rows[0]?.planName, UNAVAILABLE, label);
    assert.equal(loaded.planHref, null, label);
    assert.equal(loaded.versionNumber, null, label);
    assert.equal(loaded.cadenceSummary, null, label);
    assert.equal(loaded.row?.categoryLabel, null, label);
    assert.equal(loaded.row?.procedureLabel, null, label);
    assert.equal(loaded.row?.versionDetailsEligible, false, label);
    assert.equal(loaded.row?.planLinkEligible, false, label);
    assert.equal(encoded.includes(SUCCESSOR), false, label);
    assert.equal(encoded.includes(input.name ?? ""), false, label);
    assert.equal(encoded.includes(input.evidence ?? ""), false, label);
    const context = repairContext(input);
    assert.ok(context, label);
    assert.equal(context?.planName, UNAVAILABLE, label);
    assert.equal(context?.occurrenceId, "motor", label);
    assert.equal(context?.scheduledDate, "2026-12-14", label);
    assert.deepEqual(context?.requirementLabels, [], label);
    assert.equal(context?.procedureLabel, null, label);
    assert.equal(context?.categoryLabel, null, label);
    assert.deepEqual(context?.timeline?.relatedRepairIds, ["vendorC"], label);
  }
  assert.deepEqual(writes, []);
});

test("a restricted schedule viewer gains no check name, count, or plan link", async () => {
  facts = [occurrence({ status: "DRAFT", name: "Probe draft", evidence: "Checklist draft" })];
  allowed = false;
  try {
    const listed = await board();
    const loaded = await detail();
    assert.equal(listed.counts.overdue, 0);
    assert.equal(listed.publishedPlanCount, 0);
    assert.equal(storedRows(listed.grouped).length, 0);
    assert.equal(loaded.row, null);
    assert.equal(loaded.planHref, null);
    assert.equal(JSON.stringify({ listed, loaded }).includes("Probe draft"), false);
    assert.equal(JSON.stringify({ listed, loaded }).includes(SUCCESSOR), false);
  } finally {
    allowed = true;
  }
});

test("an authorized repair stays available when the pinned check cannot be verified", () => {
  const context = repairContext({
    planId: "plan-other",
    name: "Probe other plan",
    evidence: "Checklist other plan",
    procedure: "Secret procedure",
    category: "Secret category",
  });
  assert.equal(context?.occurrenceId, "motor");
  assert.equal(context?.scheduledDate, "2026-12-14");
  assert.equal(context?.occurrenceStatus, "OPEN");
  assert.deepEqual(context?.timeline?.relatedRepairIds, ["vendorC"]);
  assert.equal(context?.planName, UNAVAILABLE);
  assert.equal(JSON.stringify(context).includes("vendorC"), true);
  assert.equal(JSON.stringify(context).includes("Probe other plan"), false);
  assert.equal(JSON.stringify(context).includes("Checklist other plan"), false);
  assert.equal(JSON.stringify(context).includes("Secret procedure"), false);
  assert.equal(JSON.stringify(context).includes("Secret category"), false);
  assert.equal(JSON.stringify(context).includes(SUCCESSOR), false);
});
