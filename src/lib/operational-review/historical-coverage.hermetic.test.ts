/**
 * TL-02F3 historical Coverage. Day and Range share one calculation.
 * These fixtures are synthetic. They do not establish a facility incident.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CanonicalRangeReview } from "@/app/(protected)/reports/canonical-range-review";
import { CanonicalReview } from "@/app/(protected)/reports/canonical-review";
import { resolveCycleWindowInstants } from "@/lib/operational-cycles/cycle-windows";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { coverageCallOffQueryDates } from "@/lib/scheduling/call-off-window";

import { composeOperationalReviewDay } from "./compose-operational-review-day";
import { composeOperationalReviewRange } from "./compose-operational-review-range";
import { loadOperationalReviewDayFacts } from "./load-operational-review-day-facts";
import { loadOperationalReviewRangeFacts } from "./load-operational-review-range-facts";
import { presentOperationalReviewDay } from "./present-operational-review-day";
import { presentOperationalReviewRange } from "./present-operational-review-range";
import type {
  OperationalReviewDayFacts,
  ReviewAssignmentFact,
  ReviewCallOffFact,
  ReviewCoverageEpisodeFact,
  ReviewCoverageTemplateFact,
} from "./types";

const DAY = "2026-12-14";
const ZONE = "America/New_York";

function cycle(partial: Partial<OperationalCycleDefinition> & { stableKey: string; label: string }): OperationalCycleDefinition {
  return {
    id: partial.stableKey,
    parentStableKey: null,
    nodeKind: "PERIOD",
    version: 1,
    description: null,
    cycleType: "SERVICE",
    displaySequence: 1,
    startLocal: "12:00",
    endLocal: "13:00",
    overnight: false,
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    effectiveFrom: new Date(`${DAY}T00:00:00.000Z`),
    effectiveTo: null,
    mealType: null,
    locationMode: "ALL_DEPARTMENT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: "PUBLISHED",
    unitIds: [],
    spaceIds: [],
    milestoneTimes: [],
    keyTimeGroups: [],
    ...partial,
  };
}

function template(partial: Partial<ReviewCoverageTemplateFact> & { id: string; departmentId: string }): ReviewCoverageTemplateFact {
  return {
    stableKey: "server",
    version: 1,
    status: "PUBLISHED",
    isActive: true,
    effectiveFrom: DAY,
    effectiveTo: null,
    items: [
      {
        id: "item",
        roleKey: "SERVER",
        roleLabel: "Server",
        requiredCount: 1,
        unitId: null,
        spaceId: "2C",
        applicableOperationalCycleStableKeys: ["lunch"],
      },
    ],
    ...partial,
  };
}

function assignment(partial: Partial<ReviewAssignmentFact> & { id: string }): ReviewAssignmentFact {
  return {
    departmentId: "d",
    roleKey: "SERVER",
    status: "ACTIVE",
    unitId: "north",
    coveredSpaceIds: ["2C"],
    startsAt: new Date("2026-12-14T12:00:00.000Z"),
    endsAt: new Date("2026-12-14T20:00:00.000Z"),
    employeeId: "a-person",
    employeeDisplayName: "Front Server",
    locationChangedDuringEdits: false,
    ...partial,
  };
}

function facts(partial: Partial<OperationalReviewDayFacts> = {}): OperationalReviewDayFacts {
  return {
    facilityId: "f",
    facilityLabel: "Front Park",
    departmentId: "d",
    departmentIds: ["d"],
    serviceDate: DAY,
    timezone: ZONE,
    now: new Date("2026-12-16T17:08:00.000Z"),
    todayKey: "2026-12-16",
    spaces: [
      { spaceId: "2C", displayLabel: "2C Front Park", parentUnitId: "north", parentUnitLabel: "North", unitType: "RESIDENT_AREA" },
      { spaceId: "2D", displayLabel: "2D Delaware Park", parentUnitId: "north", parentUnitLabel: "North", unitType: "RESIDENT_AREA" },
    ],
    attachmentSegments: [],
    evidenceRecords: [],
    coverageTemplates: [template({ id: "t", departmentId: "d" })],
    assignments: [assignment({ id: "a" })],
    plans: [{ departmentId: "d", status: "CONFIRMED" }],
    cycles: [{ ...cycle({ stableKey: "lunch", label: "Lunch" }), departmentId: "d" }],
    publishedCyclesForLogs: [],
    serveryMilestoneActuals: [],
    keyTimeActuals: [],
    scheduledPresence: [],
    presenceExceptions: [],
    assetImpacts: [],
    legacySubmissionPresent: false,
    ...partial,
  };
}

function rows(dayFacts: OperationalReviewDayFacts, spaceId?: string | null) {
  const presented = presentOperationalReviewDay(composeOperationalReviewDay(dayFacts), {
    spaceId: spaceId ?? null,
    todayKey: "2026-12-16",
  });
  return presented.coverage.slots.map((row) => [row.roleLabel, row.state, row.requiredCount, row.assignedCount, row.spaceId]);
}

test("a morning assignment does not fill Lunch and boundary contact is half-open", () => {
  const morning = facts({
    assignments: [assignment({ id: "a", startsAt: new Date("2026-12-14T12:00:00.000Z"), endsAt: new Date("2026-12-14T15:00:00.000Z") })],
  });
  assert.deepEqual(rows(morning), [["Server", "uncovered", 1, 0, "2C"]]);

  const endsAtStart = facts({
    assignments: [assignment({ id: "a", startsAt: new Date("2026-12-14T12:00:00.000Z"), endsAt: new Date("2026-12-14T17:00:00.000Z") })],
  });
  assert.deepEqual(rows(endsAtStart), [["Server", "uncovered", 1, 0, "2C"]]);

  const startsAtEnd = facts({
    assignments: [assignment({ id: "a", startsAt: new Date("2026-12-14T18:00:00.000Z"), endsAt: new Date("2026-12-14T20:00:00.000Z") })],
  });
  assert.deepEqual(rows(startsAtEnd), [["Server", "uncovered", 1, 0, "2C"]]);

  const covers = facts();
  assert.deepEqual(rows(covers), [["Server", "covered", 1, 1, "2C"]]);
});

test("call-off, replacement, and adjacent shifts follow the recorded shift", () => {
  const callOff: ReviewCallOffFact = {
    id: "shift-a",
    employeeId: "a-person",
    departmentId: "d",
    serviceDateKey: DAY,
    plannedStart: "07:00",
    plannedEnd: "15:00",
  };
  const calledOff = facts({ coverageCallOffs: [callOff] });
  const presented = presentOperationalReviewDay(composeOperationalReviewDay(calledOff), { todayKey: "2026-12-16" });
  assert.deepEqual(rows(calledOff), [["Server", "uncovered", 1, 0, "2C"]]);
  assert.deepEqual(presented.coverage.assignments.map((row) => row.id), ["a"]);

  const replacement = facts({
    coverageCallOffs: [callOff],
    assignments: [
      assignment({ id: "a" }),
      assignment({ id: "b", employeeId: "b-person", employeeDisplayName: "Replacement Server", status: "PLANNED" }),
    ],
  });
  const replaced = composeOperationalReviewDay(replacement);
  assert.deepEqual(replaced.coverage.slots[0]?.fillingAssignmentIds, ["b"]);
  assert.deepEqual(replaced.coverage.assignments.map((row) => row.id), ["a", "b"]);

  const otherDepartment = facts({
    coverageCallOffs: [{ ...callOff, departmentId: "evs" }],
  });
  assert.equal(composeOperationalReviewDay(otherDepartment).coverage.slots[0]?.state, "covered");

  const night = facts({
    serviceDate: DAY,
    cycles: [{ ...cycle({ stableKey: "night", label: "Night", startLocal: "22:00", endLocal: "02:00", overnight: true }), departmentId: "d" }],
    coverageTemplates: [template({
      id: "t",
      departmentId: "d",
      items: [{
        id: "item",
        roleKey: "SERVER",
        roleLabel: "Server",
        requiredCount: 1,
        unitId: null,
        spaceId: "2C",
        applicableOperationalCycleStableKeys: ["night"],
      }],
    })],
    assignments: [assignment({
      id: "a",
      startsAt: new Date("2026-12-15T03:00:00.000Z"),
      endsAt: new Date("2026-12-15T07:00:00.000Z"),
    })],
    coverageCallOffs: [{
      id: "shift-next",
      employeeId: "a-person",
      departmentId: "d",
      serviceDateKey: "2026-12-15",
      plannedStart: "00:00",
      plannedEnd: "06:00",
    }],
    scheduledPresence: [],
    presenceExceptions: [],
  });
  assert.equal(composeOperationalReviewDay(night).coverage.slots[0]?.state, "uncovered");
  assert.equal(composeOperationalReviewDay(night).presence.exceptions.length, 0);

  const touching = facts({
    ...night,
    coverageCallOffs: [{ ...night.coverageCallOffs![0]!, plannedStart: "02:00" }],
  });
  assert.equal(composeOperationalReviewDay(touching).coverage.slots[0]?.state, "covered");
});

test("explicit rooms stay in their room and overlapping needs count once", () => {
  const sibling = facts({
    assignments: [
      assignment({ id: "a", employeeDisplayName: "Front Server" }),
      assignment({ id: "s", employeeId: "s-person", employeeDisplayName: "Sibling Server", coveredSpaceIds: ["2D"] }),
    ],
  });
  const selected = presentOperationalReviewDay(composeOperationalReviewDay(sibling), {
    spaceId: "2C",
    todayKey: "2026-12-16",
  });
  const markup = renderToStaticMarkup(
    createElement(CanonicalReview, { presentation: selected, spaceId: "2C", todayKey: "2026-12-16" }),
  );
  assert.deepEqual(selected.coverage.assignments.map((row) => row.id), ["a"]);
  assert.equal(markup.includes("Sibling Server"), false);
  assert.equal(markup.includes("Front Server"), true);

  const allRooms = presentOperationalReviewDay(composeOperationalReviewDay(sibling), { todayKey: "2026-12-16" });
  assert.deepEqual(allRooms.coverage.assignments.map((row) => row.id).sort(), ["a", "s"]);

  const unitWide = facts({
    assignments: [assignment({ id: "a", coveredSpaceIds: [], unitId: "north" })],
  });
  assert.equal(composeOperationalReviewDay(unitWide).coverage.slots.find((row) => row.spaceId === "2C")?.state, "covered");

  const unmetRoom = facts({ assignments: [] });
  assert.equal(composeOperationalReviewDay(unmetRoom).coverage.slots.find((row) => row.spaceId === "2D"), undefined);

  for (const order of [["item", "u"], ["u", "item"]] as const) {
    const overlapping = facts({
      assignments: [assignment({ id: "a" })],
      coverageTemplates: [template({
        id: "t",
        departmentId: "d",
        items: order.map((id) => ({
          id,
          roleKey: "SERVER",
          roleLabel: "Server",
          requiredCount: id === "u" ? 2 : 1,
          unitId: id === "u" ? "north" : null,
          spaceId: id === "u" ? null : "2C",
          applicableOperationalCycleStableKeys: ["lunch"],
        })),
      })],
    });
    const slot = composeOperationalReviewDay(overlapping).coverage.slots.filter((row) => row.spaceId === "2C");
    assert.equal(slot.length, 1);
    assert.equal(slot[0]?.state, "at_risk");
    assert.equal(slot[0]?.requiredCount, 2);
    assert.equal(slot[0]?.filledCount, 1);
    assert.deepEqual([...(slot[0]?.sourceItemIds ?? [])].sort(), ["item", "u"]);
  }

  const unmetSources = facts({
    assignments: [],
    coverageTemplates: [template({
      id: "t",
      departmentId: "d",
      items: [
        { id: "item", roleKey: "SERVER", roleLabel: "Server", requiredCount: 1, unitId: null, spaceId: "2C", applicableOperationalCycleStableKeys: ["lunch"] },
        { id: "u", roleKey: "SERVER", roleLabel: "Server", requiredCount: 2, unitId: "north", spaceId: null, applicableOperationalCycleStableKeys: ["lunch"] },
      ],
    })],
  });
  const unmet = composeOperationalReviewDay(unmetSources).coverage.slots.filter((row) => row.spaceId === "2C");
  assert.equal(unmet.length, 1);
  assert.equal(unmet[0]?.state, "uncovered");
  assert.equal(unmet[0]?.requiredCount, 2);
});

test("two departments keep independent needs when they share a room and a key", () => {
  for (const reverse of [false, true]) {
    const dietary = template({
      id: "t",
      departmentId: "d",
      items: [{
        id: "item",
        roleKey: "SERVER",
        roleLabel: "Server",
        requiredCount: 1,
        unitId: null,
        spaceId: "2C",
        applicableOperationalCycleStableKeys: [],
      }],
    });
    const evs = template({
      id: "t-evs",
      departmentId: "evs",
      stableKey: "server",
      items: [{
        id: "item-e",
        roleKey: "EVS",
        roleLabel: "EVS server",
        requiredCount: 1,
        unitId: null,
        spaceId: "2C",
        applicableOperationalCycleStableKeys: [],
      }],
    });
    const day = facts({
      departmentId: null,
      departmentIds: reverse ? ["evs", "d"] : ["d", "evs"],
      cycles: [],
      plans: [
        { departmentId: "d", status: "CONFIRMED" },
        { departmentId: "evs", status: "CONFIRMED" },
      ],
      coverageTemplates: reverse ? [evs, dietary] : [dietary, evs],
      assignments: [assignment({ id: "evs-a", departmentId: "evs", employeeId: "evs-person", roleKey: "EVS" })],
    });
    const slots = composeOperationalReviewDay(day).coverage.slots
      .filter((row) => row.spaceId === "2C")
      .map((row) => [row.roleLabel, row.state, row.filledCount])
      .sort();
    assert.deepEqual(slots, [["EVS server", "covered", 1], ["Server", "uncovered", 0]]);
  }
});

test("a retired version governs its closed interval and an ambiguous interval proves nothing", () => {
  const retired = facts({
    coverageTemplates: [template({ id: "t", departmentId: "d", status: "RETIRED", isActive: false, effectiveTo: DAY })],
  });
  assert.equal(composeOperationalReviewDay(retired).coverage.slots[0]?.state, "covered");

  const ambiguous = facts({
    coverageTemplates: [
      template({ id: "t", departmentId: "d" }),
      template({ id: "t2", departmentId: "d", version: 2, items: [{ id: "n2", roleKey: "SERVER", roleLabel: "Server", requiredCount: 1, unitId: null, spaceId: "2C", applicableOperationalCycleStableKeys: ["lunch"] }] }),
    ],
  });
  const model = composeOperationalReviewDay(ambiguous);
  assert.equal(model.coverage.availability.status, "unavailable");
  assert.equal(model.coverage.slots.length, 0);
});

test("draft plans stay distinct from verified gaps", () => {
  const empty = facts({ plans: [{ departmentId: "d", status: "DRAFT" }], assignments: [] });
  const emptyModel = composeOperationalReviewDay(empty);
  assert.equal(emptyModel.coverage.slots[0]?.state, "not_yet_assigned");
  const emptyPresented = presentOperationalReviewDay(emptyModel, { todayKey: "2026-12-16" });
  assert.equal(emptyPresented.summaryItems.some((item) => /coverage gap/i.test(item.label)), false);

  const filled = facts({ plans: [{ departmentId: "d", status: "DRAFT" }] });
  const filledModel = composeOperationalReviewDay(filled);
  assert.equal(filledModel.coverage.slots[0]?.state, "not_confirmed");
  const filledPresented = presentOperationalReviewDay(filledModel, { todayKey: "2026-12-16" });
  assert.equal(filledPresented.summaryItems.some((item) => /coverage gap/i.test(item.label)), false);
});

test("both DST boundaries stay half-open against the resolved window", () => {
  for (const serviceDate of ["2026-03-08", "2026-11-01"]) {
    const period = cycle({ stableKey: "early", label: "Early", startLocal: "01:00", endLocal: "03:00" });
    const window = resolveCycleWindowInstants({
      operationalDateKey: serviceDate,
      facilityTimezone: ZONE,
      overnight: false,
      startLocal: "01:00",
      endLocal: "03:00",
    });
    assert.ok(window?.startsAt && window.endsAt);
    const base = facts({
      serviceDate,
      cycles: [{ ...period, departmentId: "d" }],
      coverageTemplates: [template({
        id: "t",
        departmentId: "d",
        effectiveFrom: "2026-01-01",
        items: [{
          id: "item",
          roleKey: "SERVER",
          roleLabel: "Server",
          requiredCount: 1,
          unitId: null,
          spaceId: "2C",
          applicableOperationalCycleStableKeys: ["early"],
        }],
      })],
    });
    const covers = facts({
      ...base,
      assignments: [assignment({ id: "a", startsAt: window.startsAt, endsAt: window.endsAt })],
    });
    const endsAtStart = facts({
      ...base,
      assignments: [assignment({ id: "a", startsAt: new Date(window.startsAt.getTime() - 60 * 60 * 1000), endsAt: window.startsAt })],
    });
    const startsAtEnd = facts({
      ...base,
      assignments: [assignment({ id: "a", startsAt: window.endsAt, endsAt: new Date(window.endsAt.getTime() + 60 * 60 * 1000) })],
    });
    assert.equal(composeOperationalReviewDay(covers).coverage.slots[0]?.state, "covered", serviceDate);
    assert.equal(composeOperationalReviewDay(endsAtStart).coverage.slots[0]?.state, "uncovered", serviceDate);
    assert.equal(composeOperationalReviewDay(startsAtEnd).coverage.slots[0]?.state, "uncovered", serviceDate);
  }
});

test("an empty scope is evaluated and childless unit periods stay separate", () => {
  const empty = facts({
    departmentId: null,
    departmentIds: [],
    coverageTemplates: [],
    assignments: [],
    plans: [],
    cycles: [],
    spaces: [],
  });
  const emptyModel = composeOperationalReviewDay(empty);
  assert.equal(emptyModel.coverage.availability.status, "evaluated");
  assert.equal(emptyModel.coverage.slots.length, 0);

  const childless = facts({
    spaces: [],
    childlessUnits: [{ id: "north", name: "North", unitType: "RESIDENT_AREA" }],
    cycles: [
      { ...cycle({ stableKey: "breakfast", label: "Breakfast", startLocal: "07:00", endLocal: "08:00" }), departmentId: "d" },
      { ...cycle({ stableKey: "lunch", label: "Lunch" }), departmentId: "d" },
    ],
    coverageTemplates: [template({
      id: "t",
      departmentId: "d",
      items: [
        { id: "b", roleKey: "SERVER", roleLabel: "Server", requiredCount: 1, unitId: "north", spaceId: null, applicableOperationalCycleStableKeys: ["breakfast"] },
        { id: "l", roleKey: "SERVER", roleLabel: "Server", requiredCount: 1, unitId: "north", spaceId: null, applicableOperationalCycleStableKeys: ["lunch"] },
        { id: "u", roleKey: "SERVER", roleLabel: "Server", requiredCount: 1, unitId: "north", spaceId: null, applicableOperationalCycleStableKeys: [] },
      ],
    })],
    assignments: [],
  });
  const slots = composeOperationalReviewDay(childless).coverage.slots;
  assert.equal(slots.length, 3);
  assert.equal(slots.every((row) => row.spaceId === null), true);
  assert.equal(new Set(slots.map((row) => row.occurrenceKey)).size, 3);
  assert.equal(slots.some((row) => row.occurrenceKey?.includes("no-cycle")), true);
});

test("a reconstructed count stays separate from observed episode history", () => {
  const callOff: ReviewCallOffFact = {
    id: "shift-a",
    employeeId: "a-person",
    departmentId: "d",
    serviceDateKey: DAY,
    plannedStart: "07:00",
    plannedEnd: "15:00",
  };
  const replacement = [
    assignment({ id: "a" }),
    assignment({ id: "b", employeeId: "b-person", employeeDisplayName: "Replacement Server", status: "PLANNED" }),
  ];
  const episode = (closeReason: ReviewCoverageEpisodeFact["closeReason"]): ReviewCoverageEpisodeFact => ({
    id: `episode-${closeReason ?? "open"}`,
    departmentId: "d",
    spaceId: "2C",
    responsibility: "SERVER",
    cycleStableKey: "lunch",
    serviceDateKey: DAY,
    closeReason,
    openingState: "UNCOVERED",
  });

  const without = presentOperationalReviewDay(composeOperationalReviewDay(facts({
    assignments: replacement,
    coverageCallOffs: [callOff],
    coverageEpisodes: [],
  })), { todayKey: "2026-12-16" });
  assert.equal(without.coverage.slots[0]?.assignedCount, 1);
  assert.equal(without.coverage.observedEpisodes.length, 0);
  const withoutMarkup = renderToStaticMarkup(
    createElement(CanonicalReview, { presentation: without, spaceId: null, todayKey: "2026-12-16" }),
  );
  assert.equal(withoutMarkup.includes("continuous coverage"), false);

  for (const closeReason of ["RESTORED", "SERVICE_WINDOW_ENDED", "REQUIREMENT_REMOVED", null] as const) {
    const withEpisode = presentOperationalReviewDay(composeOperationalReviewDay(facts({
      assignments: replacement,
      coverageCallOffs: [callOff],
      coverageEpisodes: [episode(closeReason)],
    })), { todayKey: "2026-12-16" });
    assert.equal(withEpisode.coverage.slots[0]?.assignedCount, 1);
    assert.equal(withEpisode.coverage.slots[0]?.requiredCount, 1);
    assert.equal(withEpisode.coverage.observedEpisodes.length, 1);
    const markup = renderToStaticMarkup(
      createElement(CanonicalReview, { presentation: withEpisode, spaceId: null, todayKey: "2026-12-16" }),
    );
    assert.equal(markup.includes(withEpisode.coverage.observedEpisodes[0]!.note), true);
    if (closeReason === "RESTORED") assert.match(withEpisode.coverage.observedEpisodes[0]!.note, /restored/i);
    if (closeReason === "SERVICE_WINDOW_ENDED") assert.match(withEpisode.coverage.observedEpisodes[0]!.note, /service window ended/i);
    if (closeReason === "REQUIREMENT_REMOVED") assert.match(withEpisode.coverage.observedEpisodes[0]!.note, /requirement was removed/i);
    if (closeReason === null) assert.match(withEpisode.coverage.observedEpisodes[0]!.note, /does not prove continuous coverage/i);
  }
});

test("Range totals and the Day link match a direct Day read", () => {
  const dayFacts = facts();
  const direct = presentOperationalReviewDay(composeOperationalReviewDay(dayFacts), { todayKey: "2026-12-16" });
  const range = presentOperationalReviewRange(composeOperationalReviewRange({
    days: [composeOperationalReviewDay(dayFacts)],
    startServiceDate: DAY,
    endServiceDate: DAY,
    todayKey: "2026-12-16",
  }));
  assert.deepEqual(range.presentedDays[0]?.coverage.slots, direct.coverage.slots);
  assert.match(range.days[0]?.href ?? "", /2026-12-14/);
  const markup = renderToStaticMarkup(
    createElement(CanonicalRangeReview, { presentation: range, spaceId: null, start: DAY, end: DAY, todayKey: "2026-12-16" }),
  );
  assert.equal(markup.includes(range.days[0]!.href), true);
});

function reviewClient(input: { throwOn?: string[]; rows?: Record<string, unknown[]> }) {
  const calls: Array<{ model: string; args: unknown }> = [];
  const client = new Proxy({}, {
    get(_target, model: string) {
      return new Proxy({}, {
        get(_inner, method: string) {
          return async (args: unknown) => {
            calls.push({ model, args });
            if (input.throwOn?.includes(model) && method === "findMany") {
              throw new Error(`synthetic unavailable ${model}`);
            }
            if (method === "findFirst" || method === "findUnique") {
              if (model === "facility") return { id: "f", displayName: "Front Park", timezone: ZONE };
              return null;
            }
            if (method !== "findMany") return null;
            return input.rows?.[model] ?? [];
          };
        },
      });
    },
  });
  return { client: client as never, calls };
}

const publishedTemplate = {
  id: "t",
  departmentId: "d",
  stableKey: "server",
  version: 1,
  status: "PUBLISHED",
  isActive: true,
  effectiveFrom: new Date(`${DAY}T00:00:00.000Z`),
  effectiveTo: null,
  items: [{
    id: "item",
    roleKey: "SERVER",
    roleLabel: "Server",
    requiredCount: 1,
    unitId: null,
    spaceId: "2C",
    applicableOperationalCycleStableKeys: [],
  }],
};

test("a failed coverage read leaves the day usable and does not invent a result", async () => {
  for (const modelName of ["operationalAssignmentTemplate", "operationalAssignmentPlan", "operationalAssignment", "scheduleEntry"]) {
    const { client } = reviewClient({
      throwOn: [modelName],
      rows: {
        department: [{ id: "d", name: "Dietary", key: "dietary" }],
        unitSpace: [{ id: "2C", name: "2C", unitId: "north", unit: { id: "north", name: "North", unitType: "RESIDENT_AREA" } }],
        operationalAssignmentTemplate: [publishedTemplate],
        operationalAssignmentPlan: [{ departmentId: "d", status: "CONFIRMED", serviceDate: new Date(`${DAY}T00:00:00.000Z`) }],
        operationalAssignment: [{
          id: "a",
          departmentId: "d",
          roleKey: "SERVER",
          status: "ACTIVE",
          unitId: "north",
          startsAt: new Date("2026-12-14T12:00:00.000Z"),
          endsAt: new Date("2026-12-14T20:00:00.000Z"),
          employeeId: "a-person",
          serviceDate: new Date(`${DAY}T00:00:00.000Z`),
          employee: { firstName: "Front", lastName: "Server" },
          locations: [{ unitSpaceId: "2C" }],
        }],
      },
    });
    const loaded = await loadOperationalReviewDayFacts({
      client,
      facilityId: "f",
      serviceDate: DAY,
      departmentId: "d",
      now: new Date("2026-12-16T17:08:00.000Z"),
      recordsProvided: true,
    });
    const model = composeOperationalReviewDay(loaded);
    assert.equal(loaded.coverageSourcesUnavailable, true, modelName);
    assert.equal(model.coverage.availability.status, "unavailable");
    assert.equal(model.coverage.slots.length, 0);
    assert.equal(model.evidence.availability.status, "evaluated");
  }
});

test("edit history failure warns and keeps the verified count", async () => {
  const { client } = reviewClient({
    throwOn: ["operationalAssignmentEvent"],
    rows: {
      department: [{ id: "d", name: "Dietary", key: "dietary" }],
      unitSpace: [{ id: "2C", name: "2C", unitId: "north", unit: { id: "north", name: "North", unitType: "RESIDENT_AREA" } }],
      operationalAssignmentTemplate: [publishedTemplate],
      operationalAssignmentPlan: [{ departmentId: "d", status: "CONFIRMED", serviceDate: new Date(`${DAY}T00:00:00.000Z`) }],
      operationalAssignment: [{
        id: "a",
        departmentId: "d",
        roleKey: "SERVER",
        status: "ACTIVE",
        unitId: "north",
        startsAt: new Date("2026-12-14T12:00:00.000Z"),
        endsAt: new Date("2026-12-14T20:00:00.000Z"),
        employeeId: "a-person",
        serviceDate: new Date(`${DAY}T00:00:00.000Z`),
        employee: { firstName: "Front", lastName: "Server" },
        locations: [{ unitSpaceId: "2C" }],
      }],
    },
  });
  const loaded = await loadOperationalReviewDayFacts({
    client,
    facilityId: "f",
    serviceDate: DAY,
    departmentId: "d",
    now: new Date("2026-12-16T17:08:00.000Z"),
    recordsProvided: true,
  });
  const presented = presentOperationalReviewDay(composeOperationalReviewDay(loaded), { todayKey: "2026-12-16" });
  assert.equal(loaded.assignmentHistoryUnavailable, true);
  assert.equal(presented.coverage.slots[0]?.state, "covered");
  assert.match(presented.coverage.assignmentEditLimitation ?? "", /incomplete/i);
});

test("adjacent schedule dates are queried for overlap and do not become presence rows", async () => {
  const { client, calls } = reviewClient({
    rows: {
      department: [{ id: "d", name: "Dietary", key: "dietary" }],
      unitSpace: [{ id: "2C", name: "2C", unitId: "north", unit: { id: "north", name: "North", unitType: "RESIDENT_AREA" } }],
      scheduleEntry: [
        {
          id: "today",
          date: new Date(`${DAY}T00:00:00.000Z`),
          employeeId: "a-person",
          departmentId: "d",
          shift: "DAY",
          plannedStart: "07:00",
          plannedEnd: "15:00",
          calledOffAt: new Date("2026-12-14T16:00:00.000Z"),
          callOffReason: "Sick",
          employee: { firstName: "Front", lastName: "Server" },
        },
        {
          id: "next",
          date: new Date("2026-12-15T00:00:00.000Z"),
          employeeId: "a-person",
          departmentId: "d",
          shift: "NIGHT",
          plannedStart: "00:00",
          plannedEnd: "06:00",
          calledOffAt: new Date("2026-12-15T04:00:00.000Z"),
          callOffReason: "Sick",
          employee: { firstName: "Front", lastName: "Server" },
        },
      ],
    },
  });
  const loaded = await loadOperationalReviewDayFacts({
    client,
    facilityId: "f",
    serviceDate: DAY,
    departmentId: "d",
    now: new Date("2026-12-16T17:08:00.000Z"),
    recordsProvided: true,
  });
  const scheduleCall = calls.find((call) => call.model === "scheduleEntry");
  const where = (scheduleCall?.args as { where?: { date?: { in?: Date[] } } })?.where;
  assert.deepEqual(
    (where?.date?.in ?? []).map((date) => date.toISOString()),
    coverageCallOffQueryDates(DAY).map((date) => date.toISOString()),
  );
  assert.deepEqual(loaded.scheduledPresence.map((row) => row.id), ["today"]);
  assert.deepEqual(loaded.presenceExceptions.map((row) => row.id), ["today"]);
  assert.equal(loaded.presenceExceptions[0]?.recordedCallOff, true);
  assert.deepEqual((loaded.coverageCallOffs ?? []).map((row) => row.id).sort(), ["next", "today"]);
});

test("a failed range source stays unavailable without inventing an all-clear day", async () => {
  const { client } = reviewClient({
    throwOn: ["operationalAssignmentTemplate"],
    rows: {
      department: [{ id: "d", name: "Dietary", key: "dietary" }],
      unitSpace: [{ id: "2C", name: "2C", unitId: "north", unit: { id: "north", name: "North", unitType: "RESIDENT_AREA" } }],
    },
  });
  const loaded = await loadOperationalReviewRangeFacts({
    client,
    facilityId: "f",
    startServiceDate: DAY,
    endServiceDate: DAY,
    keys: [DAY],
    departmentId: "d",
    now: new Date("2026-12-16T17:08:00.000Z"),
    recordsProvided: true,
  });
  const day = loaded.factsByDate.get(DAY);
  assert.equal(day?.coverageSourcesUnavailable, true);
  const presented = presentOperationalReviewRange(composeOperationalReviewRange({
    days: [composeOperationalReviewDay(day!)],
    startServiceDate: DAY,
    endServiceDate: DAY,
    todayKey: "2026-12-16",
  }));
  assert.equal(presented.presentedDays[0]?.coverage.slots.length, 0);
  const markup = renderToStaticMarkup(
    createElement(CanonicalRangeReview, { presentation: presented, spaceId: null, start: DAY, end: DAY, todayKey: "2026-12-16" }),
  );
  assert.match(markup, /Coverage unavailable/);
});

test("a Unit need stays inside the department's responsible rooms", () => {
  const shared = facts({
    departmentId: null,
    departmentIds: ["d", "evs"],
    spaces: [
      {
        spaceId: "2C",
        displayLabel: "2C",
        parentUnitId: "north",
        parentUnitLabel: "North",
        unitType: "RESIDENT_AREA",
        responsibleDepartmentIds: ["d"],
      },
      {
        spaceId: "2D",
        displayLabel: "2D",
        parentUnitId: "north",
        parentUnitLabel: "North",
        unitType: "RESIDENT_AREA",
        responsibleDepartmentIds: ["evs"],
      },
    ],
    units: [{ id: "north", name: "North", unitType: "RESIDENT_AREA", responsibleDepartmentIds: ["d", "evs"] }],
    coverageTemplates: [template({
      id: "t",
      departmentId: "d",
      items: [{
        id: "unit-need",
        roleKey: "SERVER",
        roleLabel: "Server",
        requiredCount: 1,
        unitId: "north",
        spaceId: null,
        applicableOperationalCycleStableKeys: ["lunch"],
      }],
    })],
  });
  const slots = composeOperationalReviewDay(shared).coverage.slots;
  assert.deepEqual(slots.map((row) => [row.departmentId, row.spaceId, row.state]), [["d", "2C", "covered"]]);

  const childless = facts({
    ...shared,
    spaces: shared.spaces.map((space) => ({ ...space, responsibleDepartmentIds: ["evs"] })),
    assignments: [assignment({ id: "a", coveredSpaceIds: [] })],
  });
  const unitSlots = composeOperationalReviewDay(childless).coverage.slots;
  assert.deepEqual(unitSlots.map((row) => [row.departmentId, row.spaceId, row.state]), [["d", null, "covered"]]);
  assert.equal(new Set(unitSlots.map((row) => row.occurrenceKey)).size, unitSlots.length);
});

test("a room shift does not carry another room's call-off, and an unverified room stays blank", () => {
  const dayFacts = facts({
    assignments: [
      assignment({ id: "a" }),
      assignment({
        id: "eve",
        coveredSpaceIds: ["2D"],
        startsAt: new Date("2026-12-14T20:00:00.000Z"),
        endsAt: new Date("2026-12-15T04:00:00.000Z"),
      }),
    ],
    scheduledPresence: [
      {
        id: "work",
        employeeId: "a-person",
        employeeDisplayName: "Front Server",
        unitId: null,
        departmentId: "d",
        shift: "LUNCH",
        plannedStart: "07:00",
        plannedEnd: "15:00",
      },
      {
        id: "eveShift",
        employeeId: "a-person",
        employeeDisplayName: "Front Server",
        unitId: null,
        departmentId: "d",
        shift: "DINNER",
        plannedStart: "15:00",
        plannedEnd: "23:00",
      },
    ],
    presenceExceptions: [{
      id: "eveShift",
      employeeId: "a-person",
      employeeDisplayName: "Front Server",
      departmentId: "d",
      reason: "Sick",
      oldUnitId: null,
      newUnitId: "",
      recordedCallOff: true,
      plannedStart: "15:00",
      plannedEnd: "23:00",
    }],
  });
  const model = composeOperationalReviewDay(dayFacts);
  const room2C = presentOperationalReviewDay(model, { spaceId: "2C", todayKey: "2026-12-16" });
  assert.deepEqual(room2C.presence.scheduled.map((row) => row.scheduleEntryId), ["work"]);
  assert.deepEqual(room2C.presence.exceptions, []);
  const room2D = presentOperationalReviewDay(model, { spaceId: "2D", todayKey: "2026-12-16" });
  assert.deepEqual(room2D.presence.scheduled.map((row) => row.scheduleEntryId), ["eveShift"]);
  assert.deepEqual(room2D.presence.exceptions.map((row) => row.overrideId), ["eveShift"]);
  const hidden = presentOperationalReviewDay(model, { spaceId: "missing", todayKey: "2026-12-16" });
  assert.deepEqual(hidden.coverage.assignments, []);
  assert.deepEqual(hidden.presence.scheduled, []);
  assert.deepEqual(hidden.coverage.observedEpisodes, []);
});

test("disagreeing period versions stay unavailable in either order", () => {
  const retired = {
    ...cycle({ stableKey: "lunch", label: "Old", startLocal: "07:00", endLocal: "08:00" }),
    id: "old",
    version: 1,
    status: "RETIRED" as const,
    departmentId: "d",
  };
  const live = { ...cycle({ stableKey: "lunch", label: "Lunch" }), id: "live", version: 2, departmentId: "d" };
  const states = [ [retired, live], [live, retired] ].map((cycles) =>
    composeOperationalReviewDay(facts({
      cycles,
      assignments: [assignment({
        id: "a",
        startsAt: new Date("2026-12-14T12:00:00.000Z"),
        endsAt: new Date("2026-12-14T15:00:00.000Z"),
      })],
    })).coverage.slots.map((row) => [row.state, row.filledCount]),
  );
  assert.deepEqual(states[0], [["unavailable", 0]]);
  assert.deepEqual(states[0], states[1]);
});

test("a failed Unit or period read keeps the verified room and does not claim an empty plan", async () => {
  const { client: unitClient } = reviewClient({
    throwOn: ["unit"],
    rows: {
      department: [{ id: "d", name: "Dietary", key: "dietary" }],
      unitSpace: [{
        id: "2C",
        name: "2C",
        unitId: "north",
        unit: { id: "north", name: "North", unitType: "RESIDENT_AREA" },
        responsibilities: [{ departmentId: "d" }],
      }],
      operationalAssignmentTemplate: [publishedTemplate],
      operationalAssignmentPlan: [{ departmentId: "d", status: "CONFIRMED", serviceDate: new Date(`${DAY}T00:00:00.000Z`) }],
      operationalAssignment: [{
        id: "a",
        departmentId: "d",
        roleKey: "SERVER",
        status: "ACTIVE",
        unitId: "north",
        startsAt: new Date("2026-12-14T12:00:00.000Z"),
        endsAt: new Date("2026-12-14T20:00:00.000Z"),
        employeeId: "a-person",
        serviceDate: new Date(`${DAY}T00:00:00.000Z`),
        employee: { firstName: "Front", lastName: "Server" },
        locations: [{ unitSpaceId: "2C" }],
      }],
    },
  });
  const unitFailed = await loadOperationalReviewDayFacts({
    client: unitClient,
    facilityId: "f",
    serviceDate: DAY,
    departmentId: "d",
    now: new Date("2026-12-16T17:08:00.000Z"),
    recordsProvided: true,
  });
  assert.equal(unitFailed.unitHistoryUnavailable, true);
  const unitPresented = presentOperationalReviewDay(composeOperationalReviewDay(unitFailed), { todayKey: "2026-12-16" });
  assert.equal(unitPresented.coverage.slots[0]?.state, "covered");
  assert.equal(unitPresented.coverage.unitHistoryUnavailable, true);

  const { client: periodClient } = reviewClient({
    throwOn: ["departmentOperationalCycle"],
    rows: {
      department: [{ id: "d", name: "Dietary", key: "dietary" }],
      unitSpace: [{ id: "2C", name: "2C", unitId: "north", unit: { id: "north", name: "North", unitType: "RESIDENT_AREA" } }],
      operationalAssignmentTemplate: [template({ id: "t", departmentId: "d" })],
    },
  });
  const periodFailed = await loadOperationalReviewDayFacts({
    client: periodClient,
    facilityId: "f",
    serviceDate: DAY,
    departmentId: "d",
    now: new Date("2026-12-16T17:08:00.000Z"),
    recordsProvided: true,
  });
  assert.equal(periodFailed.periodTimingUnavailable, true);
  const periodPresented = presentOperationalReviewDay(composeOperationalReviewDay(periodFailed), { todayKey: "2026-12-16" });
  assert.equal(periodPresented.coverage.slots.some((row) => row.state === "uncovered"), false);
  assert.equal(periodPresented.coverage.periodTimingUnavailable, true);
  const markup = renderToStaticMarkup(
    createElement(CanonicalReview, { presentation: periodPresented, spaceId: null, todayKey: "2026-12-16" }),
  );
  assert.equal(markup.includes("No published coverage expectation"), false);
  assert.equal(markup.includes("Assigned 0"), false);
});

const PRIOR = "2026-12-13";

function restoredEpisode(id: string, spaceId: string, serviceDate = DAY): ReviewCoverageEpisodeFact {
  return {
    id,
    departmentId: "d",
    spaceId,
    responsibility: "SERVER",
    cycleStableKey: "lunch",
    serviceDateKey: serviceDate,
    closeReason: "RESTORED",
    openingState: "UNCOVERED",
  };
}

function rangeFrom(days: OperationalReviewDayFacts[]) {
  return presentOperationalReviewRange(composeOperationalReviewRange({
    days: days.map((day) => composeOperationalReviewDay(day)),
    startServiceDate: days[0]?.serviceDate ?? DAY,
    endServiceDate: days[days.length - 1]?.serviceDate ?? DAY,
    todayKey: "2026-12-16",
  }));
}

test("two restored episodes with the same note stay separate from a full count", () => {
  const filled = [assignment({ id: "a" })];
  const dayFacts = facts({
    assignments: filled,
    coverageEpisodes: [
      restoredEpisode("early", "2C"),
      restoredEpisode("late", "2C"),
      restoredEpisode("other", "2D"),
    ],
  });
  const direct = presentOperationalReviewDay(composeOperationalReviewDay(dayFacts), { spaceId: "2C", todayKey: "2026-12-16" });
  const ranged = rangeFrom([dayFacts]);
  const rangedDay = ranged.presentedDays[0]!;
  assert.deepEqual(direct.coverage.observedEpisodes.map((episode) => episode.id).sort(), ["early", "late"]);
  assert.equal(direct.coverage.observedEpisodes[0]?.note, direct.coverage.observedEpisodes[1]?.note);
  assert.equal(direct.coverage.slots[0]?.state, "covered");
  assert.equal(direct.coverage.slots[0]?.assignedCount, 1);
  assert.equal(direct.quiet, false);
  assert.equal(direct.summaryItems.find((item) => item.id === "coverage-observed")?.count, 2);
  assert.equal(direct.summaryItems.find((item) => item.id === "coverage-gaps"), undefined);
  assert.equal(rangedDay.quiet, false);
  assert.equal(ranged.summaryItems.find((item) => item.id === "coverage-observed")?.count, 3);
  assert.equal(ranged.summaryItems.find((item) => item.id === "coverage-gaps"), undefined);
  const markup = renderToStaticMarkup(
    createElement(CanonicalReview, { presentation: direct, spaceId: "2C", todayKey: "2026-12-16" }),
  );
  assert.equal(markup.includes("No operational exceptions"), false);
  assert.match(markup, /Observed coverage deficiencies/);

  const twoDates = rangeFrom([
    facts({ serviceDate: PRIOR, assignments: filled, coverageEpisodes: [restoredEpisode("prior", "2C", PRIOR)] }),
    facts({ assignments: filled, coverageEpisodes: [restoredEpisode("current", "2C")] }),
  ]);
  assert.equal(twoDates.summaryItems.find((item) => item.id === "coverage-observed")?.count, 2);
  assert.equal(twoDates.summaryItems.find((item) => item.id === "coverage-gaps"), undefined);
});

test("a Unit assignment stays out of a room another department serves", () => {
  const dayFacts = facts({
    departmentId: null,
    departmentIds: ["d", "evs"],
    spaces: [
      {
        spaceId: "2C",
        displayLabel: "2C Front Park",
        parentUnitId: "north",
        parentUnitLabel: "North",
        unitType: "RESIDENT_AREA",
        responsibleDepartmentIds: ["d"],
      },
      {
        spaceId: "2D",
        displayLabel: "2D Delaware Park",
        parentUnitId: "north",
        parentUnitLabel: "North",
        unitType: "RESIDENT_AREA",
        responsibleDepartmentIds: ["evs"],
      },
    ],
    assignments: [assignment({ id: "a", coveredSpaceIds: [], employeeDisplayName: "Morning Server" })],
    scheduledPresence: [{
      id: "shift",
      employeeId: "a-person",
      employeeDisplayName: "Morning Server",
      unitId: null,
      departmentId: "d",
      shift: "FULL_DAY",
      plannedStart: "07:00",
      plannedEnd: "15:00",
    }],
    presenceExceptions: [{
      id: "shift",
      employeeId: "a-person",
      employeeDisplayName: "Morning Server",
      departmentId: "d",
      reason: "Sick",
      oldUnitId: null,
      newUnitId: "",
      recordedCallOff: true,
      plannedStart: "07:00",
      plannedEnd: "15:00",
    }],
  });
  const model = composeOperationalReviewDay(dayFacts);
  const room = (spaceId: string) => presentOperationalReviewDay(model, { spaceId, todayKey: "2026-12-16" });
  const front = room("2C");
  const other = room("2D");
  const all = presentOperationalReviewDay(model, { todayKey: "2026-12-16" });
  assert.deepEqual(front.coverage.assignments.map((row) => row.id), ["a"]);
  assert.deepEqual(front.presence.scheduled.map((row) => row.scheduleEntryId), ["shift"]);
  assert.deepEqual(front.presence.exceptions.map((row) => row.overrideId), ["shift"]);
  assert.deepEqual(other.coverage.assignments, []);
  assert.deepEqual(other.presence.scheduled, []);
  assert.deepEqual(other.presence.exceptions, []);
  assert.deepEqual(all.coverage.assignments.map((row) => row.id), ["a"]);
  const ranged = presentOperationalReviewRange(composeOperationalReviewRange({
    days: [model],
    startServiceDate: DAY,
    endServiceDate: DAY,
    todayKey: "2026-12-16",
  }), { spaceId: "2D" });
  assert.equal(ranged.presence.scheduledCount, 0);
  assert.equal(ranged.presence.exceptionCount, 0);
  const markup = renderToStaticMarkup(
    createElement(CanonicalReview, { presentation: other, spaceId: "2D", todayKey: "2026-12-16" }),
  );
  assert.equal(markup.includes("Morning Server"), false);
});

test("empty staffing messages appear only for a verified empty result", () => {
  const failedRead = presentOperationalReviewDay(composeOperationalReviewDay(facts({
    assignmentReadUnavailable: true,
    assignments: [],
    coverageTemplates: [],
    scheduledPresence: [{
      id: "shift",
      employeeId: "a-person",
      employeeDisplayName: "Morning Server",
      unitId: null,
      departmentId: "d",
      shift: "FULL_DAY",
      plannedStart: "07:00",
      plannedEnd: "15:00",
    }],
    presenceExceptions: [{
      id: "shift",
      employeeId: "a-person",
      employeeDisplayName: "Morning Server",
      departmentId: "d",
      reason: "Sick",
      oldUnitId: null,
      newUnitId: "",
      recordedCallOff: true,
      plannedStart: "07:00",
      plannedEnd: "15:00",
    }],
  })), { spaceId: "2C", todayKey: "2026-12-16" });
  const failedMarkup = renderToStaticMarkup(
    createElement(CanonicalReview, { presentation: failedRead, spaceId: "2C", todayKey: "2026-12-16" }),
  );
  assert.equal(failedMarkup.includes("No schedule or call-off entries"), false);
  const unfiltered = presentOperationalReviewDay(composeOperationalReviewDay(facts({
    assignmentReadUnavailable: true,
    assignments: [],
    scheduledPresence: [{
      id: "shift",
      employeeId: "a-person",
      employeeDisplayName: "Morning Server",
      unitId: null,
      departmentId: "d",
      shift: "FULL_DAY",
      plannedStart: "07:00",
      plannedEnd: "15:00",
    }],
  })), { todayKey: "2026-12-16" });
  assert.deepEqual(unfiltered.presence.scheduled.map((row) => row.scheduleEntryId), ["shift"]);

  const ambiguous = presentOperationalReviewDay(composeOperationalReviewDay(facts({
    departmentId: null,
    departmentIds: ["d", "evs"],
    assignments: [],
    coverageTemplates: [
      template({ id: "t", departmentId: "d" }),
      template({ id: "t2", departmentId: "d", version: 2 }),
    ],
  })), { spaceId: "2C", todayKey: "2026-12-16" });
  const ambiguousMarkup = renderToStaticMarkup(
    createElement(CanonicalReview, { presentation: ambiguous, spaceId: "2C", todayKey: "2026-12-16" }),
  );
  assert.equal(ambiguous.unavailableDomains.some((item) => item.id === "coverage-interval"), true);
  assert.equal(ambiguousMarkup.includes("No published coverage expectation"), false);

  const empty = presentOperationalReviewDay(composeOperationalReviewDay(facts({
    assignments: [],
    coverageTemplates: [],
    cycles: [],
    scheduledPresence: [],
    presenceExceptions: [],
  })), { spaceId: "2C", todayKey: "2026-12-16" });
  const emptyMarkup = renderToStaticMarkup(
    createElement(CanonicalReview, { presentation: empty, spaceId: "2C", todayKey: "2026-12-16" }),
  );
  assert.equal(emptyMarkup.includes("No published coverage expectation"), true);
  assert.equal(emptyMarkup.includes("No schedule or call-off entries"), true);
});

test("a period conflict follows the rooms each version can reach", () => {
  const old = {
    ...cycle({ stableKey: "lunch", label: "Lunch", locationMode: "EXPLICIT_UNITS", spaceIds: ["2C"] }),
    id: "old",
    version: 1,
    status: "RETIRED" as const,
    departmentId: "d",
    effectiveFrom: new Date(`${PRIOR}T00:00:00.000Z`),
    effectiveTo: new Date(`${DAY}T00:00:00.000Z`),
  };
  const live = { ...old, id: "live", version: 2, status: "PUBLISHED" as const, effectiveFrom: new Date(`${DAY}T00:00:00.000Z`), effectiveTo: null };
  const unitNeed = facts({
    coverageTemplates: [template({
      id: "t",
      departmentId: "d",
      items: [{
        id: "unit",
        roleKey: "SERVER",
        roleLabel: "Server",
        requiredCount: 1,
        unitId: "north",
        spaceId: null,
        applicableOperationalCycleStableKeys: ["lunch"],
      }],
    })],
    assignments: [assignment({ id: "a" })],
  });
  const excluded = composeOperationalReviewDay(facts({
    ...unitNeed,
    cycles: [old, { ...live, label: "Updated Lunch" }],
  })).coverage.slots.map((row) => [row.spaceId, row.state]);
  assert.deepEqual(excluded, [["2C", "unavailable"]]);

  const incompatible = presentOperationalReviewDay(composeOperationalReviewDay(facts({
    ...unitNeed,
    cycles: [old, { ...live, spaceIds: ["2D"] }],
  })), { todayKey: "2026-12-16" });
  assert.equal(incompatible.coverage.slots.every((row) => row.state === "unavailable"), true);
  assert.equal(incompatible.coverage.slots.some((row) => row.state === "uncovered"), false);
  assert.equal(incompatible.summaryItems.find((item) => item.id === "coverage-gaps"), undefined);

  const agreed = composeOperationalReviewDay(facts({ ...unitNeed, cycles: [old, live] })).coverage.slots;
  assert.deepEqual(agreed.map((row) => [row.spaceId, row.state, row.filledCount]), [["2C", "covered", 1]]);
});

function lunchCycleRow() {
  return {
    id: "lunch",
    stableKey: "lunch",
    version: 1,
    label: "Lunch",
    description: null,
    cycleType: "SERVICE",
    nodeKind: "PERIOD",
    displaySequence: 1,
    startLocal: "12:00",
    endLocal: "13:00",
    overnight: false,
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    effectiveFrom: new Date("2026-12-01T00:00:00.000Z"),
    effectiveTo: null,
    mealType: "LUNCH",
    locationMode: "ALL_DEPARTMENT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: "PUBLISHED",
    parentStableKey: null,
    locations: [],
    milestoneTimes: [],
    keyTimeGroups: [],
  };
}

function selectiveCycleClient(fail: (departmentId: string, serviceDate: string, reviewRead: boolean) => boolean) {
  const client = new Proxy({}, {
    get(_target, model: string) {
      return new Proxy({}, {
        get(_inner, method: string) {
          return async (args: {
            where?: { id?: string; departmentId?: string; effectiveFrom?: { lte?: Date } };
            include?: { keyTimeGroups?: unknown };
          }) => {
            if (method === "findUnique" || method === "findFirst") {
              if (model === "facility") return { id: "f", displayName: "Front Park", timezone: ZONE, organizationId: "org" };
              return null;
            }
            if (method !== "findMany") return null;
            if (model === "department") {
              const departments = [
                { id: "d", name: "Dietary", key: "DIETARY" },
                { id: "evs", name: "Environmental Services", key: "ENVIRONMENTAL_SERVICES" },
              ];
              return args.where?.id ? departments.filter((row) => row.id === args.where?.id) : departments;
            }
            if (model === "unitSpace") {
              return [{
                id: "2C",
                name: "2C",
                unitId: "north",
                unit: { id: "north", name: "North", unitType: "RESIDENT_AREA" },
                responsibilities: [{ departmentId: "d" }, { departmentId: "evs" }],
              }];
            }
            if (model === "operationalAssignmentTemplate") {
              return [template({ id: "t", departmentId: "d" })];
            }
            if (model === "operationalAssignmentPlan") {
              return [{ departmentId: "d", status: "CONFIRMED", serviceDate: new Date(`${DAY}T00:00:00.000Z`) }];
            }
            if (model !== "departmentOperationalCycle") return [];
            const serviceDate = args.where?.effectiveFrom?.lte?.toISOString().slice(0, 10) ?? "";
            const departmentId = args.where?.departmentId ?? "";
            const reviewRead = Boolean(args.include?.keyTimeGroups);
            if (fail(departmentId, serviceDate, reviewRead)) throw new Error("synthetic period source");
            return [lunchCycleRow()];
          };
        },
      });
    },
  });
  return client as never;
}

test("a December 13 period outage keeps December 14 uncovered", async () => {
  const loaded = await loadOperationalReviewRangeFacts({
    client: selectiveCycleClient((departmentId, serviceDate, reviewRead) =>
      reviewRead && departmentId === "d" && serviceDate === PRIOR,
    ),
    facilityId: "f",
    startServiceDate: PRIOR,
    endServiceDate: DAY,
    keys: [PRIOR, DAY],
    departmentId: "d",
    now: new Date("2026-12-16T17:08:00.000Z"),
    recordsProvided: true,
  });
  const presented = rangeFrom([...loaded.factsByDate.values()].sort((a, b) => a.serviceDate.localeCompare(b.serviceDate)));
  const earlier = presented.presentedDays.find((day) => day.serviceDate === PRIOR)!;
  const later = presented.presentedDays.find((day) => day.serviceDate === DAY)!;
  assert.equal(earlier.coverage.periodTimingUnavailable, true);
  assert.equal(later.coverage.periodTimingUnavailable, false);
  assert.deepEqual(later.coverage.slots.map((row) => [row.spaceId, row.state]), [["2C", "uncovered"]]);
  assert.equal(presented.summaryItems.find((item) => item.id === "coverage-gaps")?.count, 1);
  assert.equal(presented.unavailableItems.find((item) => item.id === "coverage-timing")?.count, 1);
  assert.equal(presented.unavailableItems.find((item) => item.id === "service-unavailable-days")?.count, 1);
  assert.equal(later.service.availability.status, "evaluated");
});

test("another department's failed period leaves Dietary staffing and service usable", async () => {
  const loaded = await loadOperationalReviewDayFacts({
    client: selectiveCycleClient((departmentId, _serviceDate, reviewRead) => reviewRead && departmentId === "evs"),
    facilityId: "f",
    serviceDate: DAY,
    now: new Date("2026-12-16T17:08:00.000Z"),
    recordsProvided: true,
  });
  const presented = presentOperationalReviewDay(composeOperationalReviewDay(loaded), { todayKey: "2026-12-16" });
  assert.equal(loaded.periodTimingUnavailable, true);
  assert.deepEqual(presented.coverage.slots.map((row) => [row.departmentId, row.spaceId, row.state]), [["d", "2C", "uncovered"]]);
  assert.equal(presented.summaryItems.find((item) => item.id === "coverage-gaps")?.count, 1);
  assert.equal(presented.service.availability.status, "evaluated");
});

function failedLogScheduleFacts() {
  const occurredAt = new Date("2026-12-14T16:57:00.000Z");
  const recordedAt = new Date("2026-12-14T17:04:00.000Z");
  const requirementKey = "cooler-2C|cooler_temperature|OPERATIONAL_CYCLE|lunch|-|-|-|2C|-|2026-12-14|dept:d|kind:SPACE";
  return facts({
    logCycleFailures: ["d"],
    periodTimingUnavailable: false,
    assignments: [],
    attachmentSegments: [{
      id: "att-2C",
      stableKey: "cooler-2C",
      facilityId: "f",
      departmentId: "d",
      catalogStableKey: "cooler_temperature",
      catalogVersion: 1,
      status: "ACTIVE",
      effectiveFrom: new Date("2026-12-01T00:00:00.000Z"),
      effectiveTo: null,
      timingMode: "OPERATIONAL_CYCLE",
      allowAdHoc: false,
      calendarCadence: null,
      calendarDaysOfWeek: [],
      calendarDayOfMonth: null,
      calendarDueTimeLocal: null,
      localDisplayLabel: null,
      localInstructions: null,
      targetKind: "SPACE",
      assetId: null,
      spaceId: "2C",
      unitId: null,
      targetDepartmentId: null,
      dailyWindows: [],
      cycleSelections: [{ cycleStableKey: "lunch", displaySequence: 10 }],
      catalogDefinition: {
        id: "cat",
        name: "Cooler Temperature",
        purposeType: "LOG",
        instructions: null,
        status: "PUBLISHED",
        fields: [],
      },
      createdAt: new Date("2026-12-01T14:00:00.000Z"),
      updatedAt: new Date("2026-12-01T14:00:00.000Z"),
    }],
    evidenceRecords: [{
      id: "rec-2C",
      requirementKey,
      logRequirementKey: requirementKey,
      status: "COMPLETED",
      followsRecordId: null,
      operationalDateKey: DAY,
      departmentId: "d",
      logAttachmentId: "att-2C",
      attachmentStableKey: "cooler-2C",
      catalogStableKey: "cooler_temperature",
      spaceId: "2C",
      unitId: null,
      occurredAt,
      recordedAt,
    }],
  });
}

test("a failed log schedule keeps the saved record, its key, and both clocks", () => {
  const day = failedLogScheduleFacts();
  const requirementKey = day.evidenceRecords[0]!.requirementKey;
  const presented = presentOperationalReviewDay(composeOperationalReviewDay(day), { spaceId: "2C", todayKey: "2026-12-16" });
  assert.deepEqual(presented.coverage.slots.map((row) => [row.spaceId, row.state]), [["2C", "uncovered"]]);
  assert.equal(presented.coverage.periodTimingUnavailable, false);
  assert.deepEqual(
    presented.evidence.attention.map((row) => [row.recordId, row.state, row.requirementKey, row.occurredAtLabel, row.recordedAtLabel]),
    [["rec-2C", "unavailable", requirementKey, "11:57 AM", "12:04 PM"]],
  );
});

function renderCoverageRange(day: OperationalReviewDayFacts, spaceId: string | null = null) {
  const presentation = presentOperationalReviewRange(composeOperationalReviewRange({
    days: [composeOperationalReviewDay(day)],
    startServiceDate: DAY,
    endServiceDate: DAY,
    todayKey: day.todayKey,
  }), { spaceId });
  return renderToStaticMarkup(createElement(CanonicalRangeReview, {
    presentation, spaceId, start: DAY, end: DAY, todayKey: day.todayKey,
  }));
}

test("a partial department read cannot establish an empty service day", () => {
  const fixture = facts({
    departmentId: null,
    departmentIds: ["d", "evs"],
    cycles: [],
    periodTimingUnavailable: true,
    keyPointHistory: "reconstructed",
  });
  const dayMarkup = (day: OperationalReviewDayFacts) => renderToStaticMarkup(createElement(CanonicalReview, {
    presentation: presentOperationalReviewDay(composeOperationalReviewDay(day), { todayKey: day.todayKey }),
    spaceId: null,
    todayKey: day.todayKey,
  }));
  const missing = dayMarkup(fixture);
  assert.doesNotMatch(missing, /No service cycles were effective|No milestones configured/);
  assert.match(missing, /Service timing incomplete/i);
  const range = renderCoverageRange(fixture);
  assert.doesNotMatch(range, /Open a service day when this range has no/);
  assert.match(range, /Service timing incomplete/i);
  assert.match(dayMarkup({ ...fixture, periodTimingUnavailable: false }), /No service cycles were effective/);
});

test("a failed assignment link hides room presence only, a failed schedule hides all totals", () => {
  const failed = facts({
    coverageSourcesUnavailable: true,
    assignmentReadUnavailable: true,
    assignments: [],
    scheduledPresence: [{
      id: "shift", employeeId: "a-person", employeeDisplayName: "Morning Server", unitId: null,
      departmentId: "d", shift: "FULL_DAY", plannedStart: "07:00", plannedEnd: "15:00",
    }],
    presenceExceptions: [{
      id: "shift", employeeId: "a-person", employeeDisplayName: "Morning Server", departmentId: "d",
      reason: "Sick", oldUnitId: null, newUnitId: "", recordedCallOff: true,
      plannedStart: "07:00", plannedEnd: "15:00",
    }],
  });
  const all = renderCoverageRange(failed).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(all, /Scheduled presence entries 1/);
  assert.match(all, /Call-off and override events 1/);
  const totals = /Scheduled presence entries|Call-off and override events/;
  assert.doesNotMatch(renderCoverageRange(failed, "2C"), totals);
  assert.doesNotMatch(renderCoverageRange({ ...failed, scheduleReadUnavailable: true }), totals);
});

test("a failed log period does not make rechecks or ad hoc readings scheduled requirements", () => {
  const day = failedLogScheduleFacts();
  const saved = day.evidenceRecords[0]!;
  const recheck = {
    ...saved, id: "recheck", followsRecordId: saved.id, logRequirementKey: null,
    requirementKey: "followup|rec-2C|01234567",
  };
  const extra = {
    ...saved, id: "extra", logRequirementKey: null, requirementKey: "adhoc|cooler-2C|2026-12-14|87654321",
  };
  for (const parent of [{ ...saved, requirementKey: "alternate" }, { ...saved, logRequirementKey: null }]) {
    const input = { ...day, evidenceRecords: [extra, recheck, parent] };
    const direct = presentOperationalReviewDay(composeOperationalReviewDay(input));
    const ranged = rangeFrom([input]).presentedDays[0]!;
    for (const shown of [direct, ranged]) {
      assert.equal(shown.summaryItems.find((item) => item.id === "evidence-unavailable")?.count, 1);
      assert.deepEqual(shown.evidence.attention.map((row) => [row.recordId, row.requirementKey]),
        [[saved.id, saved.requirementKey]]);
    }
  }
  const onlyExtras = composeOperationalReviewDay({ ...day, evidenceRecords: [extra, recheck] });
  assert.deepEqual(onlyExtras.evidence.occurrences.map((row) => [row.state, row.recordId]), [["unavailable", null]]);
});
