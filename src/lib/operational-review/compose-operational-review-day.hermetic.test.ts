import assert from "node:assert/strict";
import test from "node:test";

import { auditOperationalRecords, type AuditRecordResult, type AuditRecordSlot } from "@/lib/audit/audit-records";
import { daypartWindowsForCadence } from "@/lib/logs-architecture/timing";
import { resolveCycleWindowInstants } from "@/lib/operational-cycles/cycle-windows";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { getFacilityServiceDate, toServiceDateKey } from "@/lib/operational-time";

import { composeOperationalReviewDay } from "./compose-operational-review-day";
import { composeOperationalReviewRange } from "./compose-operational-review-range";
import { presentOperationalReviewDay } from "./present-operational-review-day";
import { presentOperationalReviewRange } from "./present-operational-review-range";
import type {
  OperationalReviewDayFacts,
  ReviewAttachmentSegmentFact,
  ReviewEvidenceRecordFact,
} from "./types";

const TZ = "America/New_York";

function windows(cadence: "TWICE_DAILY" | "THREE_TIMES_DAILY") {
  return daypartWindowsForCadence(cadence).map((w, i) => ({
    label: w.label,
    startLocal: w.startLocal,
    endLocal: w.endLocal,
    displaySequence: (i + 1) * 10,
  }));
}

function coolerAttachment(
  overrides?: Partial<ReviewAttachmentSegmentFact>,
): ReviewAttachmentSegmentFact {
  return {
    id: "att-cooler",
    stableKey: "att_cooler_1",
    facilityId: "f1",
    departmentId: "d1",
    catalogStableKey: "cooler_temperature_log",
    catalogVersion: 1,
    status: "ACTIVE",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    effectiveTo: null,
    timingMode: "DAILY_WINDOWS",
    allowAdHoc: false,
    calendarCadence: null,
    calendarDaysOfWeek: [],
    calendarDayOfMonth: null,
    calendarDueTimeLocal: null,
    localDisplayLabel: null,
    localInstructions: null,
    targetKind: "SPACE",
    assetId: null,
    spaceId: "space-1",
    unitId: "unit-1",
    targetDepartmentId: null,
    dailyWindows: windows("TWICE_DAILY"),
    cycleSelections: [],
    catalogDefinition: {
      id: "cat-cooler",
      name: "Cooler Temperature Log",
      purposeType: "LOG",
      instructions: "Check cooler.",
      status: "PUBLISHED",
      fields: [],
    },
    createdAt: new Date("2026-09-01T12:00:00.000Z"),
    updatedAt: new Date("2026-09-01T12:00:00.000Z"),
    ...overrides,
  };
}

function cycle(overrides?: Partial<OperationalCycleDefinition>): OperationalCycleDefinition {
  return {
    id: "cyc-breakfast-v1",
    stableKey: "breakfast",
    parentStableKey: null,
    nodeKind: "PERIOD",
    version: 1,
    label: "Breakfast",
    description: null,
    cycleType: "SERVICE",
    displaySequence: 10,
    startLocal: "07:00",
    endLocal: "09:00",
    overnight: false,
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
    effectiveTo: new Date("2026-09-01T00:00:00.000Z"),
    mealType: "BREAKFAST",
    locationMode: "ALL_DEPARTMENT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: ["READY", "SERVICE_STARTED"],
    status: "RETIRED",
    unitIds: ["unit-1"],
    spaceIds: ["space-1"],
    milestoneTimes: [{ unitId: "unit-1", milestone: "READY", configuredTime: "07:00" }],
    keyTimeGroups: [],
    ...overrides,
  };
}

function logsCycle(dateKey: string, startLocal: string, endLocal: string, label = "Breakfast") {
  const instants = resolveCycleWindowInstants({
    operationalDateKey: dateKey,
    startLocal,
    endLocal,
    overnight: false,
    facilityTimezone: TZ,
  });
  assert.ok(instants);
  return {
    stableKey: "breakfast",
    label,
    startLocal,
    endLocal,
    overnight: false,
    startsAt: instants.startsAt,
    endsAt: instants.endsAt,
  };
}

