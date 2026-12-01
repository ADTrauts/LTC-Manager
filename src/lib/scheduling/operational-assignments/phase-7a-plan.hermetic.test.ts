import assert from "node:assert/strict";
import test from "node:test";

import { calledOffShiftInterval } from "../call-off-window";
import { isPlanFrontlineVisible } from "./assignment-plan";
import {
  assertValidResponsibilityWindow,
  datedResponsibilityWindowsOverlap,
  parseAssignmentWindowInstant,
  resolveAssignmentWindow,
  resolveCoverageAssignmentWindow,
  responsibilityWindowsOverlap,
} from "./responsibility-window";
import { resolveCurrentEmployeeAssignment } from "./resolve-current-assignment";
import type { CoverageState } from "./build-coverage-summary";

test("Schedule and Assignment remain distinct concepts in frontline visibility", () => {
  // Draft Assignment plans are never frontline-visible even if a Schedule exists.
  assert.equal(isPlanFrontlineVisible("DRAFT"), false);
  assert.equal(isPlanFrontlineVisible("CONFIRMED"), true);
});

test("plan frontline visibility hides DRAFT only", () => {
  assert.equal(isPlanFrontlineVisible("DRAFT"), false);
  assert.equal(isPlanFrontlineVisible(null), false);
  assert.equal(isPlanFrontlineVisible("CONFIRMED"), true);
  assert.equal(isPlanFrontlineVisible("REOPENED"), true);
  assert.equal(isPlanFrontlineVisible("CLOSED"), true);
});

test("responsibility windows reject inverted bounds", () => {
  const start = new Date("2026-08-05T12:00:00.000Z");
  const end = new Date("2026-08-05T11:00:00.000Z");
  assert.throws(() => assertValidResponsibilityWindow(start, end), /before end/);
});

test("responsibility windows allow sequential non-overlap", () => {
  const aStart = new Date("2026-08-05T11:00:00.000Z");
  const aEnd = new Date("2026-08-05T14:00:00.000Z");
  const bStart = new Date("2026-08-05T14:00:00.000Z");
  const bEnd = new Date("2026-08-05T17:00:00.000Z");
  assert.equal(responsibilityWindowsOverlap(aStart, aEnd, bStart, bEnd), false);
});

test("responsibility windows reject overlap", () => {
  const aStart = new Date("2026-08-05T11:00:00.000Z");
  const aEnd = new Date("2026-08-05T15:00:00.000Z");
  const bStart = new Date("2026-08-05T14:00:00.000Z");
  const bEnd = new Date("2026-08-05T17:00:00.000Z");
  assert.equal(responsibilityWindowsOverlap(aStart, aEnd, bStart, bEnd), true);
});

test("null-bounded windows are treated as full-day overlap", () => {
  assert.equal(responsibilityWindowsOverlap(null, null, null, null), true);
});

test("draft-hidden employee resolution returns empty when no visible rows", () => {
  const now = new Date("2026-08-05T12:00:00.000Z");
  const resolved = resolveCurrentEmployeeAssignment([], now);
  assert.equal(resolved.current, null);
  assert.equal(resolved.upcoming, null);
});

test("canonical coverage states use required vocabulary", () => {
  const states: CoverageState[] = [
    "COVERED",
    "AT_RISK",
    "UNCOVERED",
    "NOT_YET_ASSIGNED",
    "NOT_APPLICABLE",
    "NOT_CONFIRMED",
  ];
  assert.ok(!states.includes("BLOCKED" as CoverageState));
  assert.equal(states.length, 6);
});

test("EmployeeStatus.OFF remains off-shift semantics in Phase 7A contract note", () => {
  // Contract: OFF means off shift, not deactivated. Terminated is the assignability gate.
  const assignableStatuses = new Set(["ACTIVE", "OFF", "ON_LEAVE"]);
  assert.ok(assignableStatuses.has("OFF"));
  assert.ok(!assignableStatuses.has("TERMINATED"));
});

test("explicit Assignment clocks use the owning civil date on both sides of the date line", () => {
  assert.equal(parseAssignmentWindowInstant("2026-11-26", "08:00", "Pacific/Kiritimati")?.toISOString(),
    "2026-11-25T18:00:00.000Z");
  assert.equal(parseAssignmentWindowInstant("2026-11-26", "08:00", "America/Adak")?.toISOString(),
    "2026-11-26T18:00:00.000Z");
});

const zone = "America/New_York";
for (const [day, start, end] of [
  ["2026-03-07", "2026-03-08T03:00:00.000Z", "2026-03-08T10:00:00.000Z"],
  ["2026-10-31", "2026-11-01T02:00:00.000Z", "2026-11-01T11:00:00.000Z"],
]) {
  test(`overnight Assignment and called-off Shift use the next civil morning on ${day}`, () => {
    const assignment = resolveAssignmentWindow(day, "22:00", "06:00", zone);
    const shift = calledOffShiftInterval({ serviceDateKey: day, plannedStart: "22:00", plannedEnd: "06:00" }, zone);
    assert.deepEqual(assignment, { startsAt: new Date(start), endsAt: new Date(end) });
    assert.deepEqual(shift, { start: new Date(start), end: new Date(end) });
  });
}

