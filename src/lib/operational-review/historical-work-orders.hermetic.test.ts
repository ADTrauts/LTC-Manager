/**
 * TL-02F4 historical Work Orders. Synthetic clocks for the Front Park example.
 * These fixtures do not establish a facility incident.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { recordedWorkOrderEvents } from "@/lib/asset-operations/work-order-activity";
import { CanonicalRangeReview } from "@/app/(protected)/reports/canonical-range-review";
import { CanonicalReview } from "@/app/(protected)/reports/canonical-review";
import {
  presentPartnerReviewDay,
  presentPartnerReviewRange,
} from "@/lib/operational-review/load-partner-operational-review";
import {
  facilityServiceInterval,
  nextCivilDateKey,
  WORK_ORDER_ACTIVITY_EMPTY,
  WORK_ORDER_ACTIVITY_UNAVAILABLE,
} from "@/lib/operational-review/historical-work-orders";
import { composeOperationalReviewRange } from "./compose-operational-review-range";
import { projectWorkOrder } from "@/lib/timeline/project-work-order";

import {
  countOwnerWorkOrderActivity,
  presentOperationalReviewDay,
  workOrderActivityLabel,
} from "./present-operational-review-day";
import { presentOperationalReviewRange } from "./present-operational-review-range";
import type { OperationalReviewDayViewModel, ReviewWorkOrderEvent } from "./types";

const ZONE = "America/New_York";
const PRIOR = "2026-12-13";
const DAY = "2026-12-14";
const LATER = "2026-12-15";
const NOW = new Date("2026-12-16T17:08:00.000Z");
const REQUESTED = new Date("2026-12-14T04:55:00.000Z");
const DEADLINE = new Date("2026-12-14T04:58:00.000Z");
const CANCELLED = new Date("2026-12-14T05:02:00.000Z");
const REQUESTED_B = new Date("2026-12-14T15:00:00.000Z");
const COMPLETED_B = new Date("2026-12-14T17:14:00.000Z");

function location(spaceId: string, label: string) {
  return {
    spaceId,
    parentUnitId: "north",
    parentUnitLabel: "North",
    displayLabel: label,
    displayLabelIsHistorical: false as const,
  };
}

function model(serviceDate: string, events: ReviewWorkOrderEvent[]): OperationalReviewDayViewModel {
  return {
    facilityId: "f",
    facilityLabel: "Front Park",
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
    assets: {
      availability: { status: "evaluated", reason: null },
      impacts: serviceDate === DAY
        ? [{ issueId: "issue", spaceId: "2C", operationalImpact: "EQUIPMENT_UNAVAILABLE", observedAt: "2026-12-14T18:00:00.000Z" }]
        : [],
    },
    menu: { availability: { status: "evaluated", reason: null }, findings: [] },
    workOrders: {
      status: "evaluated",
      message: null,
      limitation: "Recorded activity only.",
      events,
    },
  };
}

function event(partial: Partial<ReviewWorkOrderEvent> & Pick<ReviewWorkOrderEvent, "id" | "repairId" | "kind" | "at" | "serviceDate">): ReviewWorkOrderEvent {
  return {
    occurrenceKey: `work-order:${partial.repairId}`,
    repairCode: `WO-${partial.repairId}`,
    title: `Service ${partial.repairId}`,
    spaceId: "2C",
    unitId: "north",
    ownerDetail: true,
    detail: null,
    pmOccurrenceId: null,
    attribution: null,
    ...partial,
  };
}

function repair(id: string, status: string, requestedAt: Date, completedAt: Date | null) {
  return { id, repairCode: `WO-${id}`, title: `Service ${id}`, status, requestedAt, completedAt, workPerformed: null };
}

test("a cancellation and a completion stay on their own clocks", () => {
  const cancelled = recordedWorkOrderEvents({
    repair: repair("CANCEL-2C", "CANCELLED", REQUESTED, CANCELLED),
    updates: [
      { id: "open", statusAfterUpdate: "OPEN", updatedAt: REQUESTED, updateText: "Work Order created", requesterVisible: true },
      { id: "close", statusAfterUpdate: "CANCELLED", updatedAt: CANCELLED, updateText: "Owner note", requesterVisible: false },
      { id: "later", statusAfterUpdate: "CANCELLED", updatedAt: new Date("2026-12-15T21:00:00.000Z"), updateText: "Edited title", requesterVisible: false },
    ],
  });
  assert.deepEqual(cancelled.map((row) => [row.activity, row.at.toISOString(), row.status]), [
    ["requested", REQUESTED.toISOString(), null],
    ["cancelled", CANCELLED.toISOString(), "CANCELLED"],
  ]);
  assert.equal(cancelled.some((row) => row.title.includes("completed")), false);

  const completed = recordedWorkOrderEvents({
    repair: { ...repair("DONE-2C", "COMPLETED", REQUESTED_B, COMPLETED_B), workPerformed: "Replaced the gasket" },
    updates: [
      { id: "closing", statusAfterUpdate: "COMPLETED", updatedAt: COMPLETED_B, updateText: "Work Order completed", requesterVisible: false },
      { id: "note", statusAfterUpdate: "COMPLETED", updatedAt: new Date("2026-12-15T21:00:00.000Z"), updateText: "Repeated note", requesterVisible: false },
    ],
  });
  assert.deepEqual(completed.map((row) => [row.activity, row.at.toISOString()]), [
    ["requested", REQUESTED_B.toISOString()],
    ["completed", COMPLETED_B.toISOString()],
  ]);
  assert.equal(recordedWorkOrderEvents({
    repair: repair("DONE-2C", "COMPLETED", REQUESTED_B, null),
  }).some((row) => row.activity === "completed"), false);
  assert.equal(recordedWorkOrderEvents({
    repair: repair("CANCEL-2C", "CANCELLED", REQUESTED, null),
  }).some((row) => row.activity === "cancelled"), false);
});

test("a missing close can still be an observation, and a later reopen stays", () => {
  const observed = recordedWorkOrderEvents({
    repair: repair("MISSING", "COMPLETED", REQUESTED_B, null),
    updates: [
      { id: "seen", statusAfterUpdate: "COMPLETED", updatedAt: COMPLETED_B, updateText: "Closed without a stamp", requesterVisible: true },
    ],
  });
  assert.deepEqual(observed.map((row) => [row.activity, row.historyKind, row.observation]), [
    ["requested", "WORK_ORDER_OPENED", false],
    ["status_observed", "WORK_ORDER_STATUS_CHANGED", true],
  ]);
  assert.equal(observed[1]?.title.includes("Work Order completed"), false);

  const reopened = recordedWorkOrderEvents({
    repair: repair("AGAIN", "IN_PROGRESS", REQUESTED_B, null),
    updates: [
      { id: "done", statusAfterUpdate: "COMPLETED", updatedAt: COMPLETED_B, updateText: "Finished", requesterVisible: false },
      { id: "back", statusAfterUpdate: "IN_PROGRESS", updatedAt: new Date("2026-12-14T18:00:00.000Z"), updateText: "Reopened", requesterVisible: true },
    ],
  });
  assert.equal(reopened.find((row) => row.id === "wo-update:back")?.title, "Work Order reopened — Service AGAIN");

  const tied = recordedWorkOrderEvents({
    repair: repair("TIE", "OPEN", REQUESTED_B, null),
    updates: [
      { id: "hold", statusAfterUpdate: "ON_HOLD", updatedAt: COMPLETED_B, updateText: "Parts", requesterVisible: false },
      { id: "vendor", statusAfterUpdate: "WAITING_ON_VENDOR", updatedAt: COMPLETED_B, updateText: "Vendor", requesterVisible: false },
    ],
  });
  assert.deepEqual(tied.map((row) => row.activity), ["requested"]);
});

test("hold and vendor wait are observations, and today's vendor is not an opening assignment", () => {
  const held = recordedWorkOrderEvents({
    repair: repair("HOLD", "ON_HOLD", REQUESTED_B, null),
    updates: [
      { id: "hold", statusAfterUpdate: "ON_HOLD", updatedAt: new Date("2026-12-14T16:00:00.000Z"), updateText: "Waiting on the part", requesterVisible: false },
      { id: "vendor", statusAfterUpdate: "WAITING_ON_VENDOR", updatedAt: new Date("2026-12-14T16:30:00.000Z"), updateText: "Called the vendor", requesterVisible: true },
    ],
  });
  assert.deepEqual(held.map((row) => [row.activity, row.status]), [
    ["requested", null],
    ["status_observed", "ON_HOLD"],
    ["status_observed", "WAITING_ON_VENDOR"],
  ]);
  assert.equal(held.some((row) => row.historyKind === "WORK_COMPLETED"), false);
});

test("future observations stay out, and a deadline does not date the request", () => {
  const future = recordedWorkOrderEvents({
    repair: repair("LATER", "CANCELLED", REQUESTED, CANCELLED),
    now: new Date("2026-12-14T04:56:00.000Z"),
  });
  assert.deepEqual(future.map((row) => row.activity), ["requested"]);
  const projected = projectWorkOrder({
    id: "CANCEL-2C",
    status: "CANCELLED",
    dueAt: DEADLINE,
    now: NOW,
    timeZone: ZONE,
    serviceDate: DAY,
    departmentId: "p",
    unitId: "north",
    spaceId: "2C",
    assetId: "cooler",
    assignedEmployeeId: null,
    label: "Service CANCEL-2C",
    mode: "historical",
    cancelledAt: CANCELLED,
  });
  assert.equal(projected.entry.identity.occurrenceKey, "work-order:CANCEL-2C");
  assert.equal(projected.entry.identity.serviceDate, PRIOR);
  assert.notEqual(projected.entry.identity.serviceDate, DAY);
  assert.equal(projected.entry.mode, "historical");
  assert.equal(projected.entry.executionOpen, false);
});

test("day and range totals count the repair once across the midnight boundary", () => {
  const cancelledRequest = event({
    id: "wo-open:CANCEL-2C", repairId: "CANCEL-2C", kind: "requested", at: REQUESTED.toISOString(), serviceDate: PRIOR,
  });
  const cancelledClose = event({
    id: "wo-cancel:CANCEL-2C", repairId: "CANCEL-2C", kind: "cancelled", at: CANCELLED.toISOString(), serviceDate: DAY,
  });
  const completedRequest = event({
    id: "wo-open:DONE-2C", repairId: "DONE-2C", kind: "requested", at: REQUESTED_B.toISOString(), serviceDate: DAY,
  });
  const completedClose = event({
    id: "wo-complete:DONE-2C", repairId: "DONE-2C", kind: "completed", at: COMPLETED_B.toISOString(), serviceDate: DAY,
  });
  const sibling = event({
    id: "wo-cancel:SIBLING-2D", repairId: "SIBLING-2D", kind: "cancelled", at: CANCELLED.toISOString(), serviceDate: DAY, spaceId: "2D",
  });
  const unitOnly = event({
    id: "wo-cancel:UNIT-ONLY", repairId: "UNIT-ONLY", kind: "cancelled", at: CANCELLED.toISOString(), serviceDate: DAY, spaceId: null,
  });
  const prior = presentOperationalReviewDay(model(PRIOR, [cancelledRequest]), { spaceId: "2C", todayKey: "2026-12-16" });
  const day = presentOperationalReviewDay(model(DAY, [cancelledClose, completedRequest, completedClose, sibling, unitOnly]), { spaceId: "2C", todayKey: "2026-12-16" });
  const moved = presentOperationalReviewDay(model(DAY, [cancelledClose, completedRequest, completedClose, sibling, unitOnly]), { spaceId: "2D", todayKey: "2026-12-16" });
  const all = presentOperationalReviewDay(model(DAY, [cancelledClose, completedRequest, completedClose, sibling, unitOnly]), { todayKey: "2026-12-16" });
  const quiet = presentOperationalReviewDay(model(LATER, []), { spaceId: "2C", todayKey: "2026-12-16" });
  assert.deepEqual(prior.workOrders?.rows.map((row) => row.occurrenceKey), ["work-order:CANCEL-2C"]);
  assert.equal(prior.workOrders?.rows.some((row) => row.kind === "cancelled"), false);
  assert.deepEqual(day.workOrders && countOwnerWorkOrderActivity(day.workOrders.rows), {
    distinctCount: 2, requestCount: 1, cancellationCount: 1, completionCount: 1,
  });
  assert.deepEqual(day.workOrders?.rows.map((row) => row.occurrenceKey), [
    "work-order:CANCEL-2C", "work-order:DONE-2C", "work-order:DONE-2C",
  ]);
  assert.deepEqual(moved.workOrders?.rows.map((row) => row.repairId), ["SIBLING-2D"]);
  assert.equal(moved.workOrders?.rows.some((row) => row.repairId === "CANCEL-2C"), false);
  assert.deepEqual(all.workOrders?.rows.map((row) => row.repairId).sort(), ["CANCEL-2C", "DONE-2C", "DONE-2C", "SIBLING-2D", "UNIT-ONLY"].sort());
  assert.equal(quiet.workOrders?.rows.length, 0);
  assert.equal(day.assets.rows[0]?.issueId, "issue");

  const range = presentOperationalReviewRange({
    facilityId: "f",
    facilityLabel: "Front Park",
    departmentId: "p",
    timezone: ZONE,
    startServiceDate: PRIOR,
    endServiceDate: DAY,
    dayCount: 2,
    todayKey: "2026-12-16",
    days: [
      model(PRIOR, [cancelledRequest]),
      model(DAY, [cancelledClose, completedRequest, completedClose]),
    ],
    totals: {
      evidenceExpected: 0, evidenceCompleted: 0, evidenceMissed: 0, evidenceOverdue: 0, evidenceWaived: 0,
      evidenceUpcoming: 0, evidenceNeedsReview: 0, evidenceCorrective: 0, evidenceUnavailableOccurrences: 0,
      evidenceUnavailableDays: 0, evidenceEvaluatedDays: 2, coverageExpectedSlots: 0, coverageCovered: 0,
      coverageAtRisk: 0, coverageUncovered: 0, coverageUnavailableSlots: 0, coverageUnavailableDays: 0,
      coverageEvaluatedDays: 2, serviceExpected: 0, serviceRecorded: 0, serviceNotRecorded: 0, serviceLate: 0,
      serviceUnavailableDays: 0, serviceEvaluatedDays: 2, assetImpacts: 1, assetImpactDays: 1,
      scheduledPresence: 0, presenceExceptions: 0, menuFindings: 0, menuEvaluatedDays: 2, menuUnavailableDays: 0,
    },
  }, { spaceId: "2C" });
  assert.equal(range.workOrders?.distinctCount, 2);
  assert.equal(range.workOrders?.requestCount, 2);
  assert.equal(range.workOrders?.cancellationCount, 1);
  assert.equal(range.workOrders?.completionCount, 1);
  assert.equal(range.summaryItems.find((item) => item.id === "work-orders")?.label, workOrderActivityLabel({
    distinctCount: 2, requestCount: 2, cancellationCount: 1, completionCount: 1,
  }));
  assert.equal(range.days.every((row) => new URL(row.href, "http://example.test").searchParams.get("spaceId") === "2C"), true);
  assert.equal(range.assets.impactCount, 1);
  const dailyDistinct = (range.presentedDays[0]?.workOrders?.distinctCount ?? 0) + (range.presentedDays[1]?.workOrders?.distinctCount ?? 0);
  assert.equal(dailyDistinct, 3);
  assert.notEqual(range.workOrders?.distinctCount, dailyDistinct);

  const requester = presentOperationalReviewDay(model(DAY, [
    { ...cancelledClose, ownerDetail: false, detail: null },
  ]), { spaceId: "2C", todayKey: "2026-12-16" });
  assert.equal(requester.workOrders?.rows[0]?.href, null);
  assert.equal(requester.workOrders?.rows[0]?.detail, null);
  assert.equal(requester.workOrders?.distinctCount, 0);
  const markup = renderToStaticMarkup(createElement(CanonicalReview, {
    presentation: requester, spaceId: "2C", todayKey: "2026-12-16",
  }));
  assert.equal(markup.includes("/repairs/CANCEL-2C"), false);
  assert.match(markup, /canceled/i);
  assert.match(markup, /12:02\s*AM/);
  assert.doesNotMatch(markup, /<(?:button|a)\b[^>]*>\s*(?:Start|Hold|Complete|Resume|Assign|Cancel) Work Order/i);

  const ownerMarkup = renderToStaticMarkup(createElement(CanonicalReview, {
    presentation: day, spaceId: "2C", todayKey: "2026-12-16",
  }));
  assert.match(ownerMarkup, /\/repairs\/DONE-2C/);
  assert.match(ownerMarkup, /12:14\s*PM/);
  assert.match(ownerMarkup, /WO-CANCEL-2C/);

  const emptyMarkup = renderToStaticMarkup(createElement(CanonicalReview, {
    presentation: quiet, spaceId: "2C", todayKey: "2026-12-16",
  }));
  assert.match(emptyMarkup, new RegExp(WORK_ORDER_ACTIVITY_EMPTY));
  const failed = presentOperationalReviewDay({
    ...model(DAY, []),
    workOrders: { status: "unavailable", message: WORK_ORDER_ACTIVITY_UNAVAILABLE, limitation: null, events: [] },
    assets: model(DAY, []).assets,
  }, { spaceId: "2C", todayKey: "2026-12-16" });
  const failedMarkup = renderToStaticMarkup(createElement(CanonicalReview, {
    presentation: failed, spaceId: "2C", todayKey: "2026-12-16",
  }));
  assert.match(failedMarkup, /Work Orders are unavailable/);
  assert.doesNotMatch(failedMarkup, /No Work Order activity/);
  assert.match(failedMarkup, /Equipment unavailable/);
  const rangeMarkup = renderToStaticMarkup(createElement(CanonicalRangeReview, {
    presentation: range, spaceId: "2C", start: PRIOR, end: DAY, todayKey: "2026-12-16",
  }));
  assert.match(rangeMarkup, /2 Work Orders with activity/);
  assert.match(rangeMarkup, /2 requested/);
});

test("facility midnights keep the 23-hour and 25-hour service days", () => {
  assert.equal(nextCivilDateKey("2026-12-31"), "2027-01-01");
  const spring = facilityServiceInterval(ZONE, "2026-03-08", "2026-03-08");
  const fall = facilityServiceInterval(ZONE, "2026-11-01", "2026-11-01");
  assert.equal(spring && (spring.end.getTime() - spring.start.getTime()) / 3600000, 23);
  assert.equal(fall && (fall.end.getTime() - fall.start.getTime()) / 3600000, 25);
  const exact = facilityServiceInterval(ZONE, PRIOR, PRIOR);
  assert.equal(exact && CANCELLED.getTime() < exact.end.getTime(), false);
  assert.equal(exact && REQUESTED.getTime() >= exact.start.getTime() && REQUESTED.getTime() < exact.end.getTime(), true);
  const west = facilityServiceInterval("America/Los_Angeles", DAY, DAY);
  assert.ok(west);
  assert.equal(COMPLETED_B.getTime() >= west.start.getTime() && COMPLETED_B.getTime() < west.end.getTime(), true);
});

test("a replacement keeps its own key when it shares a preventive occurrence", () => {
  const first = projectWorkOrder({
    id: "first", status: "CANCELLED", dueAt: null, now: NOW, timeZone: ZONE, departmentId: "p",
    unitId: "north", spaceId: "2C", assetId: null, assignedEmployeeId: null, label: "First",
    mode: "historical", pmOccurrenceId: "pm-1", cancelledAt: CANCELLED,
  });
  const next = projectWorkOrder({
    id: "next", status: "OPEN", dueAt: null, now: NOW, timeZone: ZONE, departmentId: "p",
    unitId: "north", spaceId: "2D", assetId: null, assignedEmployeeId: null, label: "Next",
    mode: "historical", pmOccurrenceId: "pm-1",
  });
  assert.deepEqual([first.entry.identity.occurrenceKey, next.entry.identity.occurrenceKey, first.pmOccurrenceId], [
    "work-order:first", "work-order:next", "pm-1",
  ]);
  assert.equal(first.entry.identity.placeId, "2C");
  assert.equal(projectWorkOrder({
    id: "unit", status: "OPEN", dueAt: null, now: NOW, timeZone: ZONE, departmentId: "p",
    unitId: "north", spaceId: null, assetId: "cooler", assignedEmployeeId: null, label: "Unit",
    mode: "historical",
  }).entry.identity.placeId, "north");
});

test("partner review drops Work Order rows, counts, and links", () => {
  const presented = presentOperationalReviewDay(model(DAY, [
    event({
      id: "wo-cancel:CANCEL-2C", repairId: "CANCEL-2C", kind: "cancelled",
      at: CANCELLED.toISOString(), serviceDate: DAY, detail: "Internal gasket note",
    }),
  ]), { spaceId: "2C", todayKey: "2026-12-16" });
  const partner = presentPartnerReviewDay(presented);
  assert.equal(partner.workOrders, null);
  assert.equal(partner.summaryItems.some((item) => item.id === "work-orders"), false);
  const markup = renderToStaticMarkup(createElement(CanonicalReview, {
    presentation: partner, spaceId: "2C", todayKey: "2026-12-16",
  }));
  assert.equal(markup.includes("/repairs/CANCEL-2C"), false);
  assert.equal(markup.includes("Internal gasket note"), false);
  assert.equal(markup.includes("WO-CANCEL-2C"), false);
  const range = presentOperationalReviewRange({
    facilityId: "f",
    facilityLabel: "Front Park",
    departmentId: "p",
    timezone: ZONE,
    startServiceDate: DAY,
    endServiceDate: DAY,
    dayCount: 1,
    todayKey: "2026-12-16",
    days: [model(DAY, [
      event({
        id: "wo-cancel:CANCEL-2C", repairId: "CANCEL-2C", kind: "cancelled",
        at: CANCELLED.toISOString(), serviceDate: DAY,
      }),
    ])],
    totals: {
      evidenceExpected: 0, evidenceCompleted: 0, evidenceMissed: 0, evidenceOverdue: 0, evidenceWaived: 0,
      evidenceUpcoming: 0, evidenceNeedsReview: 0, evidenceCorrective: 0, evidenceUnavailableOccurrences: 0,
      evidenceUnavailableDays: 0, evidenceEvaluatedDays: 1, coverageExpectedSlots: 0, coverageCovered: 0,
      coverageAtRisk: 0, coverageUncovered: 0, coverageUnavailableSlots: 0, coverageUnavailableDays: 0,
      coverageEvaluatedDays: 1, serviceExpected: 0, serviceRecorded: 0, serviceNotRecorded: 0, serviceLate: 0,
      serviceUnavailableDays: 0, serviceEvaluatedDays: 1, assetImpacts: 0, assetImpactDays: 0,
      scheduledPresence: 0, presenceExceptions: 0, menuFindings: 0, menuEvaluatedDays: 1, menuUnavailableDays: 0,
    },
  }, { spaceId: "2C" });
  const partnerRange = presentPartnerReviewRange(range);
  assert.equal(partnerRange.workOrders, null);
  assert.equal(partnerRange.presentedDays.every((day) => day.workOrders == null), true);
  assert.equal(partnerRange.summaryItems.some((item) => item.id === "work-orders"), false);
});

function singleWorkOrderDay() {
  const day = model(DAY, [
    event({
      id: "closed", repairId: "A", kind: "completed", at: COMPLETED_B.toISOString(), serviceDate: DAY,
    }),
  ]);
  day.assets.impacts = [];
  return day;
}

function singleDayRange(day: OperationalReviewDayViewModel) {
  return presentOperationalReviewRange(composeOperationalReviewRange({
    days: [day], startServiceDate: DAY, endServiceDate: DAY, todayKey: "2026-12-16",
  }));
}

test("an assigned or held repair returning to Open is activity, not a second request", () => {
  for (const prior of ["ON_HOLD", "ASSIGNED"]) {
    const events = recordedWorkOrderEvents({
      repair: repair("back", "OPEN", REQUESTED, null),
      updates: [
        { id: "initial", statusAfterUpdate: "OPEN", updatedAt: REQUESTED },
        { id: "previous", statusAfterUpdate: prior, updatedAt: DEADLINE },
        { id: "returned", statusAfterUpdate: "OPEN", updatedAt: REQUESTED_B },
        { id: "note", statusAfterUpdate: "OPEN", updatedAt: COMPLETED_B },
      ],
    });
    assert.equal(events.filter((row) => row.activity === "requested").length, 1);
    assert.deepEqual(events.filter((row) => row.status === "OPEN").map((row) => row.at), [REQUESTED_B]);
  }
});

test("one legacy restart does not label subsequent progress as another reopening", () => {
  const events = recordedWorkOrderEvents({
    repair: repair("restart", "IN_PROGRESS", REQUESTED, null),
    updates: ["COMPLETED", "OPEN", "ASSIGNED", "IN_PROGRESS"].map((statusAfterUpdate, index) => ({
      id: String(index), statusAfterUpdate, updatedAt: new Date(REQUESTED_B.getTime() + index * 60_000),
    })),
  });
  assert.equal(events.filter((row) => row.title.includes("reopened")).length, 1);
  assert.equal(events.filter((row) => row.observation).length, 4);
});

test("a matching terminal snapshot just before local midnight cannot create a second day of activity", () => {
  for (const status of ["CANCELLED", "COMPLETED"]) {
    const stamp = new Date("2026-12-15T05:00:00.002Z");
    const events = recordedWorkOrderEvents({
      repair: repair("boundary", status, REQUESTED, stamp),
      updates: [{ id: "copy", statusAfterUpdate: status, updatedAt: new Date(stamp.getTime() - 4) }],
    });
    assert.deepEqual(events.map((row) => row.at), [REQUESTED, stamp]);
  }
});

test("a selected room absent from the verified department set cannot expose repair details", () => {
  const day = singleWorkOrderDay();
  day.locations = [location("2D", "Delaware Park")];
  const presented = presentOperationalReviewDay(day, { spaceId: "2C" });
  assert.deepEqual(presented.workOrders?.rows, []);
  assert.equal(presented.workOrders?.distinctCount, 0);
});

test("Day and Range preserve the recorded status even if the note does not name it", () => {
  const day = singleWorkOrderDay();
  Object.assign(day.workOrders!.events[0]!, {
    kind: "status_observed", observedStatus: "ON_HOLD", detail: "Part expected Friday",
  });
  const range = singleDayRange(day);
  assert.match(range.presentedDays[0]!.workOrders!.rows[0]!.kindLabel, /on hold/i);
  assert.equal(range.workOrders?.completionCount, 0);
  const html = renderToStaticMarkup(createElement(CanonicalRangeReview, {
    presentation: range, spaceId: "2C", start: DAY, end: DAY, todayKey: "2026-12-16",
  }));
  assert.match(html, /on hold/i);
});

test("a scoped conflict warns while a neighboring room stays evaluated", () => {
  const day = model(DAY, []);
  Object.assign(day.workOrders!, { conflicts: [{ serviceDate: DAY, spaceId: "2C" }] });
  assert.equal(presentOperationalReviewDay(day, { spaceId: "2C" }).workOrders?.status, "unavailable");
  assert.equal(presentOperationalReviewDay(day, { spaceId: "2D" }).workOrders?.status, "evaluated");
  assert.equal(singleDayRange(day).workOrders?.status, "unavailable");
});

test("a routine Work Order contributes to the total without becoming an exception", () => {
  const range = singleDayRange(singleWorkOrderDay());
  assert.equal(range.workOrders?.completionCount, 1);
  assert.equal(range.days[0]?.quiet, true);
  assert.deepEqual(range.days[0]?.exceptionLabels, []);
  assert.equal(range.quiet, true);
  const empty = model(PRIOR, []);
  empty.locations = [];
  assert.equal(presentOperationalReviewDay(empty).empty, true);
});

test("partner range labels include unrelated impacts and exclude repair counts and warnings", () => {
  const day = singleWorkOrderDay();
  day.assets.impacts = model(DAY, []).assets.impacts;
  day.workOrders!.status = "unavailable";
  day.workOrders!.message = "Work Order activity is incomplete.";
  const range = presentPartnerReviewRange(singleDayRange(day));
  assert.match(JSON.stringify(range.days), /asset operational impact/i);
  assert.doesNotMatch(JSON.stringify([range.days, range.correctiveDays]), /work orders?/i);
  const html = renderToStaticMarkup(createElement(CanonicalRangeReview, {
    presentation: range, spaceId: "2C", start: DAY, end: DAY, todayKey: "2026-12-16",
  }));
  assert.doesNotMatch(html, /work orders?/i);
});

test("a recorded Work Order room outside the current list stays distinct from an unassigned place", () => {
  const day = singleWorkOrderDay();
  day.locations = [location("2D", "Delaware Park")];
  for (const view of [presentOperationalReviewDay(day), singleDayRange(day).presentedDays[0]!]) {
    const row = view.workOrders!.rows[0]!;
    assert.equal(row.spaceId, "2C");
    assert.equal(row.locationLabel, "Recorded location unavailable");
  }
  assert.deepEqual(presentOperationalReviewDay(day, { spaceId: "2C" }).workOrders?.rows, []);
});

test("a status on a note written after the verified close cannot prove another reopening", () => {
  for (const end of ["COMPLETED", "CANCELLED"]) {
    for (const status of ["IN_PROGRESS", "OPEN", "ASSIGNED"]) {
      const savedAt = new Date(COMPLETED_B.getTime() + 15);
      const events = recordedWorkOrderEvents({
        repair: repair("overlap", end, REQUESTED_B, COMPLETED_B),
        updates: [
          { id: "close", statusAfterUpdate: end, updatedAt: COMPLETED_B },
          { id: "note", statusAfterUpdate: status, updatedAt: savedAt, updateText: "Thermostat check" },
        ],
      });
      const note = events.find((event) => event.id === "wo-update:note");
      assert.ok(note);
      assert.equal(note.activity, "status_observed");
      assert.equal(note.status, status);
      assert.equal(note.at, savedAt);
      assert.equal(note.detail, "Thermostat check");
      assert.match(note.title, /^Work Order status observed/);
      assert.deepEqual(events.filter((event) => !event.observation).map((event) => event.at), [REQUESTED_B, COMPLETED_B]);
    }
  }
});

test("a genuine restart before the final close stays visible beside a later note", () => {
  const events = recordedWorkOrderEvents({
    repair: repair("twice", "COMPLETED", REQUESTED, COMPLETED_B),
    updates: [
      { id: "first", statusAfterUpdate: "COMPLETED", updatedAt: DEADLINE },
      { id: "return", statusAfterUpdate: "IN_PROGRESS", updatedAt: REQUESTED_B },
      { id: "final", statusAfterUpdate: "COMPLETED", updatedAt: COMPLETED_B },
      { id: "late", statusAfterUpdate: "IN_PROGRESS", updatedAt: new Date(COMPLETED_B.getTime() + 38) },
    ],
  });
  assert.deepEqual(events.filter((event) => event.title.includes("reopened")).map((event) => event.id), ["wo-update:return"]);
  assert.ok(events.some((event) => event.id === "wo-update:late" && event.observation));
});