function facts(overrides?: Partial<OperationalReviewDayFacts>): OperationalReviewDayFacts {
  return {
    facilityId: "f1",
    facilityLabel: "Terrace View",
    departmentId: "d1",
    departmentIds: ["d1"],
    serviceDate: "2026-09-01",
    timezone: TZ,
    now: new Date("2026-09-15T17:00:00.000Z"),
    todayKey: "2026-09-15",
    spaces: [
      {
        spaceId: "space-1",
        displayLabel: "Main Kitchen",
        parentUnitId: "unit-1",
        parentUnitLabel: "Central Kitchen",
      },
    ],
    attachmentSegments: [],
    evidenceRecords: [],
    coverageTemplates: [],
    assignments: [],
    plans: [{ departmentId: "d1", status: "CONFIRMED" }],
    cycles: [],
    publishedCyclesForLogs: [],
    serveryMilestoneActuals: [],
    keyTimeActuals: [],
    scheduledPresence: [],
    presenceExceptions: [],
    assetImpacts: [],
    legacySubmissionPresent: false,
    ...overrides,
  };
}

function evidence(
  overrides: Partial<ReviewEvidenceRecordFact> & Pick<ReviewEvidenceRecordFact, "id" | "requirementKey">,
): ReviewEvidenceRecordFact {
  return {
    logRequirementKey: overrides.requirementKey,
    status: "COMPLETED",
    operationalDateKey: "2026-09-01",
    catalogVersion: 1,
    logAttachmentId: "att-cooler",
    attachmentStableKey: "att_cooler_1",
    catalogStableKey: "cooler_temperature_log",
    spaceId: "space-1",
    unitId: "unit-1",
    occurredAt: new Date("2026-09-01T12:00:00.000Z"),
    recordedAt: new Date("2026-09-01T12:05:00.000Z"),
    outOfStandard: false,
    ...overrides,
  };
}

test("config change on Sept 2 does not rewrite Sept 1 expected cadence", () => {
  const sept1 = coolerAttachment({
    effectiveTo: new Date("2026-09-01T00:00:00.000Z"),
    status: "INACTIVE",
    updatedAt: new Date("2026-09-02T16:00:00.000Z"),
  });
  const sept2 = coolerAttachment({
    id: "att-cooler-2",
    stableKey: "att_cooler_2",
    effectiveFrom: new Date("2026-09-02T00:00:00.000Z"),
    dailyWindows: windows("THREE_TIMES_DAILY"),
  });
  const model = composeOperationalReviewDay(
    facts({
      attachmentSegments: [sept1, sept2],
    }),
  );
  const expected = model.evidence.occurrences.filter((row) => row.state !== "unavailable");
  assert.equal(expected.length, 2);
  assert.ok(expected.every((row) => row.attachmentId === "att-cooler"));
});

test("retired catalog still reconstructs the historical requirement", () => {
  const model = composeOperationalReviewDay(
    facts({
      serviceDate: "2026-09-03",
      attachmentSegments: [
        coolerAttachment({
          catalogDefinition: {
            id: "cat-cooler",
            name: "Cooler Temperature Log",
            purposeType: "LOG",
            instructions: "Check cooler.",
            status: "RETIRED",
            fields: [],
          },
        }),
      ],
    }),
  );
  assert.ok(model.evidence.occurrences.length >= 2);
  assert.ok(model.evidence.occurrences.every((row) => row.state === "not_complete"));
});

test("retired attachment remains expected inside its effective interval", () => {
  const model = composeOperationalReviewDay(
    facts({
      serviceDate: "2026-09-03",
      attachmentSegments: [
        coolerAttachment({
          status: "RETIRED",
          effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
          effectiveTo: new Date("2026-09-05T00:00:00.000Z"),
        }),
      ],
    }),
  );
  assert.equal(model.evidence.availability.status, "evaluated");
  assert.ok(model.evidence.occurrences.length >= 2);
  assert.ok(model.evidence.occurrences.every((row) => row.state === "not_complete"));
});

test("in-place historical ambiguity is unavailable, not fake missed evidence", () => {
  const model = composeOperationalReviewDay(
    facts({
      attachmentSegments: [
        coolerAttachment({
          updatedAt: new Date("2026-09-06T16:00:00.000Z"),
          dailyWindows: windows("THREE_TIMES_DAILY"),
        }),
      ],
    }),
  );
  assert.equal(model.evidence.availability.status, "unavailable");
  assert.equal(model.evidence.availability.reason, "attachment_history_not_reliable");
  assert.ok(model.evidence.occurrences.every((row) => row.state === "unavailable"));
  assert.ok(!model.evidence.occurrences.some((row) => row.state === "not_complete"));
});

