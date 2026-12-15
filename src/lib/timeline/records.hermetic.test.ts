import assert from "node:assert/strict";
import test from "node:test";

import { presentRunLogRequirement } from "@/lib/canonical-logs/run-presentation";
import { resolveLogRequirementsForAttachment } from "@/lib/canonical-logs/resolve-log-requirements";
import { attentionFromRecords } from "@/lib/dashboard/attention-mappers/records";
import { presentRecords } from "@/lib/dashboard/cards/present";
import { composeEmployeeRuntimeFlow } from "@/lib/employee-runtime-flow/compose";
import { presentEmployeeRuntimeExperience } from "@/lib/employee-runtime-flow/present";
import {
  offlineActionForJobFlowItem,
  serializeEmployeeRuntimeEvidenceContext,
} from "@/lib/employee-runtime-flow/serialize-offline";
import type { EvidenceRequirement } from "@/lib/operational-evidence/types";
import { buildLogRequirementKey } from "@/lib/logs-architecture/requirement-key";
import { summarizeRuntimeEvidence } from "@/lib/runtime-location-state/evidence";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";

import { presentTimelineScope } from "./scope";
import { projectRecordRequirement } from "./project-record";

const DATE = "2026-12-14";
const ZONE = "America/New_York";
const NOW = new Date("2026-12-14T17:08:00.000Z");
const NOON = "2026-12-14T17:00:00.000Z";
const DEPARTMENT = "dietary";
const UNIT = "u";
const SPACE = "s7";
const NAME = "Food Temperature";

const attachment = {
  facilityId: "pilot",
  departmentId: DEPARTMENT,
  unitId: UNIT,
  spaceId: SPACE,
  id: "a",
  stableKey: "temp-2c",
  catalogStableKey: "food-temp",
  catalogVersion: 1,
  status: "ACTIVE" as const,
  effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
  effectiveTo: null,
  timingMode: "DAILY_WINDOWS" as const,
  targetKind: "SPACE" as const,
  allowAdHoc: false,
  cycleSelections: [],
  dailyWindows: [{ label: "Lunch", startLocal: "11:30", endLocal: "12:00", displaySequence: 1 }],
  catalogDefinition: {
    id: "catalog",
    status: "PUBLISHED" as const,
    name: NAME,
    fields: [{ fieldType: "TEMPERATURE" as const }],
  },
};

function loadRequirement(existingRecords: Array<{ id: string; status: string; requirementKey: string; logRequirementKey: string }>) {
  return resolveLogRequirementsForAttachment({
    attachment,
    operationalDateKey: DATE,
    now: NOW,
    facilityTimezone: ZONE,
    publishedCycles: [],
    existingRecords,
  })[0]!;
}

const openRequirement = loadRequirement([]);
const REQUIREMENT_KEY = openRequirement.requirementKey;

const secondSide = {
  kind: "KEY_TIME" as const,
  cycleStableKey: "side",
  label: "Second side",
  canonical: true,
  statusKey: "upcoming",
  acceptsCompletion: true,
  timing: { configured: "12:30", expectedToday: "12:30", adjusted: null, actual: null },
  occurrence: {
    serviceDate: DATE,
    expectationId: "exp-side",
    occurrenceKey: "key-point:2026-12-14:exp-side",
    departmentId: DEPARTMENT,
    cycleId: "side",
    cycleVersion: 1,
  },
};

