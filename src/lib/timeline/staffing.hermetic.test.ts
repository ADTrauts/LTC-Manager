import assert from "node:assert/strict";
import test from "node:test";

import { loadAttention, loadCallOffs, loadCoverage, loadHandoff } from "@/lib/dashboard/cards/load";
import { presentCallOffs, presentCoverage } from "@/lib/dashboard/cards/present";
import type { DashboardFactPack } from "@/lib/dashboard/facts";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";
import { attentionFromCoverage, callOffsForPlaces } from "@/lib/dashboard/attention-mappers/coverage";
import {
  getFacilityLocalTodayWindow,
  getFacilityServiceDate,
  parseFacilityLocalScheduledStartOnDate,
} from "@/lib/operational-time";
import { assignmentCallOffExclusion, coverageCallOffQueryDates, type CalledOffShift } from "@/lib/scheduling/call-off-window";
import { coverageGrainKey } from "@/lib/scheduling/coverage-episodes/decide";
import {
  evaluateCoverageSlots,
  resolveCoverageExpectationsForLocation,
  type CoverageAssignmentActual,
  type CoverageExpectationItemInput,
  type ResolvedCoverageExpectation,
} from "@/lib/scheduling/coverage-expectations";
import { buildPresenceCallOffItems } from "@/lib/scheduling/load-presence-call-offs";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";

import {
  coverageNeedOccurrenceKey,
  projectStaffingResponsibility,
} from "./project-staffing";

const DAY = "2026-12-14";
const ZONE = "America/New_York";
const NOW = new Date("2026-12-14T17:08:00.000Z");

function expectation(partial: Partial<ResolvedCoverageExpectation> = {}): ResolvedCoverageExpectation {
  return {
    id: "item-server",
    sourceItemId: "item-server",
    templateId: "template-server",
    templateStableKey: "server",
    templateVersion: 1,
    templateStatus: "PUBLISHED",
    effectiveFrom: DAY,
    effectiveTo: null,
    roleKey: "SERVER",
    roleLabel: "Server",
    requiredCount: 1,
    cycleStableKey: "lunch",
    cycleLabel: "Lunch",
    unitId: null,
    spaceId: "2C",
    provenance: "EXPLICIT_LOCATION",
    detail: "2C",
    ...partial,
  };
}

function assignment(id: string, employeeId: string, partial: Partial<CoverageAssignmentActual> = {}): CoverageAssignmentActual {
  return {
    id,
    roleKey: "SERVER",
    status: "ACTIVE",
    unitId: "unit-2",
    coveredSpaceIds: ["2C"],
    startsAt: new Date("2026-12-14T12:00:00.000Z"),
    endsAt: new Date("2026-12-14T20:00:00.000Z"),
    employeeId,
    employeeDisplayName: employeeId,
    ...partial,
  };
}

function shift(partial: Partial<CalledOffShift> = {}): CalledOffShift {
  return {
    id: "shift-A",
    employeeId: "A",
    departmentId: "dietary",
    serviceDateKey: DAY,
    plannedStart: "07:00",
    plannedEnd: "15:00",
    ...partial,
  };
}

function evaluateAt(
  spaceId: string,
  unitId: string,
  assignments: CoverageAssignmentActual[],
  expectations = [expectation({ spaceId, unitId })],
) {
  return evaluateCoverageSlots({
    expectations,
    assignments,
    spaceId,
    unitId,
    plan: "RUNTIME_VISIBLE",
    cycleWindows: new Map([["lunch", {
      startsAt: parseFacilityLocalScheduledStartOnDate("11:00", DAY, ZONE),
      endsAt: parseFacilityLocalScheduledStartOnDate("13:00", DAY, ZONE),
    }]]),
  });
}

function evaluate(assignments: CoverageAssignmentActual[], expectations = [expectation()]) {
  return evaluateAt("2C", "unit-2", assignments, expectations)[0]!;
}

function counting(rows: CoverageAssignmentActual[], callOffs: CalledOffShift[]) {
  return rows.filter((row) => !assignmentCallOffExclusion({
    employeeId: row.employeeId ?? "",
    departmentId: "dietary",
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    serviceDateKey: DAY,
    callOffs,
    timeZone: ZONE,
  }).excluded);
}