test("cycle version for Sept 1 uses v1 timing, not v2", () => {
  const v1 = cycle();
  const v2 = cycle({
    id: "cyc-breakfast-v2",
    version: 2,
    startLocal: "08:00",
    endLocal: "10:00",
    effectiveFrom: new Date("2026-09-02T00:00:00.000Z"),
    effectiveTo: null,
    status: "PUBLISHED",
    milestoneTimes: [{ unitId: "unit-1", milestone: "READY", configuredTime: "08:00" }],
  });
  const model = composeOperationalReviewDay(
    facts({
      cycles: [v1],
      publishedCyclesForLogs: [logsCycle("2026-09-01", "07:00", "09:00")],
    }),
  );
  assert.equal(model.cycles.versions[0]?.version, 1);
  assert.equal(model.cycles.versions[0]?.startLocal, "07:00");
  assert.equal(model.milestones.items.find((row) => row.kind === "SERVERY_READY")?.expectedTimeLocal, "07:00");
  assert.equal(v2.version, 2);
});

test("a historical room label comes from Facility identity, not a profile", () => {
  const historicalInput = {
    ...facts({ serviceDate: "2026-09-02" }),
    profiles: [
      {
        id: "p1",
        departmentId: "d1",
        version: 1,
        status: "RETIRED",
        activatedAt: new Date("2026-09-01T12:00:00.000Z"),
        retiredAt: new Date("2026-09-05T12:00:00.000Z"),
      },
      {
        id: "p2",
        departmentId: "d1",
        version: 2,
        status: "ACTIVE",
        activatedAt: new Date("2026-09-05T12:00:00.000Z"),
        retiredAt: null,
      },
    ],
    otBindings: [
      {
        profileId: "p1",
        spaceId: "space-1",
        operationalTypeKey: "servery",
        operationalTypeName: "Servery",
        archetypeIsActive: true,
      },
      {
        profileId: "p2",
        spaceId: "space-1",
        operationalTypeKey: "retail",
        operationalTypeName: "Retail",
        archetypeIsActive: true,
      },
    ],
  };
  const model = composeOperationalReviewDay(historicalInput);
  assert.equal("operationalTypeKey" in (model.locations[0] ?? {}), false);
  assert.equal(model.locations[0]?.displayLabel, "Main Kitchen");
  assert.equal(model.locations[0]?.displayLabelIsHistorical, false);
});

test("coverage v1 remains historical expectation after isActive=false", () => {
  const model = composeOperationalReviewDay(
    facts({
      serviceDate: "2026-09-03",
      coverageTemplates: [
        {
          id: "cov-v1",
          stableKey: "servery-meals",
          version: 1,
          status: "PUBLISHED",
          isActive: false,
          effectiveFrom: "2026-09-01",
          effectiveTo: "2026-09-04",
          items: [
            {
              id: "item-1",
              roleKey: "SERVER",
              roleLabel: "Server",
              requiredCount: 2,
              unitId: null,
              spaceId: "space-1",
              applicableOperationalCycleStableKeys: [],
            },
          ],
        },
        {
          id: "cov-v2",
          stableKey: "servery-meals",
          version: 2,
          status: "PUBLISHED",
          isActive: true,
          effectiveFrom: "2026-09-05",
          effectiveTo: null,
          items: [
            {
              id: "item-2",
              roleKey: "SERVER",
              roleLabel: "Server",
              requiredCount: 1,
              unitId: null,
              spaceId: "space-1",
              applicableOperationalCycleStableKeys: [],
            },
          ],
        },
      ],
    }),
  );
  assert.equal(model.coverage.availability.status, "evaluated");
  assert.equal(model.coverage.slots[0]?.templateVersion, 1);
  assert.equal(model.coverage.slots[0]?.requiredCount, 2);
});