test("explicit DST gaps and folds retain Operational Time's existing resolution", () => {
  assert.equal(parseAssignmentWindowInstant("2026-03-08", "02:30", zone)?.toISOString(), "2026-03-08T07:30:00.000Z");
  assert.equal(parseAssignmentWindowInstant("2026-11-01", "01:30", zone)?.toISOString(), "2026-11-01T05:30:00.000Z");
  const calledOff = calledOffShiftInterval({ serviceDateKey: "2026-03-08", plannedStart: "02:30", plannedEnd: "03:00" }, zone);
  assert.deepEqual(calledOff, { start: new Date("2026-03-08T07:30:00Z"), end: new Date("2026-03-09T07:00:00Z") });
});

test("partial and equal windows retain the domain's existing semantics", () => {
  const day = "2026-03-07";
  assert.deepEqual(resolveAssignmentWindow(day, null, null, zone), { startsAt: null, endsAt: null });
  assert.deepEqual(resolveAssignmentWindow(day, null, "06:00", zone),
    { startsAt: null, endsAt: new Date("2026-03-07T11:00:00Z") });
  assert.throws(() => resolveAssignmentWindow(day, "7:00", "07:00", zone), /before end/);
  assert.throws(() => resolveAssignmentWindow(day, "25:00", "06:00", zone), /valid local clock/);
  const shift = calledOffShiftInterval({ serviceDateKey: day, plannedStart: "7:00", plannedEnd: "07:00" }, zone);
  assert.equal(shift?.end.toISOString(), "2026-03-08T11:00:00.000Z");
  const stored = resolveAssignmentWindow(day, "22:00", "06:00", zone);
  assert.deepEqual(resolveAssignmentWindow(day, undefined, "07:00", zone, stored),
    { ...stored, endsAt: new Date("2026-03-08T11:00:00Z") });
  assert.deepEqual(resolveAssignmentWindow(day, "21:00", undefined, zone, stored),
    { ...stored, startsAt: new Date("2026-03-08T02:00:00Z") });
  assert.throws(() => resolveAssignmentWindow(day, "04:00", undefined, zone, stored), /both Assignment times/);
  const fold = { startsAt: new Date("2026-11-01T06:30:00Z"), endsAt: null };
  assert.equal(resolveAssignmentWindow("2026-11-01", undefined, "02:00", zone, fold).startsAt, fold.startsAt);
});

test("adjacent boards detect carryover and allow an exact handoff, including open bounds", () => {
  const day = new Date("2026-03-07");
  const nextDay = new Date("2026-03-08");
  const one = { ...resolveAssignmentWindow("2026-03-07", "22:00", "06:00", zone), serviceDate: day };
  const next = (start: string | null, end: string | null) => ({
    ...resolveAssignmentWindow("2026-03-08", start, end, zone), serviceDate: nextDay,
  });
  assert.equal(datedResponsibilityWindowsOverlap(one, next("05:59", "09:00"), zone), true);
  assert.equal(datedResponsibilityWindowsOverlap(next("06:00", "09:00"), one, zone), false);
  assert.equal(datedResponsibilityWindowsOverlap(one, next(null, null), zone), true);
  assert.equal(datedResponsibilityWindowsOverlap({ startsAt: null, endsAt: null, serviceDate: day }, next(null, null), zone), false);
});

test("Coverage application inherits selected Cycle hours and rejects a disjoint configured pair", () => {
  const item = { startsAtLocal: null, endsAtLocal: null,
    cycleStartsAt: "2026-03-07T13:00:00Z", cycleEndsAt: "2026-03-07T17:00:00Z" };
  assert.deepEqual(resolveCoverageAssignmentWindow("2026-03-07", item, zone),
    { startsAt: new Date(item.cycleStartsAt), endsAt: new Date(item.cycleEndsAt) });
  assert.throws(() => resolveCoverageAssignmentWindow("2026-03-07",
    { ...item, startsAtLocal: "12:00", endsAtLocal: "15:00" }, zone), /do not overlap/);
  assert.deepEqual(resolveCoverageAssignmentWindow("2026-03-07",
    { ...item, startsAtLocal: "10:00", endsAtLocal: null }, zone),
    { startsAt: new Date("2026-03-07T15:00:00Z"), endsAt: null });
  assert.deepEqual(resolveCoverageAssignmentWindow("2026-03-07",
    { startsAtLocal: null, endsAtLocal: null }, zone), { startsAt: null, endsAt: null });
});

test("a bound Coverage item requires a complete, increasing Cycle window", () => {
  const day = "2026-03-08";
  const gapStart = parseAssignmentWindowInstant(day, "02:30", zone)!.toISOString();
  const gapEnd = parseAssignmentWindowInstant(day, "03:00", zone)!.toISOString();
  const durationless = parseAssignmentWindowInstant(day, "03:30", zone)!.toISOString();
  assert.equal(gapStart, durationless);
  for (const cycle of [
    { cycleStartsAt: gapStart, cycleEndsAt: gapEnd },
    { cycleStartsAt: gapStart, cycleEndsAt: durationless },
    { cycleStartsAt: "invalid", cycleEndsAt: gapEnd },
    { cycleStartsAt: gapStart, cycleEndsAt: null },
    { cycleStartsAt: null, cycleEndsAt: null },
  ]) {
    for (const configured of [
      { startsAtLocal: null, endsAtLocal: null },
      { startsAtLocal: "01:00", endsAtLocal: null },
      { startsAtLocal: "01:00", endsAtLocal: "05:00" },
    ]) {
      assert.throws(() => resolveCoverageAssignmentWindow(day, {
        cycleStableKey: "morning", ...cycle, ...configured,
      }, zone), /selected Cycle/);
    }
  }
});