test("one Coverage need stays one identity through call-off and replacement", () => {
  const grain = coverageGrainKey({
    facilityId: "f",
    serviceDate: DAY,
    departmentId: "dietary",
    spaceId: "2C",
    responsibility: "SERVER",
    cycleStableKey: "lunch",
  });
  const absent = shift();
  const assigned = evaluate(counting([assignment("oa-A", "A")], []));
  const calledOff = evaluate(counting([assignment("oa-A", "A")], [absent]));
  const replaced = evaluate(counting([assignment("oa-A", "A"), assignment("oa-B", "B")], [absent]));
  assert.equal(assigned.state, "COVERED");
  assert.equal(assigned.filledCount, 1);
  assert.deepEqual(assigned.fillingAssignmentIds, ["oa-A"]);
  assert.equal(calledOff.state, "UNCOVERED");
  assert.equal(calledOff.filledCount, 0);
  assert.deepEqual(calledOff.fillingAssignmentIds, []);
  assert.equal(replaced.state, "COVERED");
  assert.equal(replaced.filledCount, 1);
  assert.deepEqual(replaced.fillingAssignmentIds, ["oa-B"]);

  const projected = projectStaffingResponsibility({
    facilityId: "f",
    serviceDate: DAY,
    departmentId: "dietary",
    spaceId: "2C",
    unitId: "unit-2",
    roleKey: "SERVER",
    roleLabel: "Server",
    cycleStableKey: "lunch",
    state: replaced.state,
    templateId: "template-server",
    templateVersion: 1,
    plannedLocal: "11:00",
    effectiveLocal: "13:00",
    effectiveInstant: parseFacilityLocalScheduledStartOnDate("11:00", DAY, ZONE),
    fillingAssignments: [{ id: "oa-B", employeeId: "B", label: "B", status: "ACTIVE" }],
    absences: [{ shiftId: "shift-A", serviceDate: DAY, employeeId: "A", label: "A" }],
  });
  assert.equal(projected.need.identity.occurrenceKey, grain);
  assert.equal(projected.need.identity.ownerKind, "COVERAGE_NEED");
  assert.equal(projected.need.acceptsCompletion, false);
  assert.equal(projected.need.executionOpen, false);
  assert.equal(projected.assignments[0]?.identity.ownerKind, "ASSIGNMENT");
  assert.equal(projected.assignments[0]?.identity.occurrenceKey, "assignment:2026-12-14:oa-B");
  assert.equal(projected.absences[0]?.identity.ownerKind, "SHIFT");
  assert.equal(projected.absences[0]?.identity.occurrenceKey, "shift:2026-12-14:shift-A");
  assert.equal(projected.absences[0]?.acceptsCompletion, false);
});

test("two requirements for one room stay one need and keep both sources", () => {
  const item = (id: string, requiredCount: number, target: { spaceId?: string | null; unitId?: string | null }): CoverageExpectationItemInput => ({
    id,
    templateId: "template-server",
    templateStableKey: "server",
    templateVersion: 1,
    templateStatus: "PUBLISHED",
    effectiveFrom: DAY,
    effectiveTo: null,
    roleKey: "SERVER",
    roleLabel: "Server",
    requiredCount,
    unitId: target.unitId ?? null,
    spaceId: target.spaceId ?? null,
    applicableOperationalCycleStableKeys: ["lunch"],
  });
  for (const items of [
    [item("i", 1, { spaceId: "2C" }), item("j", 2, { spaceId: "2C" })],
    [item("j", 2, { spaceId: "2C" }), item("i", 1, { spaceId: "2C" })],
    [item("i", 1, { spaceId: "2C" }), item("j", 2, { unitId: "unit-2" })],
  ]) {
    const resolved = resolveCoverageExpectationsForLocation({
      items,
      context: { departmentId: "dietary", spaceId: "2C", unitId: "unit-2" },
      cycles: [{ stableKey: "lunch", label: "Lunch" }],
    });
    assert.deepEqual(resolved.map((row) => row.sourceItemId).sort(), ["i", "j"]);
    const evaluated = evaluateAt("2C", "unit-2", [assignment("oa-A", "A")], resolved);
    assert.equal(evaluated.length, 2);
    assert.equal(evaluated.some((slot) => slot.state === "AT_RISK"), true);
    assert.equal(evaluated.some((slot) => slot.filledCount === 1), true);
  }
});