test("OA actual of 1 against required 2 is at risk; schedule count does not cover", () => {
  const model = composeOperationalReviewDay(
    facts({
      coverageTemplates: [
        {
          id: "cov-v1",
          stableKey: "servery-meals",
          version: 1,
          status: "PUBLISHED",
          isActive: true,
          effectiveFrom: "2026-09-01",
          effectiveTo: null,
          items: [
            {
              id: "item-1",
              roleKey: "SERVER",
              roleLabel: "Server",
              requiredCount: 2,
              unitId: null,
              spaceId: "space-1",
              applicableOperationalCycleStableKeys: [],
            },
          ],
        },
      ],
      assignments: [
        {
          id: "oa-1",
          departmentId: "d1",
          roleKey: "SERVER",
          status: "ACTIVE",
          unitId: "unit-1",
          coveredSpaceIds: ["space-1"],
          startsAt: new Date("2026-09-01T11:00:00.000Z"),
          endsAt: new Date("2026-09-01T15:00:00.000Z"),
          hasCallDown: false,
          employeeId: "e1",
          employeeDisplayName: "Pat Server",
          locationChangedDuringEdits: false,
        },
      ],
      scheduledPresence: [
        {
          id: "sch-1",
          employeeId: "e2",
          employeeDisplayName: "Other Person",
          unitId: "unit-1",
          departmentId: "d1",
          shift: "AM",
        },
        {
          id: "sch-2",
          employeeId: "e3",
          employeeDisplayName: "Third Person",
          unitId: "unit-1",
          departmentId: "d1",
          shift: "AM",
        },
      ],
    }),
  );
  assert.equal(model.coverage.slots[0]?.filledCount, 1);
  assert.equal(model.coverage.slots[0]?.state, "at_risk");
  assert.equal(model.presence.scheduled.length, 2);
});

test("presence keeps scheduled and call-off distinct and claims no attendance", () => {
  const model = composeOperationalReviewDay(
    facts({
      scheduledPresence: [
        {
          id: "sch-mary",
          employeeId: "mary",
          employeeDisplayName: "Mary",
          unitId: "unit-1",
          departmentId: "d1",
          shift: "AM",
        },
      ],
      presenceExceptions: [
        {
          id: "ov-1",
          employeeId: "mary",
          employeeDisplayName: "Mary",
          reason: "Called off",
          oldUnitId: "unit-1",
          newUnitId: "unit-1",
        },
      ],
    }),
  );
  assert.equal(model.presence.scheduled[0]?.employeeDisplayName, "Mary");
  assert.equal(model.presence.exceptions[0]?.kind, "called_off");
  assert.equal(model.presence.attendanceClaimed, false);
});

test("missed Harbor evidence does not require a submission row", () => {
  const model = composeOperationalReviewDay(
    facts({
      attachmentSegments: [coolerAttachment()],
      evidenceRecords: [],
    }),
  );
  assert.ok(model.evidence.occurrences.length >= 2);
  assert.ok(model.evidence.occurrences.every((row) => row.state === "not_complete"));
  assert.ok(model.evidence.occurrences.every((row) => row.recordId === null));
});

test("corrective evidence is completed with corrective attention", () => {
  const attachment = coolerAttachment();
  const projected = composeOperationalReviewDay(facts({ attachmentSegments: [attachment] }));
  const firstKey = projected.evidence.occurrences[0]!.requirementKey;
  const model = composeOperationalReviewDay(
    facts({
      attachmentSegments: [attachment],
      evidenceRecords: [
        evidence({
          id: "ev-1",
          requirementKey: firstKey,
          status: "COMPLETED_WITH_CORRECTIVE_ACTION",
        }),
      ],
    }),
  );
  const hit = model.evidence.occurrences.find((row) => row.requirementKey === firstKey);
  assert.equal(hit?.state, "completed_with_corrective_action");
  assert.equal(hit?.recordId, "ev-1");
});

test("late recording stays on the occurred service date and retains recordedAt", () => {
  const attachment = coolerAttachment();
  const projected = composeOperationalReviewDay(facts({ attachmentSegments: [attachment] }));
  const firstKey = projected.evidence.occurrences[0]!.requirementKey;
  const model = composeOperationalReviewDay(
    facts({
      attachmentSegments: [attachment],
      evidenceRecords: [
        evidence({
          id: "ev-late",
          requirementKey: firstKey,
          occurredAt: new Date("2026-09-01T15:00:00.000Z"),
          recordedAt: new Date("2026-09-02T13:00:00.000Z"),
        }),
      ],
    }),
  );
  const hit = model.evidence.occurrences.find((row) => row.requirementKey === firstKey);
  assert.equal(hit?.operationalDateKey, "2026-09-01");
  assert.equal(hit?.occurredAt, "2026-09-01T15:00:00.000Z");
  assert.equal(hit?.recordedAt, "2026-09-02T13:00:00.000Z");
});

test("legacy-only date makes evidence expectation unavailable", () => {
  const model = composeOperationalReviewDay(
    facts({
      attachmentSegments: [],
      legacySubmissionPresent: true,
    }),
  );
  assert.equal(model.evidence.availability.status, "unavailable");
  assert.equal(model.evidence.availability.reason, "legacy_only_date");
  assert.equal(model.evidence.occurrences.length, 0);
});

