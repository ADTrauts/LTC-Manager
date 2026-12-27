import assert from "node:assert/strict";
import test from "node:test";

import { deriveRuntimeExceptions } from "@/lib/runtime-location-state/exceptions";
import type { RuntimeLocationState, RuntimeMilestoneItem } from "@/lib/runtime-location-state";

import { mergeAttentionItems } from "./attention";
import { attentionFromRecords } from "./attention-mappers/records";
import { attentionFromRuntimeLocations } from "./attention-mappers/runtime-locations";
import { presentClockAttention } from "./clock-attention";

const DAY = "2026-12-14";
const TZ = "America/New_York";
const NOW = new Date("2026-12-14T17:08:00.000Z");
const NOON = "2026-12-14T17:00:00.000Z";
const DEPT = "dietary";

function shown(milestones: RuntimeMilestoneItem[], withRecord = true) {
  const state = {
    identity: { displayName: "2C Front Park", location: { spaceId: "2C", unitId: null, departmentId: DEPT } },
    asOf: { operationalDateKey: DAY },
    operation: { current: null },
    coverage: { availability: "evaluated", slots: [] },
    assets: { issuesAffectingOperation: [] },
    evidence: {
      items: withRecord ? [{
        requirementKey: `2C:temp:${DAY}`,
        displayName: "Food Temperature",
        productState: "OVERDUE",
        needsSupervisorReview: false,
        recordId: null,
        attachmentId: "log",
        href: null,
        window: {
          start: "11:00",
          end: "12:00",
          startsAt: new Date("2026-12-14T16:00:00.000Z"),
          endsAt: new Date(NOON),
        },
      }] : [],
    },
    milestones: { items: milestones },
  } as unknown as RuntimeLocationState;
  state.answers = {
    pace: "at_risk",
    wrong: deriveRuntimeExceptions(state),
    happening: { label: "Behind" },
  } as RuntimeLocationState["answers"];
  const records = attentionFromRecords({ departmentId: DEPT, engine: "CANONICAL", states: [state], requirements: [] });
  const attention = mergeAttentionItems(attentionFromRuntimeLocations([state]), records);
  const view = presentClockAttention(
    { state: "ready", model: { lines: [], metrics: [] }, attention } as never,
    { now: NOW, timeZone: TZ, states: [state] },
  );
  return { owner: attention[0], shown: view.items[0] };
}

const second = {
  canonical: true,
  label: "Second side",
  statusKey: "upcoming",
  timing: { configured: "12:30", adjusted: "13:00", expectedToday: "13:00", actual: null },
} as RuntimeMilestoneItem;
const ready = {
  canonical: true,
  label: "Servery ready",
  statusKey: "overdue",
  timing: { configured: "11:45", adjusted: null, expectedToday: "11:45", actual: null },
} as RuntimeMilestoneItem;

test("a Food Temperature deadline stays 8m past plan beside unrelated room times", () => {
  const baseline = shown([]);
  assert.equal(baseline.owner?.dueAt, NOON);
  assert.equal(baseline.shown?.note, "8m past plan");
  for (const milestone of [second, ready]) {
    const changed = shown([milestone]);
    assert.equal(changed.owner?.id, baseline.owner?.id);
    assert.equal(changed.owner?.dueAt, NOON);
    assert.equal(changed.owner?.detail, baseline.owner?.detail);
    assert.equal(changed.shown?.note, "8m past plan");
  }
});

test("a menu item without a verified time stays blank", () => {
  const view = presentClockAttention({
    state: "ready",
    model: { lines: [], metrics: [] },
    attention: [{
      id: "menus:house",
      source: "menus",
      severity: "watch",
      departmentId: DEPT,
      locationId: null,
      title: "House menu",
      detail: "This active Menu has no Operational Cycles yet.",
      dueAt: null,
      href: "/menus",
    }],
  });
  assert.equal(view.items[0]?.note, null);
  assert.equal(view.items[0]?.title, "House menu");
});

// The first exception is the issue the card actually shows.
const completedReady = {
  ...ready,
  statusKey: "completed_late",
  timing: { ...ready.timing, actual: "11:48" },
} as RuntimeMilestoneItem;
const serviceStart = {
  ...ready,
  label: "Service started",
  timing: { ...ready.timing, configured: "12:00", expectedToday: "12:00" },
} as RuntimeMilestoneItem;
const revisedStart = {
  ...serviceStart,
  timing: { ...serviceStart.timing, adjusted: "12:05", expectedToday: "12:05" },
} as RuntimeMilestoneItem;

test("an overdue start keeps its timing when it is the displayed issue", () => {
  assert.equal(shown([serviceStart, completedReady], false).shown?.note, "8m past plan");
  assert.equal(shown([revisedStart, completedReady], false).shown?.note, "Revised to 12:05 PM");
  assert.equal(shown([completedReady], false).shown?.note, null);
  assert.equal(shown([ready, serviceStart], false).shown?.note, null);
});

for (const start of [serviceStart, revisedStart]) {
  test(`a completed milestone never borrows the ${start.timing.expectedToday} start's timing`, () => {
    const result = shown([completedReady, start], false);
    assert.equal(result.shown?.detail, "Servery ready completed late");
    assert.equal(result.shown?.note, null);
  });
}

test("a flagged Record keeps the deadline without claiming the saved check is late", () => {
  const watch = {
    ...shown([]).owner!,
    source: "records" as const,
    severity: "watch" as const,
    detail: "2C",
    href: "/staffing/logs/records/record",
    dueAt: NOON,
  };
  const view = presentClockAttention(
    { state: "ready", model: { lines: [], metrics: [] }, attention: [watch] } as never,
    { now: NOW, timeZone: TZ },
  );
  assert.equal(view.items[0]?.note, null);
  assert.equal(watch.dueAt, NOON);
  assert.equal(shown([]).shown?.note, "8m past plan");
});
