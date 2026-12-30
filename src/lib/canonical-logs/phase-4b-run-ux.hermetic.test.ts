import { attentionFromRecords } from "@/lib/dashboard/attention-mappers/records";
import assert from "node:assert/strict";
import test from "node:test";

import type { FacilitySession } from "@/lib/auth";
import { scopeRunRecordLinks } from "./load-run-requirements";
import { presentHistoryTable } from "./history-presentation";

import {
  deriveWindowProductState,
  mapEvidenceStateToProductState,
  productStateLabel,
} from "@/lib/logs-architecture/due-state";
import { daypartWindowsForCadence } from "@/lib/logs-architecture/timing";
import { resolveLogRequirementsForAttachment } from "./resolve-log-requirements";
import {
  formatRunTimingContext,
  groupRunLogRequirements,
  presentRunLogRequirement,
  type RunLogRequirementView,
} from "./run-presentation";

function coolerAttachment() {
  const windows = daypartWindowsForCadence("TWICE_DAILY");
  return {
    id: "att1",
    stableKey: "att_cooler_1",
    facilityId: "f1",
    departmentId: "d1",
    catalogStableKey: "cooler_temperature_log",
    catalogVersion: 1,
    status: "ACTIVE" as const,
    effectiveFrom: new Date("2026-09-13T00:00:00.000Z"),
    effectiveTo: null,
    timingMode: "DAILY_WINDOWS" as const,
    allowAdHoc: false,
    calendarCadence: null,
    calendarDaysOfWeek: [] as number[],
    calendarDayOfMonth: null,
    calendarDueTimeLocal: null,
    localDisplayLabel: "Walk-In #2 Temperature",
    localInstructions: "Probe beside unit.",
    targetKind: "ASSET" as const,
    assetId: "cooler-1",
    spaceId: null,
    unitId: null,
    targetDepartmentId: null,
    operationalTypeKey: null,
    dailyWindows: windows.map((w, i) => ({
      label: w.label,
      startLocal: w.startLocal,
      endLocal: w.endLocal,
      displaySequence: (i + 1) * 10,
    })),
    cycleSelections: [] as Array<{ cycleStableKey: string; displaySequence: number }>,
    catalogDefinition: {
      id: "cat1",
      name: "Cooler Temperature Log",
      purposeType: "LOG" as const,
      instructions: "Check cooler.",
      status: "PUBLISHED" as const,
      fields: [
        {
          fieldKey: "cooler_temperature",
          label: "Cooler temperature",
          fieldType: "TEMPERATURE" as const,
          isRequired: true,
          displaySequence: 10,
          helpText: null,
          unitLabel: "°F",
          minNumber: 33,
          maxNumber: 41,
          allowedSelections: [] as string[],
          correctiveActionTrigger: true,
          correctiveActionRequired: true,
        },
      ],
    },
  };
}

test("product states use staff language — NOT_CONFIRMED → Overdue", () => {
  assert.equal(productStateLabel("DUE"), "Due");
  assert.equal(mapEvidenceStateToProductState("NOT_CONFIRMED").productState, "OVERDUE");
  assert.equal(
    mapEvidenceStateToProductState("COMPLETED_WITH_CORRECTIVE_ACTION").productState,
    "COMPLETED_WITH_EXCEPTION",
  );
  assert.equal(mapEvidenceStateToProductState("NEEDS_REVIEW").productState, "COMPLETED_WITH_EXCEPTION");
});

test("cooler morning/afternoon requirements are independent; MealType absent", () => {
  const morningDuring = new Date("2026-09-13T12:00:00.000Z"); // ~8am ET
  const reqs = resolveLogRequirementsForAttachment({
    attachment: coolerAttachment(),
    operationalDateKey: "2026-09-13",
    now: morningDuring,
    facilityTimezone: "America/New_York",
    publishedCycles: [],
    existingRecords: [],
  });
  assert.equal(reqs.length, 2);
  assert.ok(reqs.every((r) => r.cycleLabel === "Morning" || r.cycleLabel === "Afternoon"));
  assert.ok(reqs.every((r) => !JSON.stringify(r).includes("MealType")));

  const morning = reqs.find((r) => r.cycleLabel === "Morning")!;
  const afternoon = reqs.find((r) => r.cycleLabel === "Afternoon")!;
  assert.ok(["DUE", "UPCOMING", "OVERDUE"].includes(morning.productState));
  assert.notEqual(morning.requirementKey, afternoon.requirementKey);

  const afterMorningDone = resolveLogRequirementsForAttachment({
    attachment: coolerAttachment(),
    operationalDateKey: "2026-09-13",
    now: morningDuring,
    facilityTimezone: "America/New_York",
    publishedCycles: [],
    existingRecords: [
      {
        id: "rec1",
        requirementKey: morning.requirementKey,
        logRequirementKey: morning.requirementKey,
        status: "COMPLETED",
      },
    ],
  });
  const morningDone = afterMorningDone.find((r) => r.cycleLabel === "Morning")!;
  const afternoonStill = afterMorningDone.find((r) => r.cycleLabel === "Afternoon")!;
  assert.equal(morningDone.productState, "COMPLETED");
  assert.notEqual(afternoonStill.productState, "COMPLETED");
});