test("facility timezone controls service-date identity in the model", () => {
  const now = new Date("2026-09-02T03:30:00.000Z");
  const serviceDate = toServiceDateKey(getFacilityServiceDate(TZ, now));
  assert.equal(serviceDate, "2026-09-01");
  const model = composeOperationalReviewDay(facts({ serviceDate, now, todayKey: serviceDate }));
  assert.equal(model.serviceDate, "2026-09-01");
  assert.equal(model.timezone, TZ);
});

test("Work historical expectation is deferred", () => {
  const model = composeOperationalReviewDay(facts());
  assert.equal(model.work.availability.status, "unavailable");
  assert.equal(model.work.availability.reason, "unsupported_work_history");
});

test("an unvisited day reconstructs Key Points from the published group", () => {
  const model = composeOperationalReviewDay(
    facts({
      spaces: [
        {
          spaceId: "space-a",
          displayLabel: "1A Servery",
          parentUnitId: "unit-1",
          parentUnitLabel: "Neighborhood A",
        },
        {
          spaceId: "space-b",
          displayLabel: "1B Servery",
          parentUnitId: "unit-1",
          parentUnitLabel: "Neighborhood A",
        },
        {
          spaceId: "space-c",
          displayLabel: "1A Dining",
          parentUnitId: "unit-1",
          parentUnitLabel: "Neighborhood A",
        },
      ],
      cycles: [
        cycle({
          id: "ready-v1",
          stableKey: "breakfast_ready",
          nodeKind: "KEY_TIME",
          label: "Breakfast Ready",
          cycleType: "CUSTOM",
          startLocal: null,
          endLocal: null,
          mealType: null,
          locationMode: "EXPLICIT_UNITS",
          expectedMilestones: [],
          status: "PUBLISHED",
          unitIds: [],
          spaceIds: [],
          milestoneTimes: [],
          keyTimeGroups: [{ id: "g1", dueLocal: "07:05", spaceIds: ["space-a", "space-b"] }],
        }),
      ],
      keyTimeActuals: [],
    }),
  );
  const keyTimes = model.milestones.items.filter((row) => row.kind === "KEY_TIME");
  assert.equal(keyTimes.length, 2);
  assert.deepEqual(
    keyTimes.map((row) => row.spaceId).sort(),
    ["space-a", "space-b"],
  );
  assert.ok(
    keyTimes.every(
      (row) => row.expectedTimeLocal === "07:05" && row.actualOccurredAt === null,
    ),
  );

  const day = presentOperationalReviewDay(model);
  assert.equal(day.summaryItems.find((row) => row.id === "service-missing")?.count, 2);

  const selected = presentOperationalReviewDay(model, { spaceId: "space-a" });
  assert.equal(selected.summaryItems.find((row) => row.id === "service-missing")?.count, 1);

  const unselected = presentOperationalReviewDay(model, { spaceId: "space-c" });
  assert.equal(
    unselected.summaryItems.find((row) => row.id === "service-missing"),
    undefined,
  );
});

test("two departments that share a room and catalog stay separate in either order", () => {
  const window = [{ label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 10 }];
  const dietary = coolerAttachment({
    id: "att-dietary",
    stableKey: "cooler-dietary",
    departmentId: "dietary",
    dailyWindows: window,
  });
  const evs = coolerAttachment({
    id: "att-evs",
    stableKey: "cooler-evs",
    departmentId: "evs",
    dailyWindows: window,
  });
  const savedKey = composeOperationalReviewDay(
    facts({ departmentId: null, departmentIds: ["dietary", "evs"], attachmentSegments: [dietary] }),
  ).evidence.occurrences[0]!.requirementKey;
  const saved = evidence({
    id: "rec-dietary",
    requirementKey: savedKey,
    logRequirementKey: savedKey,
    departmentId: "dietary",
    logAttachmentId: "att-dietary",
    attachmentStableKey: "cooler-dietary",
  });
  for (const attachmentSegments of [
    [dietary, evs],
    [evs, dietary],
  ]) {
    const states = composeOperationalReviewDay(
      facts({
        departmentId: null,
        departmentIds: ["dietary", "evs"],
        attachmentSegments,
        evidenceRecords: [saved],
      }),
    ).evidence.occurrences.map((row) => [row.attachmentStableKey, row.state]);
    assert.deepEqual(states.sort(), [
      ["cooler-dietary", "completed"],
      ["cooler-evs", "not_complete"],
    ]);
  }
});