test("a need for two with one person stays at risk, and duplicate rows count once", () => {
  const short = evaluate([assignment("oa-A", "A")], [expectation({ requiredCount: 2 })]);
  assert.equal(short.state, "AT_RISK");
  assert.equal(short.filledCount, 1);
  const duplicates = evaluate([
    assignment("oa-A", "A"),
    assignment("oa-A-again", "A"),
  ]);
  assert.equal(duplicates.filledCount, 1);
  assert.equal(duplicates.state, "COVERED");
});

test("explicit Space and Unit targets stay distinct, and a second room is unaffected", () => {
  const people = [
    assignment("oa-A", "A", { coveredSpaceIds: ["2C"] }),
    assignment("oa-D", "D", { coveredSpaceIds: ["2D"] }),
  ];
  const absent = counting(people, [shift()]);
  assert.equal(evaluateAt("2C", "unit-2", absent)[0]?.state, "UNCOVERED");
  assert.equal(evaluateAt("2D", "unit-2", absent, [expectation({ id: "2d", spaceId: "2D" })])[0]?.state, "COVERED");
  assert.equal(
    evaluateAt("2C", "unit-2", [assignment("oa-explicit", "E", { coveredSpaceIds: ["2D"] })])[0]?.state,
    "UNCOVERED",
  );
  assert.equal(
    evaluateAt("2C", "unit-2", [assignment("oa-unit", "U", { coveredSpaceIds: [], unitId: "unit-2" })])[0]?.state,
    "COVERED",
  );
  assert.equal(
    evaluateAt("9A", "unit-9", [assignment("oa-unit", "U", { coveredSpaceIds: [], unitId: "unit-2" })], [
      expectation({ id: "unit-9", spaceId: null, unitId: "unit-9" }),
    ])[0]?.state,
    "UNCOVERED",
  );
});

test("call-off windows keep adjacent, overnight, and daylight-saving boundaries", () => {
  const base = {
    employeeId: "A",
    departmentId: "dietary",
    startsAt: parseFacilityLocalScheduledStartOnDate("15:00", DAY, ZONE),
    endsAt: parseFacilityLocalScheduledStartOnDate("19:00", DAY, ZONE),
    serviceDateKey: DAY,
    timeZone: ZONE,
  };
  assert.equal(assignmentCallOffExclusion({ ...base, callOffs: [shift()] }).excluded, false);
  assert.equal(
    assignmentCallOffExclusion({
      ...base,
      startsAt: parseFacilityLocalScheduledStartOnDate("14:00", DAY, ZONE),
      callOffs: [shift()],
    }).excluded,
    true,
  );
  assert.equal(
    assignmentCallOffExclusion({
      employeeId: "A",
      departmentId: "dietary",
      startsAt: parseFacilityLocalScheduledStartOnDate("01:00", DAY, ZONE),
      endsAt: parseFacilityLocalScheduledStartOnDate("05:00", DAY, ZONE),
      serviceDateKey: DAY,
      timeZone: ZONE,
      callOffs: [shift({
        serviceDateKey: "2026-12-13",
        plannedStart: "22:00",
        plannedEnd: "06:00",
      })],
    }).excluded,
    true,
  );
  for (const date of ["2026-03-08", "2026-11-01"]) {
    assert.equal(
      assignmentCallOffExclusion({
        employeeId: "A",
        departmentId: "dietary",
        startsAt: parseFacilityLocalScheduledStartOnDate("09:00", date, ZONE),
        endsAt: parseFacilityLocalScheduledStartOnDate("12:00", date, ZONE),
        serviceDateKey: date,
        timeZone: ZONE,
        callOffs: [shift({ serviceDateKey: date, plannedStart: "07:00", plannedEnd: "15:00" })],
      }).excluded,
      true,
    );
  }
  assert.equal(
    assignmentCallOffExclusion({
      employeeId: "A",
      departmentId: "dietary",
      startsAt: parseFacilityLocalScheduledStartOnDate("09:00", DAY, ZONE),
      endsAt: parseFacilityLocalScheduledStartOnDate("12:00", DAY, ZONE),
      serviceDateKey: DAY,
      timeZone: ZONE,
      callOffs: [shift({ departmentId: null })],
    }).excluded,
    false,
  );
});

