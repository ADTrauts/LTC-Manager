/**
 * TL-02F5 historical Preventive Maintenance.
 * The stored obligation stays on its scheduled civil date. The Work Order stays a separate repair.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CanonicalReview } from "@/app/(protected)/reports/canonical-review";
import { PREVENTIVE_MAINTENANCE_EMPTY } from "@/lib/operational-review/historical-preventive-maintenance";
import { recordedPreventiveMaintenanceOutcome } from "@/lib/operational-review/historical-preventive-maintenance";
import {
  presentPartnerReviewDay,
  presentPartnerReviewRange,
} from "@/lib/operational-review/load-partner-operational-review";
import { composeOperationalReviewRange } from "@/lib/operational-review/compose-operational-review-range";

import { presentOperationalReviewDay } from "./present-operational-review-day";
import { presentOperationalReviewRange } from "./present-operational-review-range";
import type {
  OperationalReviewDayViewModel,
  ReviewPreventiveMaintenance,
  ReviewPreventiveMaintenanceRow,
} from "./types";

const ZONE = "America/New_York";
const PRIOR = "2026-12-13";
const DAY = "2026-12-14";
const LATER = "2026-12-15";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const OUTCOME = new Date("2026-12-15T05:02:00.000Z");

function location(spaceId: string, label: string) {
  return {
    spaceId,
    parentUnitId: "north",
    parentUnitLabel: "North",
    displayLabel: label,
    displayLabelIsHistorical: false as const,
  };
}

function dayModel(serviceDate: string, preventiveMaintenance?: ReviewPreventiveMaintenance): OperationalReviewDayViewModel {
  return {
    facilityId: "f",
    facilityLabel: "Example",
    departmentId: "p",
    departmentIds: ["p", "d"],
    serviceDate,
    timezone: ZONE,
    locations: [location("2C", "Front Park"), location("2D", "Delaware Park")],
    evidence: { availability: { status: "evaluated", reason: null }, occurrences: [] },
    coverage: { availability: { status: "evaluated", reason: null }, slots: [], assignments: [] },
    cycles: { availability: { status: "evaluated", reason: null }, versions: [] },
    milestones: { availability: { status: "evaluated", reason: null }, items: [] },
    presence: { scheduled: [], exceptions: [], attendanceClaimed: false },
    work: { availability: { status: "unavailable", reason: "unsupported_work_history" } },
    assets: { availability: { status: "evaluated", reason: null }, impacts: [] },
    menu: { availability: { status: "evaluated", reason: null }, findings: [] },
    preventiveMaintenance,
  };
}

function obligation(overrides: Partial<ReviewPreventiveMaintenanceRow> & Pick<ReviewPreventiveMaintenanceRow, "occurrenceKey" | "serviceDate" | "ownerStatus">): ReviewPreventiveMaintenanceRow {
  return {
    label: "Inspect evaporator",
    calendarBand: overrides.ownerStatus === "COMPLETED" ? "COMPLETED" : overrides.ownerStatus === "SKIPPED" ? "SKIPPED" : "OVERDUE",
    spaceId: "2D",
    placement: "room",
    outcomeAt: null,
    skipReason: null,
    disclosure: null,
    repairId: null,
    ...overrides,
  };
}

function activity(rows: ReviewPreventiveMaintenanceRow[], status: ReviewPreventiveMaintenance["status"] = "evaluated"): ReviewPreventiveMaintenance {
  return { status, message: status === "unavailable" ? "Preventive maintenance is unavailable." : null, limitation: null, rows };
}

function present(serviceDate: string, rows: ReviewPreventiveMaintenanceRow[], spaceId?: string) {
  return presentOperationalReviewDay(dayModel(serviceDate, activity(rows)), { spaceId, todayKey: "2026-12-16" });
}

function textOf(presentation: ReturnType<typeof presentOperationalReviewDay>) {
  return renderToStaticMarkup(createElement(CanonicalReview, {
    presentation,
    spaceId: null,
    todayKey: "2026-12-16",
    showLegacyReport: false,
  }));
}

test("a late completion stays on the scheduled day and does not become an exception", () => {
  const view = present(DAY, [obligation({
    occurrenceKey: "pm:weekly",
    serviceDate: DAY,
    ownerStatus: "COMPLETED",
    outcomeAt: OUTCOME.toISOString(),
    repairId: "secondD",
  })]);
  assert.deepEqual(
    [view.preventiveMaintenance?.distinctCount, view.preventiveMaintenance?.completedCount, view.preventiveMaintenance?.skippedCount, view.preventiveMaintenance?.openCount],
    [1, 1, 0, 0],
  );
  assert.equal(view.preventiveMaintenance?.rows[0]?.outcomeAtLabel, "Dec 15, 12:02 AM");
  assert.equal(view.preventiveMaintenance?.rows[0]?.href, "/repairs/secondD");
  assert.equal(view.quiet, true);
  assert.equal(view.summaryItems.some((item) => /preventive maintenance|evaporator/i.test(item.label)), false);
  const html = textOf(view);
  assert.match(html, /Inspect evaporator/);
  assert.match(html, /Dec 15, 12:02 AM/);
  assert.doesNotMatch(html, /Skip occurrence|Generate Work Order|Complete Work Order|Start Work Order/);
  assert.equal(present(LATER, []).preventiveMaintenance?.distinctCount, 0);
  assert.match(textOf(present(LATER, [])), new RegExp(PREVENTIVE_MAINTENANCE_EMPTY));
});

test("an open check, a skip, and a vendor wait stay distinct from completion", () => {
  const open = present(DAY, [obligation({
    occurrenceKey: "pm:motor",
    serviceDate: DAY,
    ownerStatus: "OPEN",
    label: "Inspect cooler motor",
    spaceId: "2C",
  })]);
  assert.equal(open.quiet, false);
  assert.equal(open.preventiveMaintenance?.openCount, 1);
  assert.match(open.summaryItems.map((item) => item.label).join(" "), /overdue/i);
  const skipped = present(PRIOR, [obligation({
    occurrenceKey: "pm:filter",
    serviceDate: PRIOR,
    ownerStatus: "SKIPPED",
    label: "Replace intake filter",
    calendarBand: "SKIPPED",
    spaceId: "2C",
    outcomeAt: "2026-12-13T16:12:00.000Z",
    skipReason: "Removed for certified service",
  })]);
  assert.deepEqual(
    [skipped.preventiveMaintenance?.completedCount, skipped.preventiveMaintenance?.skippedCount],
    [0, 1],
  );
  assert.match(textOf(skipped), /Skipped/);
  assert.match(textOf(skipped), /Removed for certified service/);
  assert.equal(skipped.quiet, false);
});

test("the room filter keeps the governing place and does not borrow another room", () => {
  const rows = [
    obligation({ occurrenceKey: "pm:weekly", serviceDate: DAY, ownerStatus: "COMPLETED", spaceId: "2D", repairId: "secondD" }),
    obligation({ occurrenceKey: "pm:unit", serviceDate: DAY, ownerStatus: "OPEN", label: "Test pressure switch", spaceId: null, placement: "unit", calendarBand: "OVERDUE" }),
    obligation({ occurrenceKey: "pm:unknown", serviceDate: DAY, ownerStatus: "OPEN", label: "Inspect hinges", spaceId: null, placement: "unplaced", calendarBand: "OVERDUE" }),
  ];
  assert.deepEqual(present(DAY, rows, "2D").preventiveMaintenance?.rows.map((row) => row.occurrenceKey), ["pm:weekly"]);
  assert.equal(JSON.stringify(present(DAY, rows, "2C").preventiveMaintenance), JSON.stringify(present(DAY, rows, "2C").preventiveMaintenance));
  assert.deepEqual(present(DAY, rows, "2C").preventiveMaintenance?.rows, []);
  const all = present(DAY, rows);
  assert.deepEqual(all.preventiveMaintenance?.rows.map((row) => row.spaceId), ["2D", null, null]);
  assert.equal(all.preventiveMaintenance?.rows.find((row) => row.occurrenceKey === "pm:unit")?.locationLabel, "Unit");
  assert.equal(all.preventiveMaintenance?.rows.find((row) => row.occurrenceKey === "pm:unknown")?.locationLabel, "Recorded location unavailable");
  const removed = dayModel(DAY, activity(rows.slice(0, 1)));
  removed.locations = [location("2C", "Front Park")];
  const kept = presentOperationalReviewDay(removed);
  assert.equal(kept.preventiveMaintenance?.rows[0]?.spaceId, "2D");
  assert.equal(kept.preventiveMaintenance?.rows[0]?.locationLabel, "Recorded location unavailable");
  assert.deepEqual(presentOperationalReviewDay(removed, { spaceId: "2D" }).preventiveMaintenance?.rows, []);
});

test("a missing or future outcome stamp is disclosed and not invented", () => {
  assert.deepEqual(recordedPreventiveMaintenanceOutcome({
    status: "COMPLETED",
    completedAt: null,
    skippedAt: OUTCOME,
    now: NOW,
  }), { at: null, disclosure: "The recorded outcome time was not recorded." });
  assert.equal(recordedPreventiveMaintenanceOutcome({
    status: "OPEN",
    completedAt: OUTCOME,
    skippedAt: null,
    now: NOW,
  }).at, null);
  assert.match(recordedPreventiveMaintenanceOutcome({
    status: "COMPLETED",
    completedAt: new Date("2026-12-17T00:00:00.000Z"),
    skippedAt: null,
    now: NOW,
  }).disclosure ?? "", /incomplete/);
  const missing = present(DAY, [obligation({
    occurrenceKey: "pm:weekly",
    serviceDate: DAY,
    ownerStatus: "COMPLETED",
    disclosure: "The recorded outcome time was not recorded.",
  })]);
  const encoded = JSON.stringify(missing.preventiveMaintenance);
  assert.match(encoded, /not recorded/);
  assert.doesNotMatch(encoded, /2026-12-15T05:02|12:02 AM|00:02/);
  const unnamed = present(DAY, [obligation({
    occurrenceKey: "pm:weekly",
    serviceDate: DAY,
    ownerStatus: "OPEN",
    label: "Pinned check unavailable",
    disclosure: "The pinned check name is unavailable.",
  })]);
  assert.match(textOf(unnamed), /Pinned check unavailable/);
  assert.doesNotMatch(textOf(unnamed), /New successor/);
});

test("outcome clocks follow the facility zone without moving the scheduled day", () => {
  for (const [zone, instant, label] of [
    [ZONE, "2026-03-09T04:01:00.000Z", "Mar 9, 12:01 AM"],
    [ZONE, "2026-11-02T05:01:00.000Z", "Nov 2, 12:01 AM"],
    ["America/Los_Angeles", "2026-12-15T06:00:00.000Z", "Dec 14, 10:00 PM"],
  ] as const) {
    const model = dayModel(DAY, activity([obligation({
      occurrenceKey: "pm:weekly",
      serviceDate: DAY,
      ownerStatus: "COMPLETED",
      outcomeAt: instant,
    })]));
    model.timezone = zone;
    const view = presentOperationalReviewDay(model, { todayKey: "2026-12-16" });
    assert.equal(view.preventiveMaintenance?.rows[0]?.occurrenceKey, "pm:weekly");
    assert.equal(view.serviceDate, DAY);
    assert.equal(view.preventiveMaintenance?.rows[0]?.outcomeAtLabel, label);
  }
});

test("a range counts distinct obligations and an outage leaves the rest of the report", () => {
  const days = [PRIOR, DAY, LATER].map((serviceDate) => dayModel(serviceDate, activity(
    serviceDate === PRIOR
      ? [obligation({ occurrenceKey: "pm:filter", serviceDate, ownerStatus: "SKIPPED", label: "Replace intake filter", spaceId: "2C" })]
      : serviceDate === DAY
        ? [
            obligation({ occurrenceKey: "pm:motor", serviceDate, ownerStatus: "OPEN", label: "Inspect cooler motor", spaceId: "2C" }),
            obligation({ occurrenceKey: "pm:weekly", serviceDate, ownerStatus: "COMPLETED", outcomeAt: OUTCOME.toISOString() }),
          ]
        : [],
  )));
  const range = presentOperationalReviewRange(composeOperationalReviewRange({
    days,
    startServiceDate: PRIOR,
    endServiceDate: LATER,
    todayKey: "2026-12-16",
  }));
  assert.deepEqual(range.presentedDays.map((day) => day.preventiveMaintenance?.rows.map((row) => row.occurrenceKey).sort()), [
    ["pm:filter"],
    ["pm:motor", "pm:weekly"],
    [],
  ]);
  assert.deepEqual(
    [range.preventiveMaintenance?.distinctCount, range.preventiveMaintenance?.completedCount, range.preventiveMaintenance?.skippedCount, range.preventiveMaintenance?.openCount],
    [3, 1, 1, 1],
  );
  assert.equal(range.days.some((day) => day.exceptionLabels.some((label) => /evaporator/i.test(label))), false);
  const failed = dayModel(DAY, { status: "unavailable", message: "Preventive maintenance is unavailable.", limitation: null, rows: [] });
  failed.assets.impacts = [{ issueId: "cooler", spaceId: "2C", operationalImpact: "EQUIPMENT_UNAVAILABLE", observedAt: OUTCOME.toISOString() }];
  const outage = presentOperationalReviewDay(failed, { todayKey: "2026-12-16" });
  assert.equal(outage.preventiveMaintenance?.status, "unavailable");
  assert.equal(outage.assets.rows.length, 1);
  const html = textOf(outage);
  assert.match(html, /Preventive maintenance is unavailable/);
  assert.doesNotMatch(html, new RegExp(PREVENTIVE_MAINTENANCE_EMPTY));
  assert.doesNotMatch(html, /No operational exceptions|up to date/);
});

test("partner review removes preventive maintenance from every nested label", () => {
  const day = present(DAY, [obligation({
    occurrenceKey: "pm:weekly",
    serviceDate: DAY,
    ownerStatus: "OPEN",
    repairId: "secondD",
    skipReason: "Removed for certified service",
  })]);
  const hidden = /pm:weekly|preventive-maintenance|Inspect evaporator|Removed for certified service|preventive maintenance|\/repairs\/secondD/i;
  assert.doesNotMatch(JSON.stringify(presentPartnerReviewDay(day)), hidden);
  const range = presentOperationalReviewRange(composeOperationalReviewRange({
    days: [dayModel(DAY, activity([obligation({ occurrenceKey: "pm:weekly", serviceDate: DAY, ownerStatus: "OPEN" })]))],
    startServiceDate: DAY,
    endServiceDate: DAY,
    todayKey: "2026-12-16",
  }));
  assert.doesNotMatch(JSON.stringify(presentPartnerReviewRange(range)), hidden);
});

function pmRange(models: OperationalReviewDayViewModel[]) {
  return presentOperationalReviewRange(composeOperationalReviewRange({
    days: models,
    startServiceDate: models[0]!.serviceDate,
    endServiceDate: models[models.length - 1]!.serviceDate,
    todayKey: "2026-12-16",
  }));
}

test("a contradictory stamp is disclosed without borrowing a different outcome", () => {
  for (const status of ["OPEN", "COMPLETED", "SKIPPED"]) {
    const skip = new Date("2026-12-14T20:00:00Z");
    const result = recordedPreventiveMaintenanceOutcome({ status, now: NOW, completedAt: OUTCOME, skippedAt: skip });
    assert.equal(result.at, status === "OPEN" ? null : status === "COMPLETED" ? OUTCOME : skip);
    assert.ok(result.disclosure, status);
  }
});

test("an incomplete stored check keeps the count and blocks both all-clear messages", () => {
  const model = dayModel(DAY, activity([obligation({
    occurrenceKey: "pm:weekly", serviceDate: DAY, ownerStatus: "COMPLETED",
    disclosure: "The recorded outcome time was not recorded.",
  })]));
  const day = presentOperationalReviewDay(model);
  const range = pmRange([model, dayModel(LATER, activity([]))]);
  assert.deepEqual([day.quiet, range.quiet], [false, false]);
  assert.equal(range.preventiveMaintenance?.completedCount, 1);
  assert.match(range.unavailableItems.map((item) => item.label).join(" "), /preventive maintenance/i);
  assert.doesNotMatch(textOf(day), /No operational exceptions/);
});

test("a skip is visible in both summaries and the daily cell", () => {
  const model = dayModel(PRIOR, activity([obligation({
    occurrenceKey: "pm:filter", serviceDate: PRIOR, ownerStatus: "SKIPPED",
    outcomeAt: "2026-12-13T16:12:00Z", skipReason: "Removed for certified service",
  })]));
  const range = pmRange([model, dayModel(DAY, activity([]))]);
  for (const summary of [range.summaryItems, range.presentedDays[0]?.summaryItems]) {
    assert.equal(summary?.find((row) => /skip/i.test(row.label))?.count, 1);
  }
  assert.match(range.days[0]!.exceptionLabels.join(" "), /skip/i);
});

test("a check due today is open and never adds to the overdue count", () => {
  const today = "2026-12-16";
  const range = pmRange([
    dayModel(LATER, activity([obligation({ serviceDate: LATER, occurrenceKey: "pm:old", ownerStatus: "OPEN" })])),
    dayModel(today, activity([obligation({ serviceDate: today, occurrenceKey: "pm:due", ownerStatus: "OPEN", calendarBand: "DUE" })])),
  ]);
  const summary = range.summaryItems.map((row) => row.label).join(" ");
  assert.doesNotMatch(summary, /2 preventive maintenance checks overdue/);
  assert.match(summary, /2 (?:preventive maintenance checks )?open/);
  assert.equal(range.preventiveMaintenance?.openCount, 2);
});

test("a PM-only outage and a private skip leave no trace in partner flags", () => {
  for (const places of [[], [location("2D", "Delaware Park")]]) {
    const base = { ...dayModel(DAY), locations: places };
    for (const source of [
      activity([], "unavailable"),
      activity([obligation({ serviceDate: DAY, occurrenceKey: "pm:skip", ownerStatus: "SKIPPED" })]),
    ]) {
      const internal = { ...base, preventiveMaintenance: source };
      assert.deepEqual(presentPartnerReviewDay(presentOperationalReviewDay(internal)),
        presentPartnerReviewDay(presentOperationalReviewDay(base)));
      assert.deepEqual(presentPartnerReviewRange(pmRange([internal])), presentPartnerReviewRange(pmRange([base])));
    }
  }
});

test("a verified empty day renders the PM section exactly once", () => {
  const model = { ...dayModel(DAY, activity([])), locations: [] };
  const html = textOf(presentOperationalReviewDay(model));
  assert.equal(html.split(PREVENTIVE_MAINTENANCE_EMPTY).length - 1, 1);
});

test("a later year's outcome is unambiguous in Day and Range without moving the scheduled check", () => {
  const scheduled = "2025-12-14";
  const model = dayModel(scheduled, activity([obligation({
    serviceDate: scheduled, occurrenceKey: "pm:later", ownerStatus: "COMPLETED",
    outcomeAt: OUTCOME.toISOString(),
  })]));
  const day = presentOperationalReviewDay(model);
  const range = pmRange([model, dayModel("2025-12-15", activity([]))]);
  assert.match(textOf(day), /Completed Dec 15, 2026, 12:02 AM/);
  assert.equal(range.preventiveMaintenance?.rows[0]?.outcomeAtLabel, "Dec 15, 2026, 12:02 AM");
  assert.deepEqual(range.presentedDays.map((row) => row.preventiveMaintenance?.distinctCount), [1, 0]);
});

test("the facility clock decides which side of New Year a skip belongs to", () => {
  const scheduled = "2025-12-31";
  for (const [instant, expected] of [
    ["2026-01-01T07:59:00Z", "Dec 31, 11:59 PM"],
    ["2026-01-01T08:00:00Z", "Jan 1, 2026, 12:00 AM"],
  ] as const) {
    const model = dayModel(scheduled, activity([obligation({
      serviceDate: scheduled, occurrenceKey: "pm:year-end", ownerStatus: "SKIPPED",
      outcomeAt: instant, skipReason: "Out for service",
    })]));
    model.timezone = "America/Los_Angeles";
    const view = presentOperationalReviewDay(model);
    assert.equal(view.preventiveMaintenance?.rows[0]?.outcomeAtLabel, expected);
    assert.equal(view.preventiveMaintenance?.skippedCount, 1);
  }
});