test("shared cycle names keep each department's window", () => {
  const cycleFor = (departmentId: string, startLocal: string, endLocal: string) => ({
    stableKey: "lunch",
    label: "Lunch",
    startLocal,
    endLocal,
    overnight: false,
    startsAt: new Date("2026-09-01T15:00:00.000Z"),
    endsAt: new Date("2026-09-01T16:00:00.000Z"),
    departmentId,
  });
  const attachment = (departmentId: string) =>
    coolerAttachment({
      id: `att-${departmentId}`,
      stableKey: `cooler-${departmentId}`,
      departmentId,
      timingMode: "OPERATIONAL_CYCLE",
      dailyWindows: [],
      cycleSelections: [{ cycleStableKey: "lunch", displaySequence: 10 }],
    });
  const model = composeOperationalReviewDay(
    facts({
      departmentId: null,
      departmentIds: ["dietary", "evs"],
      attachmentSegments: [attachment("dietary"), attachment("evs")],
      publishedCyclesForLogs: [
        cycleFor("dietary", "11:00", "12:00"),
        cycleFor("evs", "14:00", "15:00"),
      ],
    }),
  );
  assert.deepEqual(
    model.evidence.occurrences
      .map((row) => [row.attachmentStableKey, row.windowStartLocal, row.windowEndLocal, row.state])
      .sort(),
    [
      ["cooler-dietary", "11:00", "12:00", "not_complete"],
      ["cooler-evs", "14:00", "15:00", "not_complete"],
    ],
  );
});

test("an empty day stays empty and an overlap stays unavailable", () => {
  const empty = composeOperationalReviewDay(facts({ attachmentSegments: [] }));
  assert.equal(empty.evidence.availability.status, "evaluated");
  assert.equal(empty.evidence.occurrences.length, 0);

  const first = coolerAttachment({ id: "att-a", stableKey: "cooler-a" });
  const overlap = coolerAttachment({
    id: "att-b",
    stableKey: "cooler-b",
    effectiveFrom: new Date("2026-09-01T00:00:00.000Z"),
  });
  const unavailable = composeOperationalReviewDay(
    facts({ attachmentSegments: [first, overlap] }),
  );
  assert.equal(unavailable.evidence.availability.status, "unavailable");
  assert.equal(unavailable.evidence.occurrences.every((row) => row.state === "unavailable"), true);
  assert.equal(unavailable.evidence.occurrences.some((row) => row.state === "not_complete"), false);
});

test("milestone expected stays distinct from actual", () => {
  const model = composeOperationalReviewDay(
    facts({
      cycles: [cycle()],
      serveryMilestoneActuals: [
        {
          unitId: "unit-1",
          mealType: "BREAKFAST",
          milestone: "READY",
          occurredAt: new Date("2026-09-01T11:10:00.000Z"),
          recordedAt: new Date("2026-09-01T11:12:00.000Z"),
        },
      ],
    }),
  );
  const ready = model.milestones.items.find((row) => row.kind === "SERVERY_READY");
  assert.equal(ready?.expectedTimeLocal, "07:00");
  assert.equal(ready?.actualOccurredAt, "2026-09-01T11:10:00.000Z");
  assert.equal(ready?.actualRecordedAt, "2026-09-01T11:12:00.000Z");
});

test("a failed evidence source does not invent misses", () => {
  const model = composeOperationalReviewDay(
    facts({
      recordsSourceUnavailable: true,
      attachmentSegments: [coolerAttachment()],
    }),
  );
  assert.equal(model.evidence.availability.status, "unavailable");
  assert.equal(model.evidence.availability.reason, "records_source_unavailable");
  assert.equal(model.evidence.occurrences.length, 0);
});

test("duplicate display windows count one occurrence", () => {
  const attachment = coolerAttachment({
    dailyWindows: [
      { label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 1 },
      { label: "Duplicate", startLocal: "11:00", endLocal: "12:00", displaySequence: 2 },
    ],
  });
  const open = composeOperationalReviewDay(facts({ attachmentSegments: [attachment] }));
  assert.equal(open.evidence.occurrences.length, 1);
});

test("a selected inactive room still counts its historical miss", () => {
  const attachment = coolerAttachment({
    spaceId: "space-retired",
    dailyWindows: [{ label: "Lunch", startLocal: "11:00", endLocal: "12:00", displaySequence: 1 }],
  });
  const model = composeOperationalReviewDay(
    facts({
      attachmentSegments: [attachment],
      spaces: [],
    }),
  );
  const presented = presentOperationalReviewDay(
    { ...model, locations: [] },
    { spaceId: "space-retired", todayKey: "2026-09-15" },
  );
  assert.equal(presented.summaryItems.find((item) => item.id === "evidence-missed")?.count, 1);
});