function flowFor(status: string | null) {
  const requirement = loadRequirement(
    status
      ? [{ id: "e1", status, requirementKey: REQUIREMENT_KEY, logRequirementKey: REQUIREMENT_KEY }]
      : [],
  );
  const evidence = summarizeRuntimeEvidence([requirement]);
  const state = {
    identity: {
      location: { departmentId: DEPARTMENT, unitId: UNIT, spaceId: SPACE, facilityId: "pilot" },
      displayName: "2C Servery",
      hierarchy: { unitName: "2C Front Park" },
    },
    asOf: { operationalDateKey: DATE, timezone: ZONE, now: NOW },
    evidence,
    operation: { state: "ACTIVE", current: { label: "Lunch", cycleStableKey: "lunch" } },
    milestones: { items: [secondSide] },
    assets: { issuesAffectingOperation: [] },
    next: {
      kind: "key_time",
      at: new Date("2026-12-14T17:30:00.000Z"),
      label: secondSide.label,
      sourceId: secondSide.occurrence.occurrenceKey,
    },
  } as unknown as RuntimeLocationState;
  const run = presentRunLogRequirement({
    requirement,
    catalogDefinitionName: NAME,
    localDisplayLabel: null,
    localInstructions: null,
    catalogInstructions: null,
    targetLabel: "2C Servery",
    isManager: false,
  });
  const inputs = { departmentId: DEPARTMENT, engine: "CANONICAL" as const, states: [state], requirements: [run] };
  const both = attentionFromRecords(inputs);
  const single = attentionFromRecords({ ...inputs, states: [] });
  const dashboard = presentRecords({ ...inputs, departmentIds: [DEPARTMENT], mode: "summary" });
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    templateEvidence: [],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: UNIT,
      unitName: "2C",
      scopeKind: "SPACES",
      status: "ACTIVE",
      startsAt: new Date("2026-12-14T12:00:00.000Z"),
      endsAt: new Date("2026-12-15T00:30:00.000Z"),
    },
    upcomingAssignment: null,
    assignmentLocations: [{ unitSpaceId: SPACE, unitId: UNIT }],
    spaceRefs: [{ departmentId: DEPARTMENT, unitId: UNIT, spaceId: SPACE, facilityId: "pilot" }],
    states: [state],
  });
  const view = presentEmployeeRuntimeExperience({
    flow,
    grain: "space",
    spaceId: SPACE,
    landingUnitId: UNIT,
    timezone: ZONE,
  });
  const row = view.evidenceGroups.flatMap((group) => group.items).find((item) => item.label === NAME);
  const job = flow.items.find((item) => item.ownerKind === "RECORD_REQUIREMENT");
  const openInBundle =
    serializeEmployeeRuntimeEvidenceContext(flow, NOW.toISOString())?.requirements.some(
      (item) => item.requirementKey === REQUIREMENT_KEY,
    ) ?? false;
  return { requirement, evidence, run, both, single, dashboard, flow, view, row, job, openInBundle };
}

test("a Record keeps one dated key, and a saved exception closes employee execution", () => {
  for (const status of [null, "COMPLETED", "COMPLETED_WITH_CORRECTIVE_ACTION", "NEEDS_REVIEW"] as const) {
    const result = flowFor(status);
    const closed = Boolean(status);
    assert.equal(result.requirement.requirementKey, REQUIREMENT_KEY);
    assert.equal(result.evidence.items[0]?.requirementKey, REQUIREMENT_KEY);
    assert.equal(result.job?.ownerId, REQUIREMENT_KEY);
    assert.equal(result.evidence.completed.length, Number(closed));
    assert.equal(result.evidence.overdue.length, Number(!closed));
    assert.equal(
      Number(result.dashboard.model.metrics.find((metric) => metric.label === "Overdue")?.value),
      Number(!closed),
    );
    assert.equal(result.requirement.needsSupervisorReview, status === "NEEDS_REVIEW");
    if (closed) {
      assert.equal(result.flow.next.sourceId, "key-point:2026-12-14:exp-side");
      assert.equal(result.view.next?.label, "Second side");
      assert.equal(result.row?.href, "/staffing/logs/records/e1");
      assert.notEqual(result.row?.actionLabel, "Start");
      assert.equal(result.row?.actionLabel, "View");
      assert.equal(offlineActionForJobFlowItem(result.job!), null);
      assert.equal(result.openInBundle, false);
      if (status !== "COMPLETED") {
        assert.equal(result.both.length, 1);
        assert.equal(result.both[0]?.severity, "watch");
      }
      assert.equal(result.run.primaryActionLabel, "View record");
    } else {
      assert.equal(result.flow.next.kind, "overdue_evidence");
      assert.equal(result.flow.next.sourceId, REQUIREMENT_KEY);
      assert.equal(result.view.next?.label, NAME);
      assert.equal(result.row?.actionLabel, "Start");
      assert.equal(result.both.length, 1);
      assert.equal(result.both[0]?.severity, "act_now");
      assert.equal(result.both[0]?.dueAt, NOON);
      assert.equal(result.single[0]?.dueAt, NOON);
      assert.equal(result.run.primaryActionLabel, "Record temperature");
    }
  }
});