test("the same role tomorrow is a different need, and a need without a cycle is not an episode", () => {
  const today = coverageNeedOccurrenceKey({
    facilityId: "f", serviceDate: DAY, departmentId: "dietary", spaceId: "2C", unitId: null, roleKey: "SERVER", cycleStableKey: "lunch",
  });
  const tomorrow = coverageNeedOccurrenceKey({
    facilityId: "f", serviceDate: "2026-12-15", departmentId: "dietary", spaceId: "2C", unitId: null, roleKey: "SERVER", cycleStableKey: "lunch",
  });
  const untimed = coverageNeedOccurrenceKey({
    facilityId: "f", serviceDate: DAY, departmentId: "dietary", spaceId: "2C", unitId: null, roleKey: "SERVER", cycleStableKey: null,
  });
  assert.equal(today.episode, true);
  assert.notEqual(today.occurrenceKey, tomorrow.occurrenceKey);
  assert.equal(untimed.episode, false);
  assert.equal(untimed.occurrenceKey.includes("no-cycle"), true);
  assert.equal(untimed.occurrenceKey.includes("lunch"), false);
  const projected = projectStaffingResponsibility({
    facilityId: "f",
    serviceDate: DAY,
    departmentId: "dietary",
    spaceId: "2C",
    unitId: null,
    roleKey: "SERVER",
    roleLabel: "Server",
    cycleStableKey: null,
    state: "UNCOVERED",
    templateId: "template-server",
    templateVersion: 1,
    plannedLocal: "11:00",
    effectiveLocal: "13:00",
    effectiveInstant: NOW,
    fillingAssignments: [],
    absences: [],
  });
  assert.equal(projected.need.timing.effectiveInstant, null);
  assert.equal(projected.need.timing.plannedLocal, null);
  assert.equal(projected.need.acceptsCompletion, false);
});

test("December 14 call-offs use the service date, not the local midnight window", () => {
  const serviceDate = getFacilityServiceDate(ZONE, NOW);
  const window = getFacilityLocalTodayWindow(ZONE, NOW);
  assert.equal(serviceDate.toISOString(), "2026-12-14T00:00:00.000Z");
  assert.notEqual(serviceDate.getTime(), window.start.getTime());
  assert.equal(serviceDate.getTime() < window.start.getTime(), true);
  assert.equal(new Date("2026-12-15T00:00:00.000Z").getTime() < window.end.getTime(), true);
});

test("a recorded absence keeps owner text, and a missing unit stays unknown", () => {
  const items = buildPresenceCallOffItems({
    dateIso: DAY,
    overrides: [
      {
        id: "today",
        employeeId: "A",
        employeeFirstName: "A",
        employeeLastName: "Server",
        oldUnitId: null,
        oldUnitName: null,
        newUnitId: null,
        newUnitName: null,
        mealType: null,
        reason: "[call-down:call-off]",
        changedAt: NOW,
        recordedAbsence: true,
      },
      {
        id: "plain",
        employeeId: "B",
        employeeFirstName: "B",
        employeeLastName: "Server",
        oldUnitId: null,
        oldUnitName: null,
        newUnitId: null,
        newUnitName: null,
        mealType: null,
        reason: "Call-off",
        changedAt: NOW,
        recordedAbsence: true,
      },
      {
        id: "absent",
        employeeId: "C",
        employeeFirstName: "C",
        employeeLastName: "Server",
        oldUnitId: null,
        oldUnitName: null,
        newUnitId: null,
        newUnitName: null,
        mealType: null,
        reason: "Employee is absent",
        changedAt: NOW,
        recordedAbsence: true,
      },
      {
        id: "move",
        employeeId: "D",
        employeeFirstName: "D",
        employeeLastName: "Server",
        oldUnitId: null,
        oldUnitName: null,
        newUnitId: "unit-2",
        newUnitName: "2C",
        mealType: null,
        reason: "Moved for training",
        changedAt: NOW,
      },
    ],
  });
  assert.deepEqual(items.map((item) => item.id).sort(), ["absent", "plain", "today"]);
  assert.equal(items.find((item) => item.id === "plain")?.reason, "Call-off");
  assert.equal(items.find((item) => item.id === "absent")?.reason, "Employee is absent");
  assert.equal(items.every((item) => item.newUnitId == null), true);
  assert.equal(items.every((item) => item.coverageHref.includes("unit=")), false);
});