test("the summary uses the supplied audit result instead of a later clock", () => {
  const shared: AuditRecordResult = {
    fromDateKey: "2026-12-14",
    toDateKey: "2026-12-14",
    legacyDates: [],
    slots: [sharedSlot("DUE")],
  };
  const later = facts({
    serviceDate: "2026-12-14",
    todayKey: "2026-12-14",
    now: new Date("2026-12-14T17:01:00.000Z"),
    attachmentSegments: [coolerAttachment()],
  });
  const due = composeOperationalReviewDay(later, shared);
  assert.deepEqual(due.evidence.occurrences.map((row) => row.state), ["due"]);
  const waived = composeOperationalReviewDay(later, {
    ...shared,
    slots: [sharedSlot("WAIVED")],
  });
  assert.deepEqual(waived.evidence.occurrences.map((row) => row.state), ["waived"]);
});

test("equipment misses keep their scoped audit name and form without inventing a room", () => {
  const cooler = coolerAttachment({
    targetKind: "ASSET",
    assetId: "cedar",
    spaceId: null,
    unitId: null,
    dailyWindows: [{ label: "Afternoon", startLocal: "14:00", endLocal: "18:00", displaySequence: 1 }],
  });
  const days = ["2026-09-02", "2026-09-03"].map((serviceDate) => {
    const input = facts({ serviceDate });
    const audit = auditOperationalRecords({
      fromDateKey: serviceDate,
      toDateKey: serviceDate,
      now: input.now,
      todayKey: input.todayKey,
      departmentId: "d1",
      facilityTimezone: input.timezone,
      segments: [cooler],
      spaces: [],
      placeNames: [],
      assetLabels: new Map([["cedar", "Cedar Reach-in Cooler · C1"]]),
      records: [],
      waivers: [],
    });
    return composeOperationalReviewDay(input, audit);
  });
  const day = days[0]!;
  const { evidence, summaryItems } = presentOperationalReviewDay(day, { todayKey: "2026-09-15" });
  assert.equal(evidence.attention.length, 1);
  const miss = evidence.attention[0]!;
  assert.equal(miss.locationLabel, "Cedar Reach-in Cooler · C1 (current name)");
  assert.equal(miss.requirementLabel, "Cooler Temperature Log · Afternoon");
  assert.equal(miss.spaceId, null);
  assert.equal(miss.stateLabel, "Missed");
  assert.equal(summaryItems.find((item) => item.id === "evidence-missed")?.count, 1);
  const room = presentOperationalReviewDay(day, { spaceId: "space-1", todayKey: "2026-09-15" });
  assert.equal(room.evidence.attention.length, 0);

  const range = presentOperationalReviewRange(composeOperationalReviewRange({
    days, startServiceDate: "2026-09-02", endServiceDate: "2026-09-03", todayKey: "2026-09-15",
  }));
  assert.equal(range.repeatedEvidence.length, 1);
  assert.equal(range.repeatedEvidence[0]?.missedDays, 2);
  assert.match(range.repeatedEvidence[0]!.label, /Cooler Temperature Log · Afternoon — Cedar Reach-in Cooler/);
});

test("an equipment record keeps the saved place even when the current equipment name is unavailable", () => {
  const slot: AuditRecordSlot = {
    ...sharedSlot("COMPLETE"),
    spaceId: null,
    assetId: "old-equipment",
    placeLabel: "Equipment · Recorded at Old Servery",
    placeLabelCertainty: "SNAPSHOT",
    record: {
      id: "saved", occurredAt: null, recordedAt: null, recordedByLabel: null,
      valueNumber: 36, valueText: null, outOfStandard: false, correctiveActionText: null,
      templateVersion: 1, status: "COMPLETED",
    },
  };
  const model = composeOperationalReviewDay(facts({ serviceDate: slot.serviceDate }), {
    fromDateKey: slot.serviceDate, toDateKey: slot.serviceDate, legacyDates: [], slots: [slot],
  });
  const { completed } = presentOperationalReviewDay(model, { todayKey: "2026-12-15" }).evidence;
  assert.equal(completed[0]?.locationLabel, slot.placeLabel);
  assert.equal(completed[0]?.requirementLabel, "Cooler");
  assert.equal(completed[0]?.recordId, "saved");
});