test("a lone closed exception has no Start, and a separate follow-up keeps its own key", () => {
  const saved = flowFor("NEEDS_REVIEW");
  const closedState = {
    identity: {
      location: { departmentId: DEPARTMENT, unitId: UNIT, spaceId: SPACE, facilityId: "pilot" },
      displayName: "2C Servery",
      hierarchy: { unitName: "2C Front Park" },
    },
    asOf: { operationalDateKey: DATE, timezone: ZONE, now: NOW },
    evidence: summarizeRuntimeEvidence([
      loadRequirement([
        { id: "e1", status: "COMPLETED_WITH_CORRECTIVE_ACTION", requirementKey: REQUIREMENT_KEY, logRequirementKey: REQUIREMENT_KEY },
      ]),
    ]),
    operation: { state: "ACTIVE", current: { label: "Lunch", cycleStableKey: "lunch" } },
    milestones: { items: [] },
    assets: { issuesAffectingOperation: [] },
    next: null,
  } as unknown as RuntimeLocationState;
  const lone = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    templateEvidence: [],
    currentAssignment: saved.flow.currentAssignment,
    upcomingAssignment: null,
    assignmentLocations: [{ unitSpaceId: SPACE, unitId: UNIT }],
    spaceRefs: [{ departmentId: DEPARTMENT, unitId: UNIT, spaceId: SPACE, facilityId: "pilot" }],
    states: [closedState],
  });
  const loneView = presentEmployeeRuntimeExperience({
    flow: lone,
    grain: "space",
    spaceId: SPACE,
    landingUnitId: UNIT,
    timezone: ZONE,
  });
  assert.equal(lone.next.kind, "none");
  const loneRow = loneView.evidenceGroups.flatMap((group) => group.items).find((item) => item.label === NAME);
  assert.equal(loneRow?.actionLabel, "View");
  assert.equal(loneRow?.href, "/staffing/logs/records/e1");

  const followUp = {
    requirementKey: "followup|e1|temp",
    state: "NEEDS_REVIEW",
    stateLabel: "Needs review",
    operationalDateKey: DATE,
    templateId: "tpl",
    templateStableKey: "temp",
    templateVersion: 1,
    templateName: "Corrective temperature",
    purposeType: "LOG",
    scheduleKind: "ONCE_PER_OPERATIONAL_DATE",
    cycleStableKey: null,
    cycleLabel: null,
    windowStartLocal: null,
    windowEndLocal: null,
    windowStartsAt: null,
    windowEndsAt: null,
    unitId: UNIT,
    spaceId: SPACE,
    assetId: null,
    assetType: null,
    spaceType: null,
    recordId: null,
    recordStatus: null,
    fields: [],
    instructions: null,
  } as EvidenceRequirement;
  const withFollowUp = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    templateEvidence: [followUp],
    currentAssignment: saved.flow.currentAssignment,
    upcomingAssignment: null,
    assignmentLocations: [{ unitSpaceId: SPACE, unitId: UNIT }],
    spaceRefs: [{ departmentId: DEPARTMENT, unitId: UNIT, spaceId: SPACE, facilityId: "pilot" }],
    states: [],
  });
  assert.equal(withFollowUp.next.label, "Corrective temperature");
  assert.equal(withFollowUp.next.sourceId, "followup|e1|temp");
  assert.notEqual(withFollowUp.next.sourceId, REQUIREMENT_KEY);
});

test("the same Record label stays distinct across date, window, room, and department", () => {
  const base = {
    attachmentStableKey: "temp-2c",
    catalogStableKey: "food-temp",
    scheduleKind: "FIXED_DAILY_WINDOW" as const,
    windowStartLocal: "11:30",
    windowEndLocal: "12:00",
    operationalDateKey: DATE,
  };
  const keys = [
    buildLogRequirementKey({ ...base, target: { kind: "SPACE", spaceId: SPACE } }),
    buildLogRequirementKey({ ...base, operationalDateKey: "2026-12-15", target: { kind: "SPACE", spaceId: SPACE } }),
    buildLogRequirementKey({
      ...base,
      windowStartLocal: "16:30",
      windowEndLocal: "17:00",
      target: { kind: "SPACE", spaceId: SPACE },
    }),
    buildLogRequirementKey({ ...base, target: { kind: "SPACE", spaceId: "s8" } }),
    buildLogRequirementKey({ ...base, target: { kind: "DEPARTMENT", departmentId: "nursing" } }),
  ];
  assert.equal(new Set(keys).size, keys.length);
  for (const key of keys) {
    const entry = projectRecordRequirement({
      requirementKey: key,
      productState: "OVERDUE",
      needsSupervisorReview: false,
      serviceDate: DATE,
      departmentId: DEPARTMENT,
      placeId: SPACE,
      attachmentId: "a",
      recordId: null,
      label: NAME,
    });
    assert.equal(entry.identity.occurrenceKey, key);
    assert.equal(entry.identity.ownerKind, "RECORD_REQUIREMENT");
  }
});