function room(spaceId: string, employeeId: string | null, uncovered: boolean): RuntimeLocationState {
  return {
    identity: {
      location: { kind: "SPACE", spaceId, unitId: "unit-2", departmentId: "dietary", facilityId: "f" },
      displayName: spaceId,
    },
    coverage: {
      availability: "evaluated",
      planLifecycle: "RUNTIME_VISIBLE",
      slots: [
        {
          expectationId: `need-${spaceId}`,
          templateStableKey: "server",
          templateVersion: 1,
          roleKey: "SERVER",
          roleLabel: "Server",
          requiredCount: 1,
          filledCount: uncovered ? 0 : 1,
          state: uncovered ? "UNCOVERED" : "COVERED",
          cycleStableKey: "lunch",
          assignmentIds: employeeId && !uncovered ? [`oa-${employeeId}`] : [],
          assignmentRefs: employeeId && !uncovered
            ? [{ assignmentId: `oa-${employeeId}`, employeeId, employeeDisplayName: employeeId }]
            : [],
          absences: employeeId && uncovered
            ? [{
              assignmentId: `oa-${employeeId}`,
              employeeId,
              employeeDisplayName: employeeId,
              shiftId: `shift-${employeeId}`,
              shiftOccurrenceKey: `shift:${DAY}:shift-${employeeId}`,
            }]
            : [],
        },
      ],
    },
    answers: {
      responsible: {
        need: [{ state: uncovered ? "UNCOVERED" : "COVERED", requiredCount: 1, filledCount: uncovered ? 0 : 1 }],
      },
    },
  } as unknown as RuntimeLocationState;
}

function callOff(id: string, employeeId: string) {
  return {
    dateIso: DAY,
    summary: { total: 1, open: 1, covered: 0 },
    items: [{
      id,
      employeeId,
      employeeName: employeeId,
      templateKey: "call-off" as const,
      templateLabel: "Call-off",
      reason: "Call-off",
      reasonDetails: null,
      oldUnitId: null,
      oldUnitName: null,
      newUnitId: "shift-should-not-place",
      newUnitName: null,
      mealType: null,
      status: "open" as const,
      statusLabel: "Call-off",
      changedAt: NOW,
      staffingHref: `/staffing?date=${DAY}`,
      coverageHref: `/staffing/assignments?date=${DAY}`,
    }],
  };
}

test("team, empty, and department views agree on placed call-offs only", () => {
  const states = [room("2C", "A", true), room("2D", "D", true)];
  const callOffs = [callOff("shift-A", "A"), callOff("shift-D", "A"), callOff("stranger", "Z")];
  const team = presentCoverage({
    departmentIds: ["dietary"],
    states,
    callOffs,
    coverage: [],
    team: true,
    mode: "full",
    places: new Set(["2C"]),
  });
  assert.equal(team.state, "ready");
  if (team.state === "ready") {
    assert.equal(team.model.lines.some((row) => row.id === "shift-A"), true);
    assert.equal(team.model.lines.some((row) => row.id === "shift-D"), false);
    assert.equal(team.model.lines.some((row) => row.title === "Z"), false);
    assert.equal(team.model.metrics.find((row) => row.label === "Coverage gaps")?.value, 1);
  }
  const empty = presentCoverage({
    departmentIds: ["dietary"],
    states,
    callOffs,
    coverage: [],
    team: true,
    mode: "full",
    places: new Set(),
  });
  assert.equal(empty.state, "quiet");
  assert.equal(JSON.stringify(empty).includes("Coverage is in place"), false);
  assert.equal(JSON.stringify(empty).includes("Z"), false);
  const department = presentCoverage({
    departmentIds: ["dietary"],
    states,
    callOffs,
    coverage: [],
    team: false,
    mode: "summary",
  });
  assert.equal(department.state, "ready");
  if (department.state === "ready") {
    assert.equal(department.model.metrics.find((row) => row.label === "Coverage gaps")?.value, 2);
  }
  const unrelated = attentionFromCoverage({
    departmentId: "plant",
    states,
    callDowns: null,
  });
  assert.deepEqual(unrelated, []);
});

