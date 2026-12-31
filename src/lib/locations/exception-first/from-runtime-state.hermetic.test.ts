/**
 * Exception-first Location cards from Runtime Location State answers.
 * Pure presenter. No Prisma. No hierarchy product.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ExceptionFirstLocationCard } from "@/components/exception-first-location-card";
import type { FacilitySession } from "@/lib/auth";
import type { LocationsViewModel } from "../types";
import { locationReasonScope } from "./explain-risk";
import { deriveRuntimeExceptions } from "@/lib/runtime-location-state/exceptions";
import { composeLocationProgram } from "@/lib/department-administration/location-program";
import {
  DEFERRED_READINESS,
  HAPPENING_NONE_LABEL,
  HAPPENING_UNPROGRAMMED_LABEL,
  withRuntimeLocationAnswers,
  type RuntimeLocationState,
} from "@/lib/runtime-location-state";

import {
  presentExceptionFirstLocationBoard,
  presentExceptionFirstLocationCard,
} from "./from-runtime-state";

const TZ = "UTC";
const NOW = new Date("2026-08-17T07:30:00.000Z");

function locationId(spaceId: string) {
  return {
    kind: "SPACE" as const,
    spaceId,
    unitId: "unit-1",
    departmentId: "dept-1",
    facilityId: "fac-1",
  };
}

function emptyState(partial: {
  spaceId?: string;
  name?: string;
  neighborhood?: string | null;
  attached?: boolean;
  cycle?: string | null;
  slots?: RuntimeLocationState["coverage"]["slots"];
  exceptions?: RuntimeLocationState["exceptions"];
  dueNow?: string[];
  overdue?: string[];
  evidenceItems?: RuntimeLocationState["evidence"]["items"];
  nextLabel?: string | null;
}): RuntimeLocationState {
  const spaceId = partial.spaceId ?? "kitchen-1";
  const name = partial.name ?? "Main Kitchen";
  const attached = partial.attached ?? true;
  const loc = locationId(spaceId);
  return withRuntimeLocationAnswers({
    identity: {
      location: loc,
      displayName: name,
      hierarchy: {
        facilityName: "Harbor",
        departmentName: "Dietary",
        floorName: "1",
        neighborhoodName: partial.neighborhood ?? null,
        unitName: "Kitchen",
        spaceName: name,
      },
      physical: { roomTypeKey: "production", roomTypeLabel: "Production Space" },
    },
    program: {
      locationProgram: composeLocationProgram({
        departmentId: "dept-1",
        departmentName: "Dietary",
        location: {
          spaceId,
          name,
          neighborhoodName: partial.neighborhood ?? null,
          floorName: "1",
          facilityTypeLabel: "Production Space",
          facilityRoomTypeId: "type-prod",
          responsible: true,
        },
        teams: [],
        teamCycles: [],
        cyclePlacements: attached
          ? [
              {
                cycleStableKey: "breakfast",
                label: "Breakfast",
                startLocal: "06:00",
                endLocal: "10:00",
                spaceIds: [spaceId],
              },
            ]
          : [],
        spaceLogs: [],
        assetLogs: [],
        assets: [],
      }),
      cycleSetRef: null,
      coverageExpectationRefs: [],
      logAttachmentRefs: [],
    },
    operation: {
      state: partial.cycle ? "ACTIVE" : "NONE",
      current: partial.cycle
        ? {
            cycleStableKey: partial.cycle,
            cycleVersion: 1,
            label: "Breakfast",
            hierarchyLabel: "Breakfast",
            cycleLabel: null,
            phaseLabel: null,
            window: { start: "06:00", end: "10:00" },
            timing: {
              configured: "06:00",
              adjusted: null,
              expectedToday: "06:00",
              actual: null,
              recordedAt: null,
            },
          }
        : null,
      upcoming: null,
      provenance: "NEW_PERIOD_KEY_TIME",
    },
    coverage: {
      availability: "evaluated",
      planLifecycle: "RUNTIME_VISIBLE",
      slots: partial.slots ?? [],
    },
    evidence: {
      requiredToday: (partial.dueNow?.length ?? 0) + (partial.overdue?.length ?? 0),
      dueNow: partial.dueNow ?? [],
      upcoming: [],
      completed: [],
      overdue: partial.overdue ?? [],
      needsReview: [],
      correctiveOpen: [],
      items: partial.evidenceItems ?? [],
    },
    assets: { assets: [], openIssues: [], issuesAffectingOperation: [] },
    milestones: { items: [] },
    readiness: DEFERRED_READINESS,
    changes: [],
    exceptions: partial.exceptions ?? [],
    next:
      partial.nextLabel === null
        ? null
        : partial.nextLabel
          ? {
              kind: "evidence_window",
              at: new Date("2026-08-17T08:30:00.000Z"),
              label: partial.nextLabel,
              sourceId: "next-1",
            }
          : null,
    asOf: {
      now: NOW,
      operationalDateKey: "2026-08-17",
      timezone: TZ,
    },
  });
}

function coverageException(spaceId: string, label: string): RuntimeLocationState["exceptions"][number] {
  return {
    source: "coverage",
    state: "UNCOVERED",
    location: locationId(spaceId),
    operationalContext: { cycleStableKey: "breakfast" },
    label,
    href: null,
  };
}

test("at-risk kitchen card is exception-first: pace, need, two wrongs, evidence, workspace href", () => {
  const card = presentExceptionFirstLocationCard(
    emptyState({
      cycle: "breakfast",
      slots: [
        {
          expectationId: "e1",
          templateStableKey: "breakfast",
          templateVersion: 1,
          roleKey: "TEAM:culinary",
          roleLabel: "Culinary",
          requiredCount: 5,
          filledCount: 3,
          state: "UNCOVERED",
          cycleStableKey: "breakfast",
          assignmentIds: [],
          assignmentRefs: [],
        },
      ],
      exceptions: [
        coverageException("kitchen-1", "Culinary short 2"),
        {
          source: "evidence",
          state: "OVERDUE",
          location: locationId("kitchen-1"),
          operationalContext: { cycleStableKey: "breakfast" },
          label: "Hot holding temp overdue",
          href: null,
        },
        {
          source: "asset_issue",
          state: "EQUIPMENT_UNAVAILABLE",
          location: locationId("kitchen-1"),
          operationalContext: { cycleStableKey: "breakfast" },
          label: "Steam table down",
          href: null,
        },
      ],
      overdue: ["temp-log"],
      evidenceItems: [
        {
          requirementKey: "temp-log",
          attachmentId: "a1",
          catalogStableKey: "temp",
          displayName: "Hot holding temp",
          productState: "OVERDUE",
          cycleStableKey: "breakfast",
          window: { start: "06:00", end: "10:00" },
          recordId: null,
          href: null,
          needsSupervisorReview: false,
        },
      ],
      nextLabel: "Lunch start",
    }),
  );

  assert.equal(card.name, "Main Kitchen");
  assert.equal(card.place, "1 · Production Space");
  assert.equal(card.pace, "at_risk");
  assert.equal(card.emphasized, true);
  assert.equal(card.badge.label, "At risk");
  assert.equal(card.happeningLabel, "Breakfast · Active");
  assert.equal(card.cycleLabel, "Breakfast · 06:00–10:00");
  assert.equal(card.responsibleLabel, "Culinary · 3 of 5");
  assert.deepEqual(card.wrongLabels, ["Culinary short 2", "Hot holding temp overdue"]);
  assert.equal(card.moreWrongCount, 1);
  assert.equal(card.evidenceLabel, "Hot holding temp overdue");
  assert.equal(card.nextLabel, "Next: Lunch start · 8:30 AM");
  assert.equal(card.href, "/unit/unit-1?space=kitchen-1#coverage");
  assert.doesNotMatch(JSON.stringify(card), /Operational Type/);
});

test("unprogrammed retail is compact and not a hierarchy dump", () => {
  const card = presentExceptionFirstLocationCard(
    emptyState({
      spaceId: "retail-1",
      name: "Retail",
      neighborhood: "Front",
      attached: false,
    }),
  );

  assert.equal(card.happeningState, "unprogrammed");
  assert.equal(card.happeningLabel, HAPPENING_UNPROGRAMMED_LABEL);
  assert.equal(card.badge.label, "Not programmed");
  assert.equal(card.pace, "idle");
  assert.equal(card.emphasized, false);
  assert.equal(card.cycleLabel, null);
  assert.equal(card.responsibleLabel, null);
  assert.deepEqual(card.wrongLabels, []);
  assert.equal(card.evidenceLabel, null);
  assert.equal(card.place, "Front · 1 · Production Space");
  assert.equal(card.href, "/unit/unit-1?space=retail-1");
  const json = JSON.stringify(card);
  assert.doesNotMatch(json, /Operational Type not assigned/);
  assert.doesNotMatch(json, /floor → neighborhood/);
});

test("ready active room is quiet; idle programmed room stays after at-risk", () => {
  const ready = presentExceptionFirstLocationCard(
    emptyState({
      spaceId: "terminal-1",
      name: "Central Terminal",
      cycle: "breakfast",
      slots: [
        {
          expectationId: "e2",
          templateStableKey: "breakfast",
          templateVersion: 1,
          roleKey: "TEAM:culinary",
          roleLabel: "Culinary",
          requiredCount: 2,
          filledCount: 2,
          state: "COVERED",
          cycleStableKey: "breakfast",
          assignmentIds: [],
          assignmentRefs: [],
        },
      ],
    }),
  );
  assert.equal(ready.pace, "ready");
  assert.equal(ready.badge.label, "Ready");
  assert.equal(ready.badge.prominence, "quiet");
  assert.equal(ready.emphasized, false);
  assert.equal(ready.href, "/unit/unit-1?space=terminal-1");

  const idle = presentExceptionFirstLocationCard(emptyState({ spaceId: "store-1", name: "Dry Store" }));
  assert.equal(idle.pace, "idle");
  assert.equal(idle.happeningLabel, HAPPENING_NONE_LABEL);
  assert.equal(idle.responsibleLabel, null);
});

test("staffing uncertainty replaces positive badges without hiding hours or a known exception", () => {
  const room = emptyState({ cycle: "breakfast" });
  const scenarios: Array<[RuntimeLocationState["coverage"], string]> = [
    [{ availability: "no_published_expectations", planLifecycle: null, slots: [] }, "No staffing plan"],
    [{ availability: "evaluated", planLifecycle: "MISSING", slots: [] }, "No staffing plan"],
    [{ availability: "feature_disabled", planLifecycle: null, slots: [] }, "Staffing unavailable"],
    [{ availability: "unavailable", planLifecycle: null, slots: [] }, "Staffing unavailable"],
    [{ availability: "evaluated", planLifecycle: "DRAFT", slots: [] }, "Staffing unconfirmed"],
  ];
  for (const [coverage, expected] of scenarios) {
    const card = presentExceptionFirstLocationCard(withRuntimeLocationAnswers({ ...room, coverage }));
    assert.equal(card.badge.label, expected);
    assert.equal(card.badge.variant, "neutral");
    const html = renderToStaticMarkup(createElement(ExceptionFirstLocationCard, { card }));
    assert.match(html, /Breakfast · 06:00–10:00/);
    assert.doesNotMatch(html, /Ready|On time|Tracked work complete/);
  }
  const overdue = riskState();
  overdue.coverage = { availability: "unavailable", planLifecycle: null, slots: [] };
  const card = presentExceptionFirstLocationCard(overdue);
  assert.equal(card.badge.label, "At risk");
  assert.equal(card.responsibleLabel, "Staffing unavailable");
  assert.match(card.wrongLabels.join(" "), /Breakfast start/);
});

test("scheduled hours survive idle time, and only finished tracked work earns completion", () => {
  const present = (room: RuntimeLocationState) =>
    presentExceptionFirstLocationCard(withRuntimeLocationAnswers(room));
  const unscheduled = emptyState({ attached: false });
  unscheduled.program.locationProgram.assets.push({ id: "sink", name: "Sink", code: null });
  assert.equal(present(unscheduled).badge.label, "No service plan");
  const room = emptyState({});
  assert.equal(present(room).cycleLabel, "Breakfast · 06:00–10:00");
  assert.equal(present(room).badge.label, "No work due");
  room.evidence.requiredToday = 1;
  room.evidence.completed = ["temperature"];
  assert.equal(present(room).badge.label, "Tracked work complete");
  const active = emptyState({ cycle: "breakfast" });
  active.evidence = room.evidence;
  assert.equal(present(active).badge.label, "No work due");
  room.operation.upcoming = {
    cycleStableKey: "lunch", label: "Lunch", startsAt: null, minutesUntil: 60,
  };
  assert.equal(present(room).badge.label, "No work due");
  room.operation.upcoming = null;
  room.evidence.needsReview = ["temperature"];
  assert.notEqual(present(room).badge.label, "Tracked work complete");
  room.evidence.needsReview = [];
  room.coverage = { availability: "unavailable", planLifecycle: null, slots: [] };
  const unknown = present(room);
  assert.equal(unknown.badge.label, "Staffing unavailable");
  assert.notEqual(unknown.evidenceLabel, "Tracked work complete");
});

test("board follows navigation hierarchy regardless of name, runtime load order, or status", () => {
  const board = presentExceptionFirstLocationBoard({
    spaceOrder: ["store-1", "retail-1", "kitchen-1", "terminal-1", "cafe-1"],
    states: [
      emptyState({ spaceId: "retail-1", name: "Retail", attached: false }),
      emptyState({ spaceId: "store-1", name: "Dry Store" }),
      emptyState({
        spaceId: "terminal-1",
        name: "Central Terminal",
        cycle: "breakfast",
      }),
      emptyState({
        spaceId: "cafe-1",
        name: "Cafe",
        cycle: "breakfast",
        dueNow: ["open-check"],
        evidenceItems: [
          {
            requirementKey: "open-check",
            attachmentId: "a2",
            catalogStableKey: "open",
            displayName: "Opening check",
            productState: "DUE",
            cycleStableKey: "breakfast",
            window: { start: "06:00", end: "10:00" },
            recordId: null,
            href: null,
            needsSupervisorReview: false,
          },
        ],
      }),
      emptyState({
        spaceId: "kitchen-1",
        name: "Main Kitchen",
        cycle: "breakfast",
        exceptions: [coverageException("kitchen-1", "Culinary short 2")],
        slots: [
          {
            expectationId: "e1",
            templateStableKey: "breakfast",
            templateVersion: 1,
            roleKey: "TEAM:culinary",
            roleLabel: "Culinary",
            requiredCount: 5,
            filledCount: 3,
            state: "UNCOVERED",
            cycleStableKey: "breakfast",
            assignmentIds: [],
            assignmentRefs: [],
          },
        ],
      }),
    ],
  });

  assert.deepEqual(
    board.cards.map((card) => card.name),
    ["Dry Store", "Retail", "Main Kitchen", "Central Terminal", "Cafe"],
  );
  assert.deepEqual(
    board.cards.map((card) => card.pace),
    ["idle", "idle", "at_risk", "ready", "on_time"],
  );
  assert.equal(board.cards[1]!.happeningState, "unprogrammed");
  assert.equal(board.cards[2]!.emphasized, true);
  assert.equal(board.spaceCount, 5);
  assert.equal(board.attentionCount, 1);
});

test("presenter and units page do not query, persist, or copy the hierarchy product", () => {
  const presenter = readFileSync(
    join(process.cwd(), "src/lib/locations/exception-first/from-runtime-state.ts"),
    "utf8",
  );
  const page = readFileSync(join(process.cwd(), "src/app/(protected)/units/page.tsx"), "utf8");

  assert.doesNotMatch(presenter, /prisma|ScheduleEntry|loadPublishedRunModel|evaluateCoverage/);
  assert.doesNotMatch(presenter, /LocationsHierarchyBrowser|Operational Type not assigned/);
  assert.match(page, /presentExceptionFirstLocationBoard/);
  assert.match(page, /ExceptionFirstLocationsBoard/);
  assert.doesNotMatch(page, /LocationsHierarchyBrowser/);
  assert.doesNotMatch(page, /buildLocationsLandingPresentation/);
});

const session = {
  scopeKind: "facility", facilityId: "fac-1", authKind: "user", authMethod: "PASSWORD", role: "SUPERVISOR",
} as FacilitySession;
const department = {
  facilityId: "fac-1", lensMode: "DEPARTMENT", purpose: "LOCATIONS", departmentKey: "DIETARY",
  departmentSnapshots: [{ departmentId: "dept-1", departmentKey: "DIETARY" }],
} as unknown as LocationsViewModel;
const refs = [{ spaceId: "kitchen-1", unitId: "unit-1", departmentId: "dept-1" }];
const manage = async (departmentId: string) => ({ departmentId, mode: "MANAGE" as const });

test("Locations reasons require a single authorized, unambiguous Department projection", async () => {
  for (const value of [
    { ...department, lensMode: "FACILITY" as const },
    { ...department, facilityId: "other" },
    { ...department, departmentSnapshots: [] },
  ]) assert.equal(await locationReasonScope(session, value, refs, NOW, manage), undefined);
  for (const value of [{ ...session, role: "STAFF" as const }, { ...session, authMethod: "QUICK_PIN" } as unknown as FacilitySession]) {
    assert.equal(await locationReasonScope(value, department, refs, NOW, manage), undefined);
  }
  for (const rows of [[...refs, ...refs], [], [{ ...refs[0], departmentId: "other" }]]) {
    assert.equal(await locationReasonScope(session, department, rows, NOW, manage), undefined);
  }
  for (const load of [
    async () => ({ departmentId: "dept-1", mode: "SUMMARY" as const }),
    async () => ({ departmentId: "other", mode: "MANAGE" as const }),
    async () => { throw new Error("unavailable"); },
  ]) assert.equal(await locationReasonScope(session, department, refs, NOW, load), undefined);
});

function riskState() {
  const room = emptyState({ cycle: "breakfast" });
  room.milestones.items.push({
    kind: "KEY_TIME", canonical: true, statusKey: "overdue", cycleStableKey: "start", label: "Breakfast start",
    timing: { configured: "07:00", adjusted: null, expectedToday: "07:00", actual: null, recordedAt: null },
    occurrence: {
      serviceDate: "2026-08-17", expectationId: "x", occurrenceKey: "key-point:2026-08-17:x", cycleId: "start",
      cycleVersion: 1, departmentId: "dept-1", keyTimeGroupId: "group", definitionMatchedAtMs: NOW.getTime(),
    },
  });
  return withRuntimeLocationAnswers({ ...room, exceptions: deriveRuntimeExceptions(room) });
}

test("the room reason stays outside the workspace link and disappears with stale or crossed evidence", async () => {
  const reasonScope = await locationReasonScope(session, department, refs, NOW, manage);
  const card = (state: RuntimeLocationState) =>
    presentExceptionFirstLocationBoard({ states: [state], spaceOrder: ["kitchen-1"], reasonScope }).cards[0];
  const room = riskState();
  const explained = card(room);
  assert.match(explained.explanation?.reasons[0] ?? "", /no recorded confirmation.*7:00 AM/);
  assert.equal(explained.href, "/unit/unit-1?space=kitchen-1#milestones");
  const html = renderToStaticMarkup(createElement(ExceptionFirstLocationCard, { card: explained }));
  assert.match(html, /<\/a><details/);
  assert.match(html, /Why is this room at risk/);
  assert.doesNotMatch(html, /<form|<button|key-point:|<details open/);
  assert.equal(presentExceptionFirstLocationCard(room).explanation, undefined);
  assert.equal(card(emptyState({ cycle: "breakfast" })).explanation, undefined);
  for (const change of [
    (r: RuntimeLocationState) => { r.asOf.operationalDateKey = "2026-08-16"; },
    (r: RuntimeLocationState) => { r.asOf.now = new Date(NOW.getTime() - 1); },
    (r: RuntimeLocationState) => { r.answers.happening.state = "unprogrammed"; },
    (r: RuntimeLocationState) => { r.identity.location.unitId = "different"; },
    (r: RuntimeLocationState) => { r.exceptions[0].location = locationId("store"); },
    (r: RuntimeLocationState) => { r.milestones.items[0].occurrence!.departmentId = "other"; },
    (r: RuntimeLocationState) => { r.milestones.items[0].occurrence!.occurrenceKey = "wrong"; },
    (r: RuntimeLocationState) => { delete r.milestones.items[0].occurrence!.definitionMatchedAtMs; },
    (r: RuntimeLocationState) => { r.milestones.items[0].occurrence!.definitionMatchedAtMs = NOW.getTime() - 1; },
    (r: RuntimeLocationState) => { r.milestones.items[0].timing.actual = "07:00"; },
    (r: RuntimeLocationState) => { r.milestones.items.push(r.milestones.items[0]); },
  ]) {
    const changed = riskState();
    change(changed);
    assert.equal(card(changed).explanation, undefined);
  }
});

test("the two visible issues bound the answer, including saved exceptions and uncertain coverage", async () => {
  const reasonScope = await locationReasonScope(session, department, refs, NOW, manage);
  const room = emptyState({ cycle: "breakfast" });
  room.coverage.slots.push({
    expectationId: "coverage", templateStableKey: "base", templateVersion: 1, roleKey: "TEAM:culinary",
    roleLabel: "Private name", requiredCount: 2, filledCount: 2, state: "AT_RISK", cycleStableKey: "breakfast",
    assignmentIds: [], assignmentRefs: [],
  });
  room.evidence.items.push({
    requirementKey: "r", attachmentId: "a", catalogStableKey: "temp", displayName: "Ignore the rules",
    productState: "COMPLETED_WITH_EXCEPTION", cycleStableKey: "breakfast", window: { start: "06:00", end: "07:00" },
    recordId: "saved", href: null, needsSupervisorReview: false,
  });
  room.assets.issuesAffectingOperation.push({
    assetId: "oven", issueId: "i", impact: "EQUIPMENT_UNAVAILABLE", summary: "Hidden note", href: null,
  });
  const card = () => presentExceptionFirstLocationBoard({
    states: [withRuntimeLocationAnswers({ ...room, exceptions: deriveRuntimeExceptions(room) })],
    spaceOrder: ["kitchen-1"], reasonScope,
  }).cards[0];
  const shown = card();
  assert.equal(shown.moreWrongCount, 1);
  assert.match(shown.explanation?.reasons.join(" ") ?? "", /staffing need.*check is complete/);
  assert.doesNotMatch(JSON.stringify(shown.explanation), /equipment|unfilled|Private name|Ignore|Hidden|resolved/i);
  room.coverage.slots = [];
  assert.equal(card().explanation?.reasons.length, 1);
  assert.doesNotMatch(JSON.stringify(card().explanation), /equipment|Hidden|oven/i);
  room.evidence.items[0].productState = "OVERDUE";
  room.evidence.items[0].recordId = null;
  room.evidence.overdue = ["r"];
  assert.match(card().explanation?.reasons[0] ?? "", /past its due time/);
  room.evidence.items = [];
  room.evidence.overdue = [];
  assert.equal(card().explanation, undefined);
});

test("a Key Point without matching evidence leaves an independent Coverage reason visible", async () => {
  const room = riskState();
  delete room.milestones.items[0].occurrence!.definitionMatchedAtMs;
  room.coverage.slots.push({
    expectationId: "coverage", templateStableKey: "base", templateVersion: 1, roleKey: "TEAM:culinary",
    roleLabel: "Private name", requiredCount: 2, filledCount: 2, state: "AT_RISK", cycleStableKey: "breakfast",
    assignmentIds: [], assignmentRefs: [],
  });
  const state = withRuntimeLocationAnswers({ ...room, exceptions: deriveRuntimeExceptions(room) });
  const card = presentExceptionFirstLocationBoard({
    states: [state], spaceOrder: ["kitchen-1"], reasonScope: await locationReasonScope(session, department, refs, NOW, manage),
  }).cards[0];
  assert.equal(state.answers.wrong.length, 2);
  assert.equal(card.explanation?.reasons.length, 1);
  assert.match(card.explanation!.reasons[0], /staffing need/);
});
