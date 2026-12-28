/**
 * Brief 3B — room-scoped Employee Job Flow presentation.
 * Permanent coverage for the five #91 failures.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { jobFlowItemFromHarborEvidence } from "./job-flow-item";
import { projectEmployeeJobFlowClock, timingsFromAssignedStates } from "./job-flow-clock";
import { watchJobFlowRefresh } from "./job-flow-refresh";
import { composeEmployeeRuntimeFlow } from "./compose";
import { presentEmployeeRuntimeExperience } from "./present";
import { spaceRefsFromAssignmentLocations } from "./assigned-spaces";
import type { JobFlowAssignmentSnapshot } from "@/lib/dietary-job-flow/types";
import { emptyLocationProgram } from "@/lib/department-administration/location-program";
import {
  DEFERRED_READINESS,
  withRuntimeLocationAnswers,
  type RuntimeLocationState,
} from "@/lib/runtime-location-state";

const NOW = new Date("2026-12-14T17:08:00.000Z");
const DAY = "2026-12-14";

function assignment(): JobFlowAssignmentSnapshot {
  return {
    id: "shift",
    roleKey: "SERVER",
    roleLabel: "Server",
    unitId: "front-park",
    unitName: "2C Front Park",
    startsAt: new Date("2026-12-14T12:00:00.000Z"),
    endsAt: new Date("2026-12-15T00:30:00.000Z"),
    status: "ACTIVE",
    scopeKind: "SPACES",
    locationLabels: ["2C Front Park", "2C Pantry"],
  };
}

function state(input: {
  spaceId: string;
  name: string;
  operation: string;
  nextLabel: string | null;
  nextAt: Date | null;
  overdueStart?: boolean;
}): RuntimeLocationState {
  return withRuntimeLocationAnswers({
    identity: {
      location: {
        kind: "SPACE",
        spaceId: input.spaceId,
        unitId: "front-park",
        departmentId: "dietary",
        facilityId: "demo",
      },
      displayName: input.name,
      hierarchy: {
        facilityName: "Sample",
        departmentName: "Food",
        floorName: "2",
        neighborhoodName: "2C",
        unitName: "2C Front Park",
        spaceName: input.name,
      },
      physical: { roomTypeKey: "SERVERY", roomTypeLabel: "Servery" },
    },
    asOf: { now: NOW, operationalDateKey: DAY, timezone: "America/New_York" },
    program: {
      locationProgram: emptyLocationProgram({
        departmentId: "dietary",
        departmentName: "Food",
        spaceId: input.spaceId,
        name: input.name,
      }),
      cycleSetRef: null,
      coverageExpectationRefs: [],
      logAttachmentRefs: [],
    },
    operation: {
      state: "ACTIVE",
      current: {
        cycleStableKey: input.operation.toLowerCase(),
        cycleVersion: 1,
        label: input.operation,
        hierarchyLabel: input.operation,
        cycleLabel: input.operation,
        phaseLabel: "Service",
        window: { start: "10:00", end: "15:00" },
        timing: { configured: "10:00", adjusted: null, expectedToday: "10:00", actual: null, recordedAt: null },
      },
      upcoming: null,
      provenance: "NEW_PERIOD_KEY_TIME",
    },
    coverage: { availability: "evaluated", planLifecycle: "RUNTIME_VISIBLE", slots: [] },
    milestones: {
      items: input.overdueStart
        ? [
            {
              kind: "KEY_TIME",
              label: "Service started",
              cycleStableKey: "start",
              statusKey: "overdue",
              canonical: true,
              acceptsCompletion: true,
              timing: {
                configured: "12:00",
                adjusted: null,
                expectedToday: "12:00",
                actual: null,
                recordedAt: null,
              },
              occurrence: {
                expectationId: `${input.spaceId}-start`,
                serviceDate: DAY,
                cycleId: "start",
                cycleVersion: 1,
                keyTimeGroupId: "start-group",
                definitionMatchedAtMs: NOW.getTime(),
                departmentId: "dietary",
                occurrenceKey: `key-point:${DAY}:${input.spaceId}-start`,
              },
            },
          ]
        : [],
    },
    evidence: {
      requiredToday: 0,
      dueNow: [],
      upcoming: [],
      completed: [],
      overdue: [],
      needsReview: [],
      correctiveOpen: [],
      items: [],
    },
    assets: { assets: [], issuesAffectingOperation: [], openIssues: [] },
    readiness: DEFERRED_READINESS,
    changes: [],
    exceptions: [],
    next:
      input.nextLabel && input.nextAt
        ? { kind: "key_time", at: input.nextAt, label: input.nextLabel, sourceId: `${input.spaceId}-next` }
        : null,
  });
}

function flow(states: RuntimeLocationState[]) {
  const locations = states.map((row, sortOrder) => ({
    unitSpaceId: row.identity.location.spaceId,
    unitId: "front-park",
    label: row.identity.displayName,
    sortOrder,
    roomNumber: null,
    spaceName: row.identity.displayName,
    unitName: "2C Front Park",
  }));
  return composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    currentAssignment: assignment(),
    upcomingAssignment: null,
    assignmentLocations: locations,
    spaceRefs: spaceRefsFromAssignmentLocations(locations, "dietary"),
    states,
    templateEvidence: [],
    evaluatedAt: NOW,
    timeZone: "America/New_York",
  });
}

test("a room keeps Lunch when another assigned room has a different operation", () => {
  const composed = flow([
    state({
      spaceId: "s07",
      name: "2C Front Park",
      operation: "Lunch",
      nextLabel: "Second side",
      nextAt: new Date("2026-12-14T17:30:00.000Z"),
    }),
    state({
      spaceId: "annex",
      name: "2C Pantry",
      operation: "Pantry",
      nextLabel: "Pantry only",
      nextAt: new Date("2026-12-14T17:14:00.000Z"),
    }),
  ]);
  const neighborhood = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "neighborhood",
    landingUnitId: "front-park",
    timezone: "America/New_York",
  });
  const room = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
  });
  assert.equal(neighborhood.operationLabel, "2 active operations");
  assert.equal(room.operationLabel, "Lunch");
  assert.equal(room.locationNext?.label, "Second side");
  assert.equal(room.locationNext?.timeLabel, "12:30 PM");
});

test("a quiet room does not inherit another room's event", () => {
  const composed = flow([
    state({
      spaceId: "s07",
      name: "2C Front Park",
      operation: "Lunch",
      nextLabel: null,
      nextAt: null,
    }),
    state({
      spaceId: "annex",
      name: "2C Pantry",
      operation: "Pantry",
      nextLabel: "Pantry only",
      nextAt: new Date("2026-12-14T17:14:00.000Z"),
    }),
  ]);
  const room = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
  });
  assert.equal(room.locationNext, null);
});

test("an overdue required Key Point is named on the assigned room row", () => {
  const composed = flow([
    state({
      spaceId: "s07",
      name: "2C Front Park",
      operation: "Lunch",
      nextLabel: "Second side",
      nextAt: new Date("2026-12-14T17:30:00.000Z"),
      overdueStart: true,
    }),
  ]);
  const view = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "neighborhood",
    landingUnitId: "front-park",
    timezone: "America/New_York",
  });
  assert.match(view.assignedSpaces[0]?.attentionLabel ?? "", /Service started/);
  assert.doesNotMatch(view.assignedSpaces[0]?.attentionLabel ?? "", /no work currently due/i);
});

test("an equal opaque id from another domain does not steal the Food Temperature destination", () => {
  const composed = flow([
    state({
      spaceId: "s07",
      name: "2C Front Park",
      operation: "Lunch",
      nextLabel: null,
      nextAt: null,
    }),
  ]);
  const food = {
    ownerKind: "RECORD_REQUIREMENT" as const,
    ownerId: "shared-id",
    place: { unitId: "front-park", spaceId: "s07", assetId: null },
    time: {
      windowStartsAt: NOW,
      windowEndsAt: NOW,
      dueAt: NOW,
      windowStartLocal: "12:00",
      windowEndLocal: "12:15",
    },
    ownerState: "DUE",
    attention: "due_now" as const,
    label: "Food Temperature",
    href: "/staffing/logs/open?attachmentId=attachment-s07&requirementKey=shared-id&spaceId=s07",
    acceptsCompletion: true,
  };
  const repair = {
    ...food,
    ownerKind: "WORK_ORDER" as const,
    ownerState: "COMPLETED",
    attention: "completed" as const,
    label: "Closed repair",
    href: "/repairs/closed-repair",
    acceptsCompletion: false,
  };
  for (const items of [
    [repair, food],
    [food, repair],
  ]) {
    const view = presentEmployeeRuntimeExperience({
      flow: { ...composed, items, next: { kind: "due_evidence", label: "Food Temperature", spaceId: "s07", sourceId: "shared-id" } },
      grain: "space",
      landingUnitId: "front-park",
      spaceId: "s07",
      timezone: "America/New_York",
    });
    assert.equal(view.next?.label, "Food Temperature");
    assert.equal(view.next?.href, food.href);
  }
});

function selectedFlow() {
  return flow([state({
    spaceId: "s07", name: "2C Front Park", operation: "Lunch",
    nextLabel: null, nextAt: null, overdueStart: true,
  })]);
}

function roomNext(value: ReturnType<typeof flow>, grain: "space" | "neighborhood" = "space") {
  return presentEmployeeRuntimeExperience({
    flow: value, grain, spaceId: grain === "space" ? "s07" : null,
    landingUnitId: "front-park", timezone: "America/New_York",
  }).next;
}

test("the assigned room explains the chosen Key Point using the same dated snapshot", () => {
  const value = selectedFlow();
  const next = roomNext(value);
  assert.equal(next?.expectationId, "s07-start");
  assert.equal(next?.explanation?.observedMs, NOW.getTime());
  assert.match(next?.explanation?.reason ?? "", /Key Point is overdue/);
  assert.equal(roomNext(value, "neighborhood")?.explanation, undefined);
  for (const changed of [
    { ...value, currentAssignment: null },
    { ...value, currentAssignment: { ...assignment(), endsAt: NOW } },
    { ...value, currentAssignment: { ...assignment(), startsAt: new Date(NOW.getTime() + 1) } },
    { ...value, evaluatedAt: undefined },
    { ...value, device: { ...value.device, mismatch: true } },
    { ...value, offline: { ...value.offline, stale: true } },
    { ...value, responsibility: { ...value.responsibility, assignedSpaceIds: [] } },
    { ...value, items: [...value.items, ...value.items] },
    ...[{ actualLocal: "12:03" }, { spaceId: "other" }, { expectationId: "wrong" },
      { serviceDate: "2026-12-13" }, { acceptsCompletion: false }, { effectiveAt: null },
      { statusKey: "recorded" }].map(patch => ({
        ...value, milestones: value.milestones.map(row => ({ ...row, ...patch })),
      })),
  ]) assert.equal(roomNext(changed)?.explanation, undefined);
});

test("only the exact open Record can explain its place in the room queue", () => {
  const value = selectedFlow();
  const row: typeof value.evidence[number] = {
    attachmentId: "a", requirementKey: "r", displayName: "Food temperature", spaceId: "s07",
    productState: "DUE", category: "due_now", serviceDate: DAY, timelineMode: "operational",
    recordId: null, href: null, catalogStableKey: null, acceptsCompletion: true,
    window: { start: "12:00", end: "12:30", endsAt: new Date("2026-12-14T17:30:00Z") },
  };
  const item = jobFlowItemFromHarborEvidence(row);
  const both = { ...value, evidence: [row], items: [item, ...value.items] };
  assert.match(roomNext(both)?.explanation?.reason ?? "", /Key Point/);
  const only = { ...both, items: [item] };
  assert.match(roomNext(only)?.explanation?.reason ?? "", /Record check is due/);
  assert.equal(roomNext({ ...only, evidence: [row, row] })?.explanation, undefined);
  assert.equal(roomNext({ ...only, items: [{ ...item, href: "/staffing/logs/open?attachmentId=other" }] })?.explanation, undefined);
  for (const change of [
    { recordId: "saved" }, { reviewRequired: true }, { acceptsCompletion: false },
    { serviceDate: "2026-12-13" }, { timelineMode: "forecast" as const },
    { spaceId: "other" }, { requirementKey: "different" },
  ]) {
    const changed = { ...only, evidence: [{ ...row, ...change }] };
    assert.equal(roomNext(changed)?.explanation, undefined);
  }
});

function roomView(value: ReturnType<typeof flow>, spaceId = "s07") {
  return presentEmployeeRuntimeExperience({
    flow: value, grain: "space", spaceId, landingUnitId: "front-park", timezone: "America/New_York",
  });
}

function recordRoom() {
  const room = state({ spaceId: "s07", name: "2C", operation: "Lunch", nextLabel: null, nextAt: null });
  room.operation = { state: "NONE", current: null, upcoming: null, provenance: "NEW_PERIOD_KEY_TIME" };
  room.evidence.items = [{
    attachmentId: "a", requirementKey: "r", displayName: "Food temperature", productState: "DUE",
    cycleStableKey: null, catalogStableKey: "temperature", recordId: null, href: null, needsSupervisorReview: false,
    window: { start: "12:00", end: "12:30", endsAt: new Date("2026-12-14T17:30:00Z") },
  }];
  return room;
}

test("a disputed Record never wins by row order, identical copies agree and another room stays independent", () => {
  const room = recordRoom();
  const other = state({ spaceId: "s08", name: "Pantry", operation: "Lunch", nextLabel: null, nextAt: null, overdueStart: true });
  const due = room.evidence.items[0]!;
  room.evidence.items = [due, structuredClone(due)];
  const agreed = flow([room]);
  assert.equal(agreed.evidence.length, 1);
  assert.match(roomView(agreed).next?.explanation?.reason ?? "", /Record check is due/);
  room.next = { kind: "evidence_window", at: NOW, label: "Food temperature", sourceId: "r" };
  for (const conflict of [
    { ...due, productState: "COMPLETED" as const, recordId: "saved" },
    { ...due, productState: "NEEDS_SETUP" as const },
    { ...due, attachmentId: "other" },
    { ...due, window: { ...due.window, endsAt: NOW } },
  ]) {
    for (const items of [[due, conflict, due], [conflict, due]]) {
      room.evidence.items = items;
      const value = flow([room, other]);
      const view = roomView(value);
      assert.equal(view.hasConflictingItems, true);
      assert.equal(view.next, null);
      assert.equal(view.locationNext, null);
      assert.equal(value.evidence.length, 0);
      assert.equal(view.assignedSpaces[0]?.attentionLabel, "Some work could not be verified");
      assert.match(roomView(value, "s08").next?.explanation?.reason ?? "", /Key Point is overdue/);
    }
  }
});

test("a disputed dated Key Point gives neither a Start nor a clock result in either order", () => {
  const room = state({ spaceId: "s07", name: "2C", operation: "Lunch", nextLabel: null, nextAt: null, overdueStart: true });
  const point = room.milestones.items[0]!;
  const completed = {
    ...point, statusKey: "completed_late" as const, acceptsCompletion: false,
    timing: { ...point.timing, actual: "12:03", recordedAt: NOW },
  };
  const clockRows = () => timingsFromAssignedStates([room], new Set(["s07"]), [], { operationalDateKey: DAY, departmentId: "dietary" });
  room.milestones.items = [point, structuredClone(point)];
  assert.equal(clockRows().length, 1);
  assert.match(roomView(flow([room])).next?.explanation?.reason ?? "", /Key Point is overdue/);
  for (const conflict of [
    completed,
    { ...point, occurrence: { ...point.occurrence!, cycleVersion: 2 } },
    { ...point, occurrence: { ...point.occurrence!, occurrenceKey: "wrong" } },
  ]) {
    for (const items of [[point, conflict], [conflict, point]]) {
      room.milestones.items = items;
      const view = roomView(flow([room]));
      assert.equal(view.hasConflictingItems, true);
      assert.equal(view.next, null);
      assert.equal(clockRows().length, 0);
    }
  }
  room.evidence = recordRoom().evidence;
  const partial = roomView(flow([room]));
  assert.equal(partial.next?.actionLabel, "Start");
  assert.equal(partial.next?.ownerKind, "RECORD_REQUIREMENT");
  assert.equal(partial.next?.explanation, undefined);
});

function foreground(observedMs: number, online = true) {
  const timers = new Map<number, () => void>();
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  let now = observedMs;
  const browser = Object.assign(new EventTarget(), {
    document: page, Date: { now: () => now }, navigator: { onLine: online },
    clearTimeout: (id: number) => timers.delete(id),
    setTimeout: (fn: () => void, delay: number) => {
      timers.set(now + delay, fn);
      return now + delay;
    },
  }) as unknown as Window & typeof globalThis;
  return {
    browser, timers,
    tick(at: number) {
      assert.deepEqual([...timers.keys()], [at]);
      now = at;
      timers.get(at)!();
    },
  };
}

test("foreground without a clock expires at shift end and facility midnight until a new server evaluation", () => {
  const original = flow([recordRoom()]);
  for (const [start, end, shiftEnd] of [
    ["2026-12-14T17:08:00Z", "2026-12-14T17:08:23Z", "2026-12-14T17:08:23Z"],
    ["2026-12-15T04:59:50Z", "2026-12-15T05:00:00Z", "2026-12-15T07:00:00Z"],
  ]) {
    const value = { ...original, currentAssignment: { ...assignment(), endsAt: new Date(shiftEnd) }, evaluatedAt: new Date(start) };
    const view = roomView(value);
    assert.equal(projectEmployeeJobFlowClock({
      cycles: [], states: [recordRoom()], assignedSpaceIds: ["s07"], now: value.evaluatedAt,
      facilityTimezone: "America/New_York", operationalDateKey: DAY, departmentId: "dietary",
    }), null);
    assert.ok(view.next?.explanation);
    assert.ok(view.snapshot);
    const { observedMs, expiresMs } = view.snapshot;
    assert.equal(expiresMs, Date.parse(end));
    const tab = foreground(observedMs + 500);
    const calls: string[] = [];
    const stop = watchJobFlowRefresh({ observedMs, expiresMs }, () => calls.push("expired"), () => {
      calls.push("attempt");
      return calls.length > 2;
    }, tab.browser);
    assert.deepEqual(calls, []);
    tab.tick(expiresMs);
    assert.deepEqual(calls, ["expired", "attempt"]);
    // A blocked edit retries soon. A sent request with no response cannot restore the answer.
    tab.tick(expiresMs + 5_000);
    tab.tick(expiresMs + 65_000);
    assert.deepEqual(calls, ["expired", "attempt", "expired", "attempt", "expired", "attempt"]);
    assert.equal(roomView({ ...value, evaluatedAt: new Date(end) }).next?.explanation, undefined);
    stop();
    tab.browser.dispatchEvent(new Event("online"));
    assert.equal(tab.timers.size, 0);
    assert.equal(calls.length, 6);
  }
});

test("offline invalidates the snapshot and returning to a visible room requests a fresh one", () => {
  const at = NOW.getTime();
  const tab = foreground(at);
  let expired = 0;
  let requested = 0;
  const stop = watchJobFlowRefresh({ observedMs: at, expiresMs: at + 60_000 }, () => { expired++; }, () => { requested++; return true; }, tab.browser);
  tab.browser.dispatchEvent(new Event("offline"));
  assert.equal(expired, 1);
  assert.equal(requested, 0);
  tab.browser.dispatchEvent(new Event("online"));
  assert.equal(expired, 2);
  assert.equal(requested, 1);
  stop();
});

test("slow device time cannot extend a snapshot and late or offline mounts immediately withhold it", () => {
  const observedMs = NOW.getTime();
  const snapshot = { observedMs, expiresMs: observedMs + 7_000 };
  for (const [deviceTime, online, initiallyExpired, delay] of [
    [observedMs - 3_600_000, true, 0, 7_000],
    [observedMs + 9_000, true, 1, 5_000],
    [observedMs, false, 1, 7_000],
  ] as const) {
    const tab = foreground(deviceTime, online);
    let expired = 0;
    const stop = watchJobFlowRefresh(snapshot, () => { expired++; }, () => online, tab.browser);
    assert.equal(expired, initiallyExpired);
    tab.tick(deviceTime + delay);
    assert.equal(expired, initiallyExpired + 1);
    stop();
    assert.equal(tab.timers.size, 0);
  }
});

test("a room clock checks disputed IDs across assigned rooms before narrowing the result", () => {
  const room = state({ spaceId: "s07", name: "2C", operation: "Lunch", nextLabel: null, nextAt: null, overdueStart: true });
  const other = state({ spaceId: "s08", name: "Pantry", operation: "Lunch", nextLabel: null, nextAt: null, overdueStart: true });
  const scope = { operationalDateKey: DAY, departmentId: "dietary", selectedSpaceId: "s07" };
  const both = new Set(["s07", "s08"]);
  const rows = (states: RuntimeLocationState[], assigned = both) => timingsFromAssignedStates(states, assigned, [], scope);
  assert.deepEqual(rows([room, other]).map(row => row.spaceId), ["s07"]);
  assert.deepEqual(rows([room, other], new Set(["s08"])), []);
  other.milestones.items[0]!.occurrence = structuredClone(room.milestones.items[0]!.occurrence);
  for (const states of [[room, other], [other, room]]) {
    assert.equal(roomView(flow(states)).next, null);
    assert.deepEqual(rows(states), []);
    assert.equal(rows(states, new Set(["s07"])).length, 1);
  }
});

test("a failed clock read withholds only the explanation for the same due Record", () => {
  const value = flow([recordRoom()]);
  const selected = roomView(value).next;
  assert.ok(selected);
  const { explanation, ...action } = selected;
  assert.match(explanation?.reason ?? "", /Record check is due/);
  const failed = presentEmployeeRuntimeExperience({
    flow: value, grain: "space", spaceId: "s07", landingUnitId: "front-park",
    timezone: "America/New_York", clockUnavailable: true,
  });
  assert.deepEqual(failed.next, action);
});

test("missing or stale Key Point proof in either copy withholds only the reason", () => {
  const room = state({ spaceId: "s07", name: "2C", operation: "Lunch", nextLabel: null, nextAt: null, overdueStart: true });
  const point = room.milestones.items[0]!;
  const value = flow([room]);
  const selected = roomNext(value);
  assert.ok(selected);
  const { explanation, ...action } = selected;
  assert.ok(explanation);
  for (const definitionMatchedAtMs of [undefined, NOW.getTime() - 1, NOW.getTime() + 1]) {
    const unverified = { ...point, occurrence: { ...point.occurrence!, definitionMatchedAtMs } };
    for (const copies of [[unverified], [point, unverified], [unverified, point], [point, unverified, point]]) {
      room.milestones.items = copies;
      const view = roomView(flow([room]));
      assert.equal(view.hasConflictingItems, false);
      assert.deepEqual(view.next, action);
    }
  }
  assert.deepEqual(roomNext({ ...value, evaluatedAt: new Date(NOW.getTime() + 1) }), action);
  const crossed = presentEmployeeRuntimeExperience({
    flow: value, grain: "space", spaceId: "s07", landingUnitId: "front-park", timezone: "America/Toronto",
  });
  assert.deepEqual(crossed.next, action);
});