test("a failed Coverage source is unavailable instead of all clear", async () => {
  const viewer = { scope: { kind: "DEPARTMENT", departmentId: "dietary" } } as DashboardViewer;
  const facts = {
    departmentIds: ["dietary"],
    runtimeLocations: async () => [],
    dailyCoverage: async () => ({ summary: { floorUncoveredCount: 0 }, employees: [] }),
    callOffs: async () => {
      throw new Error("Simulated unavailable source");
    },
  } as unknown as DashboardFactPack;
  const coverage = await loadCoverage({ viewer, facts, size: "M" });
  const callOffCard = await loadCallOffs({ viewer, facts, size: "M" });
  assert.equal(coverage.state, "unavailable");
  assert.equal(callOffCard.state, "unavailable");
  assert.equal(/Coverage is in place|No call-offs today/i.test(JSON.stringify(coverage)), false);
  assert.equal(/Coverage is in place|No call-offs today/i.test(JSON.stringify(callOffCard)), false);
  assert.equal(presentCallOffs({ callOffs: [], unavailable: true }).state, "unavailable");
});

test("a filled need keeps the absence, and a second open need on that shift still alerts", () => {
  const covered = room("2C", "B", false);
  covered.coverage.slots[0]!.absences = [{
    assignmentId: "oa-A",
    employeeId: "A",
    employeeDisplayName: "A",
    shiftId: "shift-A",
    shiftOccurrenceKey: `shift:${DAY}:shift-A`,
  }];
  const open = room("2D", "A", true);
  const callOffs = [callOff("shift-A", "A")];
  const filled = presentCoverage({
    departmentIds: ["dietary"],
    states: [covered],
    callOffs,
    coverage: [],
    team: false,
    mode: "summary",
  });
  assert.equal(filled.state, "ready");
  if (filled.state === "ready") {
    assert.equal(filled.model.metrics.find((row) => row.label === "Call-offs not covered")?.value, 0);
  }
  const alerts = attentionFromCoverage({ departmentId: "dietary", states: [covered], callDowns: callOffs[0]! });
  assert.equal(alerts.some((item) => /not covered/i.test(item.title)), false);
  const history = presentCallOffs({ callOffs, unresolvedShiftIds: new Set() });
  assert.equal(history.state, "ready");
  if (history.state === "ready") assert.equal(history.model.lines.some((row) => row.id === "shift-A"), true);

  const stillOpen = presentCoverage({
    departmentIds: ["dietary"],
    states: [covered, open],
    callOffs,
    coverage: [],
    team: false,
    mode: "summary",
  });
  assert.equal(stillOpen.state, "ready");
  if (stillOpen.state === "ready") {
    assert.equal(stillOpen.model.metrics.find((row) => row.label === "Call-offs not covered")?.value, 1);
    assert.equal(stillOpen.model.metrics.find((row) => row.label === "Coverage gaps")?.value, 1);
  }
});

test("a draft plan and an unrelated shift do not authorize team call-off details", () => {
  const draft = room("2C", "A", true);
  draft.coverage.planLifecycle = "DRAFT";
  const hidden = callOffsForPlaces(callOff("shift-A", "A"), [draft], new Set(["2C"]));
  assert.equal(hidden.items.length, 0);
  const visible = room("2C", "A", true);
  const unrelated = callOffsForPlaces(
    { ...callOff("shift-D", "A"), items: [...callOff("shift-A", "A").items, ...callOff("shift-D", "A").items] },
    [visible],
    new Set(["2C"]),
  );
  assert.deepEqual(unrelated.items.map((item) => item.id), ["shift-A"]);
});

