import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { KeyTimeDayTiming } from "@/lib/operational-cycles/key-time-day-expectation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { projectDashboardClock } from "@/lib/dashboard/clock-overview";
import { projectDashboardClockDetail } from "@/lib/dashboard/clock-detail";

import { ClockDetailSurface } from "./clock-detail";

const TZ = "America/New_York";
const DATE = "2026-12-14";
const NOW = new Date("2026-12-14T17:08:00.000Z");

function cycle(
  partial: Partial<OperationalCycleDefinition> & Pick<OperationalCycleDefinition, "stableKey">,
): OperationalCycleDefinition {
  const nodeKind = partial.nodeKind ?? "PERIOD";
  return {
    id: partial.id ?? partial.stableKey,
    stableKey: partial.stableKey,
    parentStableKey: partial.parentStableKey ?? null,
    nodeKind,
    version: 1,
    label: partial.label ?? partial.stableKey,
    description: null,
    cycleType: "CUSTOM",
    displaySequence: partial.displaySequence ?? 1,
    startLocal: partial.startLocal !== undefined ? partial.startLocal : nodeKind === "KEY_TIME" ? null : "11:00",
    endLocal: partial.endLocal !== undefined ? partial.endLocal : nodeKind === "KEY_TIME" ? null : "13:00",
    overnight: false,
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: null,
    mealType: partial.mealType ?? "LUNCH",
    locationMode: "EXPLICIT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: "PUBLISHED",
    unitIds: [],
    spaceIds: partial.spaceIds ?? ["room-a", "room-b"],
    milestoneTimes: [],
    keyTimeGroups: partial.keyTimeGroups ?? [],
    occurrenceTracking: partial.occurrenceTracking,
    keyPointGrain: partial.keyPointGrain,
  };
}

function timing(
  partial: Partial<KeyTimeDayTiming> & Pick<KeyTimeDayTiming, "spaceId" | "cycleId" | "keyTimeGroupId">,
): KeyTimeDayTiming {
  return {
    expectationId: `${partial.cycleId}:${partial.spaceId}`,
    spaceId: partial.spaceId,
    spaceName: partial.spaceId,
    cycleId: partial.cycleId,
    cycleStableKey: partial.cycleId,
    cycleVersion: 1,
    cycleLabel: partial.cycleId,
    parentCycleLabel: "Lunch",
    displayPath: partial.cycleId,
    keyTimeGroupId: partial.keyTimeGroupId,
    configuredDueLocal: partial.configuredDueLocal ?? "12:00",
    adjustedDueLocal: partial.adjustedDueLocal ?? null,
    expectedToday: partial.adjustedDueLocal ?? partial.configuredDueLocal ?? "12:00",
    actualDueLocal: null,
    completedAt: null,
    adjustedAt: partial.adjustedDueLocal ? NOW : null,
    occurrenceTracking: "REQUIRED",
  };
}

function sidesModel() {
  const cycles = [
    cycle({ stableKey: "lunch", label: "Lunch" }),
    cycle({
      stableKey: "first",
      label: "First side",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyPointGrain: "LOCATION",
      keyTimeGroups: [{ id: "first-g", dueLocal: "12:20", spaceIds: ["room-a", "room-b"] }],
    }),
    cycle({
      stableKey: "second",
      label: "Second side",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyPointGrain: "LOCATION",
      keyTimeGroups: [{ id: "second-g", dueLocal: "12:30", spaceIds: ["room-a", "room-b"] }],
    }),
  ];
  const timings = [
    timing({ spaceId: "room-a", cycleId: "first", keyTimeGroupId: "first-g", configuredDueLocal: "12:20", adjustedDueLocal: "12:45" }),
    timing({ spaceId: "room-b", cycleId: "first", keyTimeGroupId: "first-g", configuredDueLocal: "12:20" }),
    timing({ spaceId: "room-a", cycleId: "second", keyTimeGroupId: "second-g", configuredDueLocal: "12:30" }),
    timing({ spaceId: "room-b", cycleId: "second", keyTimeGroupId: "second-g", configuredDueLocal: "12:30" }),
  ];
  const input = {
    cycles,
    timings,
    now: NOW,
    facilityTimezone: TZ,
    operationalDateKey: DATE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    locationNames: [
      { spaceId: "room-a", name: "GC Kensington" },
      { spaceId: "room-b", name: "1A Naval Park" },
    ],
  };
  return { clock: projectDashboardClock(input)!, detail: projectDashboardClockDetail(input)! };
}

function cardOrder(spaceId: string | null) {
  const model = sidesModel();
  const previous = globalThis.window;
  globalThis.window = {
    innerWidth: 1440,
    innerHeight: 900,
    sessionStorage: {
      getItem: () => JSON.stringify({ expanded: true, mode: "timeline", spaceId, folded: [] }),
    },
  } as unknown as Window & typeof globalThis;
  try {
    const html = renderToStaticMarkup(
      <ClockDetailSurface
        clock={model.clock}
        detail={model.detail}
        periodId={model.clock.focusedPeriodId}
        storageKey="session"
        initialMode="timeline"
        onSelectPeriod={() => {}}
        onClose={() => {}}
      />,
    );
    return [...html.matchAll(/<span class="mName"><b>([^<]+)<\/b>/g)].map((match) => match[1]);
  } finally {
    if (previous) globalThis.window = previous;
    else delete (globalThis as { window?: Window }).window;
  }
}

test("a revised room lists cards in that room's effective order", () => {
  assert.deepEqual(cardOrder("room-a"), ["Second side", "First side"]);
  assert.deepEqual(cardOrder("room-b"), ["First side", "Second side"]);
  assert.deepEqual(cardOrder(null), ["First side", "Second side"]);
});