test("a shared Record target counts once, and another department stays out of scope", () => {
  const sharedKey = buildLogRequirementKey({
    attachmentStableKey: "temp-shared",
    catalogStableKey: "food-temp",
    scheduleKind: "FIXED_DAILY_WINDOW",
    windowStartLocal: "11:30",
    windowEndLocal: "12:00",
    target: { kind: "DEPARTMENT", departmentId: DEPARTMENT },
    operationalDateKey: DATE,
  });
  const evidence = {
    requirementKey: sharedKey,
    attachmentId: "shared",
    catalogStableKey: "food-temp",
    displayName: NAME,
    productState: "OVERDUE" as const,
    cycleStableKey: null,
    window: { start: "11:30", end: "12:00", endsAt: new Date(NOON) },
    recordId: null,
    href: null,
    needsSupervisorReview: false,
  };
  const state = (spaceId: string, departmentId: string) =>
    ({
      identity: {
        location: { spaceId, unitId: UNIT, departmentId, facilityId: "pilot" },
        displayName: spaceId,
      },
      evidence: { items: [evidence] },
      asOf: { operationalDateKey: DATE, timezone: ZONE, now: NOW },
    }) as RuntimeLocationState;
  const rows = attentionFromRecords({
    departmentId: DEPARTMENT,
    engine: "CANONICAL",
    states: [state(SPACE, DEPARTMENT), state("s8", DEPARTMENT), state("other", "nursing")],
    requirements: [],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.id, `records:${sharedKey}`);
  assert.equal(rows[0]?.dueAt, NOON);
  assert.equal(rows[0]?.locationId, SPACE);
});

test("a missing Record keeps its deadline from the requirement, the location instant, or both", () => {
  const requirement = presentRunLogRequirement({
    requirement: openRequirement,
    catalogDefinitionName: NAME,
    localDisplayLabel: null,
    localInstructions: null,
    catalogInstructions: null,
    targetLabel: "2C Servery",
    isManager: false,
  });
  const fromRun = attentionFromRecords({
    departmentId: DEPARTMENT,
    engine: "CANONICAL",
    states: [],
    requirements: [requirement],
  });
  const located = {
    identity: {
      location: { spaceId: SPACE, unitId: UNIT, departmentId: DEPARTMENT, facilityId: "pilot" },
      displayName: "2C Servery",
    },
    asOf: { operationalDateKey: DATE, timezone: ZONE, now: NOW },
    evidence: {
      items: [
        {
          requirementKey: REQUIREMENT_KEY,
          attachmentId: "a",
          catalogStableKey: "food-temp",
          displayName: NAME,
          productState: "OVERDUE" as const,
          cycleStableKey: null,
          window: { start: "11:30", end: "12:00", endsAt: new Date(NOON) },
          recordId: null,
          href: null,
          needsSupervisorReview: false,
        },
      ],
    },
  } as RuntimeLocationState;
  const fromLocation = attentionFromRecords({
    departmentId: DEPARTMENT,
    engine: "CANONICAL",
    states: [located],
    requirements: [],
  });
  const fromBoth = attentionFromRecords({
    departmentId: DEPARTMENT,
    engine: "CANONICAL",
    states: [located],
    requirements: [requirement],
  });
  assert.equal(fromRun.length, 1);
  assert.equal(fromLocation.length, 1);
  assert.equal(fromBoth.length, 1);
  assert.equal(fromRun[0]?.dueAt, NOON);
  assert.equal(fromLocation[0]?.dueAt, NOON);
  assert.equal(fromBoth[0]?.dueAt, NOON);
  assert.equal(fromBoth[0]?.locationId, SPACE);
});

test("forecast and historical Records are read-only, and a supplied instant is kept", () => {
  const supplied = new Date("2026-12-15T06:00:00.000Z");
  const forecast = projectRecordRequirement({
    requirementKey: REQUIREMENT_KEY,
    productState: "UPCOMING",
    needsSupervisorReview: false,
    serviceDate: "2026-12-15",
    mode: "forecast",
    departmentId: DEPARTMENT,
    placeId: SPACE,
    attachmentId: "a",
    recordId: "should-not-stick",
    label: NAME,
    windowEndsAt: supplied,
  });
  assert.equal(forecast.factKind, "forecast");
  assert.equal(forecast.identity.occurrenceId, null);
  assert.equal(forecast.acceptsCompletion, false);
  assert.equal(forecast.executionOpen, false);
  assert.equal(forecast.timing.effectiveInstant, supplied);

  const historical = projectRecordRequirement({
    requirementKey: REQUIREMENT_KEY,
    productState: "OVERDUE",
    needsSupervisorReview: true,
    serviceDate: "2026-12-13",
    mode: "historical",
    departmentId: DEPARTMENT,
    placeId: SPACE,
    attachmentId: "a",
    recordId: null,
    label: NAME,
    windowEndsAt: new Date(NOON),
  });
  assert.equal(historical.executionOpen, true);
  assert.equal(historical.acceptsCompletion, false);
  assert.equal(historical.reviewRequired, true);
  assert.equal(historical.timing.effectiveInstant?.toISOString(), NOON);

  const run = presentRunLogRequirement({
    requirement: { ...openRequirement, operationalDateKey: "2026-12-13" },
    catalogDefinitionName: NAME,
    localDisplayLabel: null,
    localInstructions: null,
    catalogInstructions: null,
    targetLabel: "2C Servery",
    isManager: false,
    timelineMode: "historical",
  });
  assert.equal(run.primaryActionLabel, null);
  assert.equal(run.openHref, null);
});

test("an evaluated Record day with no facts is empty, and unavailable scopes are not", () => {
  const entry = projectRecordRequirement({
    requirementKey: REQUIREMENT_KEY,
    productState: "DUE",
    needsSupervisorReview: false,
    serviceDate: DATE,
    departmentId: DEPARTMENT,
    placeId: SPACE,
    attachmentId: "a",
    recordId: null,
    label: NAME,
  });
  assert.equal(presentTimelineScope({ availability: "evaluated", entries: [] }).isEmpty, true);
  assert.equal(presentTimelineScope({ availability: "unauthorized", entries: [] }).isEmpty, false);
  assert.equal(presentTimelineScope({ availability: "unavailable", entries: [] }).isEmpty, false);
  const scoped = presentTimelineScope({ availability: "evaluated", entries: [entry] });
  assert.equal(scoped.isEmpty, false);
  assert.equal(scoped.entries[0]?.identity.occurrenceKey, REQUIREMENT_KEY);
});

test("another room's Record is outside the assigned scope", () => {
  const other = flowFor(null);
  const foreign = {
    ...other,
  };
  const state = {
    identity: {
      location: { departmentId: DEPARTMENT, unitId: UNIT, spaceId: "s9", facilityId: "pilot" },
      displayName: "Other room",
    },
    asOf: { operationalDateKey: DATE, timezone: ZONE, now: NOW },
    evidence: summarizeRuntimeEvidence([openRequirement]),
    operation: { state: "ACTIVE", current: { label: "Lunch", cycleStableKey: "lunch" } },
    milestones: { items: [] },
    assets: { issuesAffectingOperation: [] },
    next: null,
  } as unknown as RuntimeLocationState;
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    templateEvidence: [],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: UNIT,
      unitName: "2C",
      scopeKind: "SPACES",
      status: "ACTIVE",
      startsAt: new Date("2026-12-14T12:00:00.000Z"),
      endsAt: new Date("2026-12-15T00:30:00.000Z"),
    },
    upcomingAssignment: null,
    assignmentLocations: [{ unitSpaceId: SPACE, unitId: UNIT }],
    spaceRefs: [{ departmentId: DEPARTMENT, unitId: UNIT, spaceId: SPACE, facilityId: "pilot" }],
    states: [state],
  });
  assert.equal(flow.evidence.length, 0);
  assert.equal(flow.items.some((item) => item.ownerKind === "RECORD_REQUIREMENT"), false);
  assert.equal(foreign.requirement.requirementKey, REQUIREMENT_KEY);
});