test("adjacent call-off dates include the next service date, and the matched shift keeps its own date", () => {
  assert.deepEqual(
    coverageCallOffQueryDates(DAY).map((date) => date.toISOString().slice(0, 10)),
    ["2026-12-13", "2026-12-14", "2026-12-15"],
  );
  const linked = assignmentCallOffExclusion({
    employeeId: "A",
    departmentId: "dietary",
    startsAt: parseFacilityLocalScheduledStartOnDate("01:00", DAY, ZONE),
    endsAt: parseFacilityLocalScheduledStartOnDate("05:00", DAY, ZONE),
    serviceDateKey: DAY,
    timeZone: ZONE,
    callOffs: [shift({ serviceDateKey: "2026-12-13", plannedStart: "22:00", plannedEnd: "06:00" })],
  });
  assert.equal(linked.excluded, true);
  assert.equal(linked.shiftId, "shift-A");
  assert.equal(linked.serviceDateKey, "2026-12-13");
  const nextDay = assignmentCallOffExclusion({
    employeeId: "A",
    departmentId: "dietary",
    startsAt: new Date("2026-12-15T03:00:00.000Z"),
    endsAt: new Date("2026-12-15T11:00:00.000Z"),
    serviceDateKey: DAY,
    timeZone: ZONE,
    callOffs: [shift({
      serviceDateKey: "2026-12-15",
      plannedStart: "01:00",
      plannedEnd: "05:00",
    })],
  });
  assert.equal(nextDay.excluded, true);
  assert.equal(nextDay.serviceDateKey, "2026-12-15");
});

test("a planned assignment stays planned, and an absence uses the shift date", () => {
  const projected = projectStaffingResponsibility({
    facilityId: "f",
    serviceDate: DAY,
    departmentId: "dietary",
    spaceId: "2C",
    unitId: "unit-2",
    roleKey: "SERVER",
    roleLabel: "Server",
    cycleStableKey: "lunch",
    state: "NOT_CONFIRMED",
    templateId: "template-server",
    templateVersion: 1,
    plannedLocal: "11:00",
    effectiveLocal: "13:00",
    effectiveInstant: parseFacilityLocalScheduledStartOnDate("13:00", DAY, ZONE),
    fillingAssignments: [{ id: "oa-A", employeeId: "A", label: "A", status: "PLANNED" }],
    absences: [{ shiftId: "shift-A", serviceDate: "2026-12-13", employeeId: "A", label: "A" }],
  });
  assert.equal(projected.assignments[0]?.ownerStatus, "PLANNED");
  assert.equal(projected.need.identity.serviceDate, DAY);
  assert.equal(projected.absences[0]?.identity.occurrenceKey, "shift:2026-12-13:shift-A");
  assert.equal(projected.absences[0]?.identity.serviceDate, "2026-12-13");
  assert.equal(
    new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" }).format(
      projected.need.timing.effectiveInstant!,
    ),
    projected.need.timing.effectiveLocal,
  );
});

test("a failed attention read is not an empty attention list, and a partial floor stays visible", async () => {
  const viewer = { scope: { kind: "DEPARTMENT", departmentId: "dietary" }, scopeDepartmentIds: ["dietary"] } as DashboardViewer;
  const emptyFacts = {
    departmentIds: ["dietary"],
    runtimeLocations: async () => [],
    capabilities: async () => new Map(),
    callOffs: async () => ({ dateIso: DAY, items: [], summary: { total: 0, open: 0, covered: 0 } }),
    assetExceptions: async () => [],
    workOrders: async () => [],
  } as unknown as DashboardFactPack;
  const empty = await loadAttention({ viewer, facts: emptyFacts, size: "M" });
  const missing = await loadAttention({
    viewer,
    facts: { ...emptyFacts, callOffs: async () => { throw new Error("synthetic unavailable read"); } } as DashboardFactPack,
    size: "M",
  });
  assert.equal(empty.state, "quiet");
  assert.equal(missing.state, "unavailable");
  assert.notEqual(JSON.stringify(empty), JSON.stringify(missing));

  const partialViewer = {
    scope: { kind: "FACILITY" },
    scopeDepartmentIds: ["dietary", "other"],
  } as DashboardViewer;
  const presence = callOff("shift-A", "A Pilot");
  const facts = {
    departmentIds: ["dietary", "other"],
    runtimeLocations: async () => [],
    callOffs: async (id: string) => {
      if (id === "dietary") return presence;
      throw new Error("synthetic unavailable read");
    },
    dailyCoverage: async (id: string) => ({
      summary: { floorUncoveredCount: id === "dietary" ? 1 : 0 },
      employees: [],
    }),
  } as unknown as DashboardFactPack;
  const coverage = await loadCoverage({ viewer: partialViewer, facts, size: "M" });
  const callOffCard = await loadCallOffs({ viewer: partialViewer, facts, size: "M" });
  assert.equal(coverage.state, "ready");
  if (coverage.state === "ready") {
    assert.equal(coverage.model.metrics.find((row) => row.label === "Floors uncovered")?.value, 1);
  }
  assert.match(JSON.stringify(callOffCard), /A Pilot/);
  assert.match(JSON.stringify(callOffCard), /incomplete/i);
});