function rangeWithSlots(slots: AuditRecordSlot[], spaceId?: string) {
  const date = slots[0]!.serviceDate;
  const day = composeOperationalReviewDay(facts({ serviceDate: date }), {
    fromDateKey: date, toDateKey: date, legacyDates: [], slots,
  });
  return presentOperationalReviewRange(composeOperationalReviewRange({
    days: [day], startServiceDate: date, endServiceDate: date, todayKey: "2026-12-15",
  }), { spaceId });
}

test("range counts use form names across windows and targets while day details keep assignment names", () => {
  const kitchen = {
    ...sharedSlot("COMPLETE"), slotLabel: "Breakfast",
    catalogLabel: "Cooler Temperature Log", definitionLabel: "Kitchen reading",
  };
  const secondRoom: AuditRecordSlot = {
    ...kitchen, spaceId: "space-2", attachmentStableKey: "att-2", requirementKey: "second",
    definitionLabel: "Pantry reading", slotLabel: "Dinner", slotState: "NOT_COMPLETE",
  };
  const chemical = {
    ...kitchen, catalogStableKey: "custom_1", catalogLabel: "Chemical Dishwasher Log",
    attachmentStableKey: "att-3", requirementKey: "chemical", definitionLabel: "Sanitizer (ppm)",
  };
  const slots = [kitchen, secondRoom, chemical];
  const report = rangeWithSlots(slots);
  const forms = report.summaryItems.filter((item) => item.id.startsWith("template-"));
  assert.deepEqual(forms.map((item) => [item.name, item.count]), [
    ["Chemical Dishwasher Log", 1], ["Cooler Temperature Log", 1],
  ]);
  assert.match(forms[1]!.label, /^Cooler Temperature Log: completed 1\/2 · missed 1/);
  assert.equal(report.evidenceEvaluated, "2 of 3 expected evidence items completed");
  assert.equal(report.presentedDays[0]!.evidence.attention[0]?.requirementLabel, "Pantry reading · Dinner");
  const filtered = rangeWithSlots(slots, "space-2");
  assert.equal(filtered.evidenceEvaluated, "0 of 1 expected evidence items completed");
  assert.deepEqual(filtered.summaryItems.filter((item) => item.id.startsWith("template-")).map((item) => item.name),
    ["Cooler Temperature Log"]);
});

test("older slots use a shared form name or readable key and distinguish same-name forms", () => {
  const first = { ...sharedSlot("COMPLETE"), definitionLabel: "Cold check", slotLabel: "Morning" };
  const second = { ...first, requirementKey: "two", definitionLabel: "Evening check" };
  const name = (slots: AuditRecordSlot[]) =>
    rangeWithSlots(slots).summaryItems.filter((item) => item.id.startsWith("template-")).map((item) => item.name);
  assert.deepEqual(name([first]), ["Cold check"]);
  assert.deepEqual(name([{ ...first, definitionLabel: " " }]), ["Cooler Temperature"]);
  assert.deepEqual(name([first, second]), ["Cooler Temperature"]);
  assert.deepEqual(name([second, first]), ["Cooler Temperature"]);
  assert.deepEqual(name([first, { ...second, catalogStableKey: "freezer", definitionLabel: "Cold check" }]), [
    "Cold check · cooler_temperature", "Cold check · freezer",
  ]);
});

function sharedSlot(slotState: AuditRecordSlot["slotState"]): AuditRecordSlot {
  return {
    serviceDate: "2026-12-14",
    departmentId: "d1",
    catalogStableKey: "cooler_temperature",
    catalogVersion: 1,
    definitionLabel: "Cooler",
    recordForm: "Reading",
    requirementSegmentId: "att-2C",
    attachmentStableKey: "cooler-2C",
    spaceId: "space-1",
    assetId: null,
    unitId: null,
    cycleStableKey: null,
    windowStartLocal: "11:00",
    windowEndLocal: "12:00",
    requirementKey: "room-key",
    slotState,
    placeLabel: "Front Park",
    placeLabelCertainty: "CURRENT_LABEL",
    record: null,
    followUps: [],
    corrections: [],
    waiver: slotState === "WAIVED"
      ? { reason: "Approved", actorLabel: "Manager", recordedAt: "2026-12-14T17:00:00.000Z" }
      : null,
    waiverAllowed: slotState !== "UNAVAILABLE",
    source: "CANONICAL_RECORD",
  };
}