test("dishwasher cycle requirements use cycle labels not MealType", () => {
  const cycles = [
    {
      stableKey: "breakfast",
      label: "Breakfast",
      startLocal: "06:00",
      endLocal: "10:00",
      overnight: false,
      startsAt: new Date("2026-09-13T10:00:00.000Z"),
      endsAt: new Date("2026-09-13T14:00:00.000Z"),
    },
    {
      stableKey: "lunch",
      label: "Lunch",
      startLocal: "11:00",
      endLocal: "14:00",
      overnight: false,
      startsAt: new Date("2026-09-13T15:00:00.000Z"),
      endsAt: new Date("2026-09-13T18:00:00.000Z"),
    },
    {
      stableKey: "dinner",
      label: "Dinner",
      startLocal: "16:00",
      endLocal: "20:00",
      overnight: false,
      startsAt: new Date("2026-09-13T20:00:00.000Z"),
      endsAt: new Date("2026-09-14T00:00:00.000Z"),
    },
  ];

  const attachment = {
    ...coolerAttachment(),
    timingMode: "OPERATIONAL_CYCLE" as const,
    dailyWindows: [],
    cycleSelections: cycles.map((c, i) => ({
      cycleStableKey: c.stableKey,
      displaySequence: (i + 1) * 10,
    })),
    catalogDefinition: {
      ...coolerAttachment().catalogDefinition,
      name: "Low-Temperature Chemical Dishwasher Log",
    },
    localDisplayLabel: null,
  };

  const reqs = resolveLogRequirementsForAttachment({
    attachment,
    operationalDateKey: "2026-09-13",
    now: new Date("2026-09-13T12:00:00.000Z"),
    facilityTimezone: "America/New_York",
    publishedCycles: cycles,
    existingRecords: [],
  });
  assert.equal(reqs.length, 3);
  assert.deepEqual(
    reqs.map((r) => r.cycleLabel).sort(),
    ["Breakfast", "Dinner", "Lunch"],
  );
  assert.ok(!JSON.stringify(reqs).includes("MealType"));
  assert.ok(!JSON.stringify(reqs).includes("BREAKFAST"));
});

test("missing published cycle yields Needs setup — no silent remap", () => {
  const attachment = {
    ...coolerAttachment(),
    timingMode: "OPERATIONAL_CYCLE" as const,
    dailyWindows: [],
    cycleSelections: [{ cycleStableKey: "ghost", displaySequence: 10 }],
  };
  const reqs = resolveLogRequirementsForAttachment({
    attachment,
    operationalDateKey: "2026-09-13",
    now: new Date("2026-09-13T12:00:00.000Z"),
    facilityTimezone: "UTC",
    publishedCycles: [],
    existingRecords: [],
  });
  assert.equal(reqs[0]!.productState, "NEEDS_SETUP");
});

test("RUN card presentation prefers local label and Due copy", () => {
  const reqs = resolveLogRequirementsForAttachment({
    attachment: coolerAttachment(),
    operationalDateKey: "2026-09-13",
    now: new Date("2026-09-13T12:00:00.000Z"),
    facilityTimezone: "America/New_York",
    publishedCycles: [],
    existingRecords: [],
  });
  const morning = reqs.find((r) => r.cycleLabel === "Morning")!;
  // Force due for presentation check
  const dueReq = {
    ...morning,
    productState: "DUE" as const,
    productStateLabel: "Due",
  };
  const view = presentRunLogRequirement({
    requirement: dueReq,
    catalogDefinitionName: "Cooler Temperature Log",
    localDisplayLabel: "Walk-In #2 Temperature",
    localInstructions: "Probe beside unit.",
    catalogInstructions: "Check cooler.",
    targetLabel: "Naval Park → Reach-In Cooler #1",
    isManager: true,
  });
  assert.equal(view.displayName, "Walk-In #2 Temperature");
  assert.equal(view.catalogDefinitionName, "Cooler Temperature Log");
  assert.equal(view.stateLabel, "Due now");
  assert.equal(view.primaryActionLabel, "Record temperature");
  assert.match(view.timingContextLabel, /Morning/);
  assert.doesNotMatch(view.timingContextLabel, /DAILY_WINDOWS|MealType/);
});