test("a team hides unverified call-offs, and handoff follows the linked shift", async () => {
  const team = { scope: { kind: "TEAM", departmentId: "dietary", teamIds: ["team-c"], roomIds: ["2C"] } } as DashboardViewer;
  const department = { scope: { kind: "DEPARTMENT", departmentId: "dietary" } } as DashboardViewer;
  const recorded = {
    dateIso: DAY,
    summary: { total: 2, open: 2, covered: 0 },
    items: [
      { ...callOff("shift-A", "A Pilot").items[0], reason: "Call-off" },
      { ...callOff("shift-D", "A Pilot").items[0], reason: "2D-only reason", newUnitId: "unit-2" },
    ],
  };
  const states = [room("2C", "A", true)];
  const hidden = await loadCallOffs({
    viewer: team,
    facts: {
      departmentIds: ["dietary"],
      runtimeLocations: async () => { throw new Error("synthetic placement read failure"); },
      callOffs: async () => recorded,
    } as unknown as DashboardFactPack,
    size: "S",
  });
  assert.equal(hidden.state, "unavailable");
  assert.equal(/2D-only|shift-D|A Pilot|Recorded/.test(JSON.stringify(hidden)), false);

  const empty = await loadCallOffs({
    viewer: { scope: { kind: "TEAM", departmentId: "dietary", teamIds: ["team-c"], roomIds: [] } } as DashboardViewer,
    facts: {
      departmentIds: ["dietary"],
      runtimeLocations: async () => { throw new Error("synthetic placement read failure"); },
      callOffs: async () => recorded,
    } as unknown as DashboardFactPack,
    size: "S",
  });
  assert.equal(empty.state, "quiet");

  const board = {
    board: { locations: [{ location: { unitId: "unit-2", rooms: [{ spaceId: "2C" }] }, derivedStatus: "on_track" }] },
    operationContext: {},
  };
  const handoffFacts = {
    departmentIds: ["dietary"],
    runtimeLocations: async () => states,
    operatingBoard: async () => board,
    callOffs: async () => recorded,
  } as unknown as DashboardFactPack;
  const hand = await loadHandoff({ viewer: team, facts: handoffFacts, size: "M" });
  assert.equal(JSON.stringify(hand).includes("2D-only"), false);
  assert.equal(JSON.stringify(hand).includes("shift-D"), false);

  const draft = room("2C", "A", true);
  draft.coverage.planLifecycle = "DRAFT";
  const draftHand = await loadHandoff({
    viewer: team,
    facts: { ...handoffFacts, runtimeLocations: async () => [draft] } as DashboardFactPack,
    size: "M",
  });
  assert.equal(JSON.stringify(draftHand).includes("2D-only"), false);
  assert.equal(JSON.stringify(draftHand).includes("Call-off"), false);

  const lost = await loadHandoff({
    viewer: team,
    facts: { ...handoffFacts, callOffs: async () => { throw new Error("synthetic unavailable read"); } } as DashboardFactPack,
    size: "M",
  });
  assert.equal(lost.state, "unavailable");
  assert.equal(JSON.stringify(lost).includes("clear handoff"), false);

  const departmentHand = await loadHandoff({ viewer: department, facts: handoffFacts, size: "M" });
  assert.match(JSON.stringify(departmentHand), /2D-only/);
  assert.match(JSON.stringify(departmentHand), /Call-off/);
});
