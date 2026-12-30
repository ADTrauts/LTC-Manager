import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { compactDaySummary, unavailableSummary } from "./manager-calendar-grid";

describe("manager Calendar compact summaries", () => {
  it("keeps unavailable summaries free of hours, observances and staffing", () => {
    const summary = unavailableSummary("2027-01-09", "SPACE:counter");
    assert.deepEqual(summary, { date: "2027-01-09", placeId: "SPACE:counter", status: "unavailable" });
    assert.equal("services" in summary, false);
    assert.equal("observances" in summary, false);
  });

  it("projects ordinary hours without Coverage counts", () => {
    const summary = compactDaySummary({
      scope: {
        facilityId: "facility-a",
        departmentId: "dietary-a",
        departmentName: "Food and Nutrition",
        operatingModel: "FACILITY_OPERATED",
        timezone: "America/New_York",
        serviceDate: "2027-01-08",
        minDate: "2027-01-07",
        rhythmPeriodIds: [null],
        places: [
          { id: "retail", kind: "UNIT", label: "Retail", unitId: "retail" },
          { id: "counter", kind: "SPACE", label: "Retail counter", unitId: "retail" },
        ],
        observances: [],
        operatorPeriodId: null,
        facilityOrganizationId: "home",
        operatorPeriods: [],
        asOf: new Date("2027-01-07T04:59:59.000Z"),
      },
      selected: { id: "counter", kind: "SPACE", label: "Retail counter", unitId: "retail" },
      date: "2027-01-09",
      observances: [],
      activations: [],
      definitions: [{
        id: "short-r2", stableKey: "retail-short", version: 2, label: "Holiday retail",
        description: null, cycleType: "SERVICE", nodeKind: "PERIOD", parentStableKey: null,
        displaySequence: 2, startLocal: "11:00", endLocal: "13:00", overnight: false,
        applicableDaysOfWeek: [6], effectiveFrom: new Date("2026-03-01T00:00:00.000Z"), effectiveTo: null,
        mealType: null, locationMode: "EXPLICIT_UNITS", locationInheritFromParent: false,
        expectedMilestones: [], status: "PUBLISHED", occurrenceTracking: "NONE", keyPointGrain: "LOCATION",
        unitIds: [], spaceIds: ["counter"], milestoneTimes: [], keyTimeGroups: [],
      }],
    });
    assert.equal(summary.status, "ready");
    assert.equal(summary.services?.[0]?.clock.startsWith("11"), true);
    assert.equal(JSON.stringify(summary).includes("Cook"), false);
  });
});