test("grouping orders Overdue / Due now / Upcoming / Needs review / Recent completion", () => {
  const base: Omit<RunLogRequirementView, "productState" | "stateLabel" | "requirementKey"> = {
    attachmentId: "a",
    departmentId: "d",
    operationalDateKey: "2026-09-13",
    displayName: "Log",
    catalogDefinitionName: "Log",
    purposeType: "LOG",
    targetLabel: "Target",
    timingContextLabel: "Morning",
    emphasis: "quiet",
    needsSupervisorReview: false,
    primaryActionLabel: null,
    openHref: null,
    viewRecordHref: null,
    buildSettingsHref: null,
    localInstructions: null,
    catalogInstructions: null,
    showLocalInstructionsOnCard: false,
    cycleStableKey: null,
    cycleLabel: "Morning",
    windowStartLocal: null,
    windowEndLocal: null,
    windowStartsAt: null,
    windowEndsAt: null,
    recordId: null,
    fields: [],
    rules: [], sections: [], repeatingGroups: [], calculations: [],
    passingScore: null, criticalFailureForcesFailure: false,
    isAdHoc: false,
  };
  const items: RunLogRequirementView[] = [
    { ...base, requirementKey: "u", productState: "UPCOMING", stateLabel: "Upcoming" },
    { ...base, requirementKey: "c", productState: "COMPLETED", stateLabel: "Completed" },
    { ...base, requirementKey: "o", productState: "OVERDUE", stateLabel: "Overdue", emphasis: "strong" },
    { ...base, requirementKey: "d", productState: "DUE", stateLabel: "Due", emphasis: "strong" },
    {
      ...base,
      requirementKey: "r",
      needsSupervisorReview: true,
      productState: "COMPLETED_WITH_EXCEPTION",
      stateLabel: "Completed with exception",
      emphasis: "exception",
    },
  ];
  items.push({ ...items[4]!, requirementKey: "with-action", needsSupervisorReview: false });
  const groups = groupRunLogRequirements(items, []);
  assert.deepEqual(groups.find(g => g.id === "needs_review")?.items.map(i => i.requirementKey), ["r"]);
  assert.deepEqual(groups.find(g => g.id === "completed")?.items.map(i => i.requirementKey), ["c", "with-action"]);
  assert.deepEqual(
    groups.map((g) => g.id),
    ["overdue", "due", "upcoming", "needs_review", "completed"],
  );
  assert.equal(groups.find((g) => g.id === "completed")?.label, "Recent completion");
  assert.equal(groups.find((g) => g.id === "needs_review")?.label, "Needs review");
});

test("window progression Upcoming → Due → Overdue", () => {
  const start = new Date("2026-09-13T10:00:00.000Z");
  const end = new Date("2026-09-13T14:00:00.000Z");
  assert.equal(
    deriveWindowProductState({
      now: new Date("2026-09-13T09:00:00.000Z"),
      windowStartsAt: start,
      windowEndsAt: end,
      isAdHoc: false,
    }),
    "UPCOMING",
  );
  assert.equal(
    deriveWindowProductState({
      now: new Date("2026-09-13T12:00:00.000Z"),
      windowStartsAt: start,
      windowEndsAt: end,
      isAdHoc: false,
    }),
    "DUE",
  );
  assert.equal(
    deriveWindowProductState({
      now: new Date("2026-09-13T15:00:00.000Z"),
      windowStartsAt: start,
      windowEndsAt: end,
      isAdHoc: false,
    }),
    "OVERDUE",
  );
});

test("timing context formatting stays product-facing", () => {
  assert.equal(formatRunTimingContext({ cycleLabel: "Breakfast", windowStartLocal: null, windowEndLocal: null }), "Breakfast");
  assert.match(
    formatRunTimingContext({
      cycleLabel: null,
      windowLabel: "Morning",
      windowStartLocal: "05:00",
      windowEndLocal: "11:00",
    }),
    /Morning · 5:00 AM–11:00 AM/,
  );
});

test("closed exceptions stay visible on Dashboard while only pending reviews enter the Run review group", () => {
  const options = {
    attachment: coolerAttachment(), operationalDateKey: "2026-09-13", now: new Date("2026-09-13T16:00:00Z"),
    facilityTimezone: "America/New_York", publishedCycles: [],
  };
  const first = resolveLogRequirementsForAttachment({ ...options, existingRecords: [] });
  const resolved = resolveLogRequirementsForAttachment({
    ...options, existingRecords: first.map((row, index) => ({
      id: `record-${index}`, requirementKey: row.requirementKey, logRequirementKey: row.requirementKey,
      status: index === 0 ? "NEEDS_REVIEW" as const : "COMPLETED_WITH_CORRECTIVE_ACTION" as const,
      outOfStandard: true,
    })),
  });
  const requirements = resolved.map((requirement) => presentRunLogRequirement({
    requirement, catalogDefinitionName: "Test check", localDisplayLabel: null,
    localInstructions: null, catalogInstructions: null, targetLabel: "Room", isManager: false,
  }));
  assert.deepEqual(requirements.map((r) => r.needsSupervisorReview), [true, false]);
  const groups = groupRunLogRequirements(requirements, []);
  assert.deepEqual(groups.find((g) => g.id === "needs_review")?.items.map(r => r.recordId), ["record-0"]);
  assert.deepEqual(groups.find((g) => g.id === "completed")?.items.map(r => r.recordId), ["record-1"]);
  assert.deepEqual(attentionFromRecords({
    engine: "CANONICAL", departmentId: "d1", states: [], requirements,
  }).map((r) => r.severity), ["watch", "watch"]);
});

