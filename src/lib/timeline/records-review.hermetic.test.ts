/**
 * The four Records cases found after the first TL-02A projection.
 * Synthetic facts only. No database connection.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { presentRunLogRequirement } from "@/lib/canonical-logs/run-presentation";
import { resolveLogRequirementsForAttachment } from "@/lib/canonical-logs/resolve-log-requirements";
import { loadRecords, loadRecordsSummary } from "@/lib/dashboard/cards/load";
import { presentAttention } from "@/lib/dashboard/cards/present";
import { mergeAttentionItems } from "@/lib/dashboard/attention";
import { attentionFromRecords } from "@/lib/dashboard/attention-mappers/records";
import { attentionFromRuntimeLocations } from "@/lib/dashboard/attention-mappers/runtime-locations";
import { createDashboardFactPack } from "@/lib/dashboard/facts";
import { composeEmployeeRuntimeFlow } from "@/lib/employee-runtime-flow/compose";
import { presentEmployeeRuntimeExperience } from "@/lib/employee-runtime-flow/present";
import { offlineActionForJobFlowItem } from "@/lib/employee-runtime-flow/serialize-offline";
import { deriveRuntimeLocationAnswers } from "@/lib/runtime-location-state/answers";
import { deriveRuntimeExceptions } from "@/lib/runtime-location-state/exceptions";
import { summarizeRuntimeEvidence } from "@/lib/runtime-location-state/evidence";
import { deriveRuntimeNextEvent } from "@/lib/runtime-location-state/next-event";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";

const departmentId = "dietary";
const unitId = "u";
const facilityId = "pilot";
const name = "Food Temperature";
const timezone = "America/New_York";
const now = new Date("2026-12-14T17:08:00.000Z");

function attachmentFor(spaceId: string, endLocal: string, department = departmentId) {
  return {
    spaceId,
    unitId,
    departmentId: department,
    facilityId,
    id: `a-${department}-${spaceId}`,
    stableKey: `temp-${department}-${spaceId}`,
    catalogStableKey: "food-temp",
    catalogVersion: 1,
    status: "ACTIVE",
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: null,
    timingMode: "DAILY_WINDOWS",
    targetKind: "SPACE",
    allowAdHoc: false,
    cycleSelections: [],
    dailyWindows: [{ label: "Lunch", startLocal: "11:00", endLocal, displaySequence: 1 }],
    catalogDefinition: {
      id: "catalog",
      status: "PUBLISHED",
      name,
      fields: [{ fieldType: "TEMPERATURE" }],
    },
  };
}

function make(spaceId: string, endLocal: string, operationalDateKey = "2026-12-14") {
  const location = { spaceId, unitId, departmentId, facilityId };
  const attachment = attachmentFor(spaceId, endLocal);
  const [requirement] = resolveLogRequirementsForAttachment({
    attachment: attachment as never,
    operationalDateKey,
    now,
    facilityTimezone: timezone,
    publishedCycles: [],
    existingRecords: [],
  });
  assert.ok(requirement);
  const run = presentRunLogRequirement({
    requirement,
    catalogDefinitionName: name,
    targetLabel: `Room ${spaceId}`,
    isManager: false,
    timelineMode: operationalDateKey === "2026-12-14" ? "operational" : "forecast",
  });
  const state = {
    identity: { location, displayName: spaceId, hierarchy: { unitName: "Front Park" } },
    program: { locationProgram: { teams: [] } },
    coverage: { slots: [] },
    assets: { issuesAffectingOperation: [] },
    milestones: { items: [] },
    operation: {
      state: "ACTIVE",
      current: { label: "Lunch", cycleStableKey: "lunch", window: { end: null, endsAt: null } },
      upcoming: null,
    },
    evidence: summarizeRuntimeEvidence([requirement]),
    asOf: { operationalDateKey, timezone, now },
  } as unknown as RuntimeLocationState;
  state.next = deriveRuntimeNextEvent(state);
  state.exceptions = deriveRuntimeExceptions(state);
  state.answers = deriveRuntimeLocationAnswers(state);
  return { state, run, attachment };
}

const rooms = [make("2C", "12:00"), make("2D", "11:30")];
const states = rooms.map((room) => room.state);
const requirements = rooms.map((room) => room.run);

test("Needs attention keeps each room's deadline, earlier first", () => {
  const records = attentionFromRecords({ departmentId, engine: "CANONICAL", states, requirements });
  const merged = mergeAttentionItems(attentionFromRuntimeLocations(states), records);
  const reversed = mergeAttentionItems(records, attentionFromRuntimeLocations(states));
  const pairs = (rows: { locationId: string | null; dueAt: string | null }[]) =>
    rows.map((row) => [row.locationId, row.dueAt]);
  const expected = [
    ["2D", "2026-12-14T16:30:00.000Z"],
    ["2C", "2026-12-14T17:00:00.000Z"],
  ];
  assert.deepEqual(pairs(merged), expected);
  assert.deepEqual(pairs(reversed), expected);
  assert.deepEqual(pairs(presentAttention(merged).attention ?? []), expected);
  assert.equal(merged[0]?.id, "location:2D");
  assert.equal(merged[0]?.source, "location");
  assert.equal(merged[1]?.id, "location:2C");
});

function matchesAttachment(row: { departmentId: string; spaceId: string | null }, where: {
  departmentId?: string;
  spaceId?: { in?: string[] };
  effectiveFrom?: { lte?: Date };
}) {
  if (!where.effectiveFrom?.lte) return false;
  if (where.departmentId && row.departmentId !== where.departmentId) return false;
  if (where.spaceId?.in && (row.spaceId == null || !where.spaceId.in.includes(row.spaceId))) return false;
  return true;
}

test("team, empty, department, and other-department Records reads use the owner target", async () => {
  const previous = process.env.CANONICAL_LOGS_ENABLED;
  process.env.CANONICAL_LOGS_ENABLED = "true";
  const departmentWide = {
    ...attachmentFor("dept", "12:00"),
    id: "a-dept",
    targetKind: "DEPARTMENT",
    spaceId: null,
  };
  const otherDepartment = attachmentFor("2C", "12:00", "nursing");
  const roomAttachments = [rooms[0]!.attachment, rooms[1]!.attachment];
  const catalog = [...roomAttachments, departmentWide, otherDepartment];
  try {
    async function inspect(scope: { kind: "TEAM"; departmentId: string; roomIds: string[]; teamIds: string[] } | { kind: "DEPARTMENT"; departmentId: string }, expected: number) {
      const role = "SUPERVISOR" as const;
      const viewer = {
        scope,
        role,
        session: { role, facilityId, authKind: "user" as const },
        facilityId,
        scopeDepartmentIds: [departmentId],
        departments: [{ id: departmentId, key: "DIETARY" }],
      };
      let queried: { departmentId?: string; spaceId?: { in?: string[] } } | null = null;
      const facts = createDashboardFactPack(viewer as never, {
        now: () => now,
        loadLocationsView: async () => ({ enabled: true, error: null, view: { diagnostics: [] } }),
        collectActionableLandingSpaces: () => ({ refs: states.map((state) => state.identity.location) }),
        loadRuntimeLocationStates: async ({ spaceRefs }: { spaceRefs: { spaceId: string }[] }) => ({
          states: states.filter((state) => spaceRefs.some((ref) => ref.spaceId === state.identity.location.spaceId)),
        }),
        db: {
          facility: { findUnique: async () => ({ timezone, organizationId: "pilot" }) },
          departmentOperatorRelationship: { findMany: async () => [] },
          departmentOperationalCycle: { findMany: async () => [] },
          operationalEvidenceRecord: { findMany: async () => [] },
          unitSpace: { findFirst: async ({ where }: { where: { id: string } }) => ({ name: where.id, responsibilities: [] }) },
          logAttachment: {
            findMany: async ({ where }: { where: { departmentId?: string; spaceId?: { in?: string[] }; effectiveFrom?: { lte?: Date } } }) => {
              if (where.effectiveFrom?.lte) queried = where;
              return roomAttachments.filter((row) => matchesAttachment(row, where));
            },
          },
        },
      } as never);
      facts.capabilities = async () => new Map([[departmentId, { has: new Set(["records.canonical"]) }]]);
      const result = await loadRecords({ viewer: viewer as never, facts });
      const summary = await loadRecordsSummary({ viewer: viewer as never, facts });
      const count = Number(summary.model?.metrics?.find((metric) => metric.label === "Overdue")?.value ?? 0);
      const links = (result.model?.lines ?? []).map((row) => row.href);
      const total = Number(result.model?.metrics?.find((metric) => metric.label === "Overdue")?.value ?? 0);
      assert.equal(count, expected, JSON.stringify(scope));
      assert.equal(total, expected);
      assert.equal(links.length, expected);
      assert.ok(queried);
      assert.equal(queried.departmentId, departmentId);
      if (scope.kind === "TEAM") assert.deepEqual(queried.spaceId?.in, scope.roomIds);
      else assert.equal(queried.spaceId, undefined);
      const selected = catalog.filter((row) => matchesAttachment(row, queried!));
      assert.equal(selected.some((row) => row.departmentId === "nursing"), false);
      if (scope.kind === "DEPARTMENT") assert.equal(selected.some((row) => row.targetKind === "DEPARTMENT"), true);
      if (scope.kind === "TEAM") assert.equal(selected.some((row) => row.targetKind === "DEPARTMENT"), false);
    }

    await inspect({ kind: "TEAM", departmentId, roomIds: ["2C"], teamIds: ["t"] }, 1);
    await inspect({ kind: "TEAM", departmentId, roomIds: [], teamIds: ["t"] }, 0);
    await inspect({ kind: "DEPARTMENT", departmentId }, 2);
  } finally {
    if (previous === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
    else process.env.CANONICAL_LOGS_ENABLED = previous;
  }
});

test("a future Record stays read-only, and today's Record still starts", () => {
  const today = employeeFor(rooms[0]!.state);
  assert.equal(today.flow.next.sourceId, rooms[0]!.run.requirementKey);
  assert.match(today.view.next?.href ?? "", /\/staffing\/logs\/open/);

  const future = make("2C", "12:00", "2026-12-15");
  const employee = employeeFor(future.state);
  assert.equal(future.state.next?.kind, "evidence_window");
  assert.equal(employee.flow.items[0]?.acceptsCompletion, false);
  assert.equal(offlineActionForJobFlowItem(employee.flow.items[0]!), null);
  assert.equal(employee.flow.next.kind, "none");
  assert.equal(employee.view.next?.href ?? null, null);
  assert.equal(employee.view.locationNext?.label, "Food Temperature");
});

function employeeFor(state: RuntimeLocationState) {
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    templateEvidence: [],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId,
      unitName: "2C",
      scopeKind: "SPACES",
      status: "ACTIVE",
      startsAt: new Date("2026-12-14T12:00:00.000Z"),
      endsAt: new Date("2026-12-15T00:30:00.000Z"),
    },
    upcomingAssignment: null,
    assignmentLocations: [{ unitSpaceId: "2C", unitId }],
    spaceRefs: [state.identity.location],
    states: [state],
  });
  const view = presentEmployeeRuntimeExperience({
    flow,
    grain: "space",
    spaceId: "2C",
    landingUnitId: unitId,
    timezone,
  });
  return { flow, view };
}