test("completed Run checks stay closed when the saved entry belongs to someone else", async () => {
  const make = (id: string) => ({
    departmentId: "d", recordId: id, productState: "COMPLETED", flagRevision: "revision",
    viewRecordHref: `/staffing/logs/records/${id}`, primaryActionLabel: "View record", openHref: null,
  }) as RunLogRequirementView;
  const calls: string[] = [];
  const client = {
    facility: { findUnique: async () => ({ organizationId: "org", timezone: "UTC" }) },
    departmentOperatorRelationship: { findMany: async () => [] },
    operationalEvidenceRecord: { findMany: async ({ where }: { where: unknown }) => {
      const clause = JSON.stringify(where);
      calls.push(clause);
      assert.match(clause, /"facilityId":"f"/);
      assert.match(clause, /"departmentId":"d"/);
      return clause.includes('"recordedByEmployeeId":"me"') ? [{ id: "mine" }] : [{ id: "mine" }, { id: "other" }];
    } },
  } as never;
  const at = new Date("2026-12-30T15:00:00Z");
  const staff = { authKind: "employee", uid: "me", role: "STAFF", facilityId: "f" } as FacilitySession;
  const manager = { ...staff, role: "MANAGER" } as FacilitySession;
  const permission = async (session: FacilitySession) => ({ canViewOwn: true, canViewLogBook: session.role === "MANAGER" });
  const own = make("mine"), hidden = make("other");
  await scopeRunRecordLinks([own, hidden], { client, facilityId: "f", session: staff }, at, [], permission);
  assert.equal(calls.length, 1);
  assert.equal(own.viewRecordHref, "/staffing/logs/records/mine");
  assert.equal(hidden.productState, "COMPLETED");
  assert.equal(hidden.openHref, null);
  assert.equal(hidden.recordId, null);
  assert.equal(hidden.viewRecordHref, null);
  assert.equal(hidden.primaryActionLabel, null);
  assert.equal(hidden.flagRevision, undefined);
  const visible = make("other");
  await scopeRunRecordLinks([visible], { client, facilityId: "f", session: manager }, at, [], permission);
  assert.equal(visible.viewRecordHref, "/staffing/logs/records/other");
  await scopeRunRecordLinks([visible], { client, facilityId: "f", session: manager }, at, [],
    async () => ({ canViewOwn: false, canViewLogBook: false }));
  assert.equal(visible.recordId, null);
  assert.equal(calls.length, 2);
});

test("history preserves a colleague's completion without leaking answers or recheck links", () => {
  const slot = {
    requirementKey: "scheduled", slotLabel: "Morning", state: "COMPLETE", stateLabel: "Complete",
    recordId: "someone-else", valueSummary: { display: "81 ppm" },
  };
  const original = {
    operationalDateKey: "2026-12-29", expected: true, slots: [slot],
    unscheduledRecords: [
      { id: "other-event", valueNumber: 2 },
      { id: "other-follow", followsRecordId: "someone-else", valueNumber: 3 },
      { id: "own-event", valueNumber: 4 },
    ],
  };
  const days = [original] as unknown as Parameters<typeof presentHistoryTable>[2];
  const table = presentHistoryTable("Check", "DAILY_WINDOWS", days, { visibleRecordIds: new Set(["own-event"]) });
  const hidden = table.days[0].cells[0];
  assert.equal(hidden.state, "COMPLETE");
  assert.equal(hidden.recordId, null);
  assert.equal(hidden.displayValue, null);
  assert.doesNotMatch(hidden.accessibleLabel, /81|ppm/);
  assert.deepEqual(table.unscheduled.map(r => r.recordId), ["own-event"]);
  const manager = presentHistoryTable("Check", "DAILY_WINDOWS", days,
    { visibleRecordIds: new Set(["someone-else", "other-event", "other-follow", "own-event"]) });
  assert.equal(manager.days[0].cells[0].displayValue, "81 ppm");
  assert.equal(manager.days[0].cells[0].recordId, "someone-else");
  assert.equal(manager.unscheduled.length, 3);
});
