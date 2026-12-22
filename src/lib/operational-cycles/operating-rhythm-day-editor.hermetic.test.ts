import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { presentOperatingRhythmRoots } from "@/lib/department-administration/operating-rhythm";
import type { CycleLifecycleRow } from "@/lib/operational-cycles/cycle-lifecycle";
import {
  buildDayDisplayMap,
  localFromMinutes,
  placeOperatingDay,
  type DayColumnInput,
} from "@/lib/operational-cycles/day-column-layout";
import {
  appendKeyPointDraftFields,
  appendPeriodDraftFields,
  findKeyTimeGroup,
  keyPointColumnId,
  overnightFromWindow,
  replaceKeyTimeGroupDue,
  resolveRhythmSelection,
} from "@/lib/operational-cycles/operating-rhythm-draft";
import { buildCafeteriaDefaultCyclePlans } from "@/lib/operational-cycles/cafeteria-starter";

function source(relative: string) {
  return readFileSync(join(process.cwd(), relative), "utf8");
}

function row(
  partial: Partial<CycleLifecycleRow> & { stableKey: string; status: "DRAFT" | "PUBLISHED" },
): CycleLifecycleRow {
  return {
    id: partial.id ?? partial.stableKey,
    stableKey: partial.stableKey,
    parentStableKey: partial.parentStableKey ?? null,
    nodeKind: partial.nodeKind ?? "PERIOD",
    version: 1,
    label: partial.label ?? partial.stableKey,
    description: partial.description ?? null,
    cycleType: partial.cycleType ?? "CUSTOM",
    displaySequence: 10,
    startLocal: partial.startLocal ?? "07:00",
    endLocal: partial.endLocal ?? "09:00",
    overnight: partial.overnight ?? false,
    applicableDaysOfWeek: partial.applicableDaysOfWeek ?? [0, 1, 2, 3, 4, 5, 6],
    effectiveFrom: partial.effectiveFrom ?? new Date("2026-09-01T00:00:00.000Z"),
    effectiveTo: partial.effectiveTo ?? null,
    mealType: partial.mealType ?? null,
    locationMode: partial.locationMode ?? "ALL_DEPARTMENT_UNITS",
    locationInheritFromParent: partial.locationInheritFromParent ?? false,
    expectedMilestones: partial.expectedMilestones ?? [],
    unitIds: partial.unitIds ?? [],
    spaceIds: partial.spaceIds ?? [],
    milestoneTimes: partial.milestoneTimes ?? [],
    keyTimeGroups: partial.keyTimeGroups ?? [],
    occurrenceTracking: partial.occurrenceTracking,
    keyPointGrain: partial.keyPointGrain,
    status: partial.status,
    publishedAt: null,
    retiredAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("Operating Rhythm day editor placement", () => {
  it("places the cafeteria Closing phase on the morning side without marking it overnight", () => {
    const night = buildCafeteriaDefaultCyclePlans()
      .filter((plan) => plan.stableKey === "weekday_overnight" || plan.parentStableKey === "weekday_overnight")
      .map((plan) => ({
        id: plan.stableKey,
        parentId: plan.parentStableKey,
        kind: plan.parentStableKey ? ("phase" as const) : ("cycle" as const),
        label: plan.label,
        startLocal: plan.startLocal ?? "",
        endLocal: plan.endLocal,
        overnight: plan.overnight,
        days: plan.applicableDaysOfWeek,
        editable: true,
        attention: false,
      }));
    const layout = placeOperatingDay(night, 1);
    assert.ok(layout);
    const closing = layout.segments.find((segment) => segment.id === "weekday_overnight_closing");
    const service = layout.segments.find((segment) => segment.id === "weekday_overnight_service");
    assert.ok(closing && service);
    assert.equal(closing.overnight, false);
    assert.equal(closing.startMinute, 1770);
    assert.equal(closing.endMinute, 1800);
    assert.equal(service.endMinute, 1770);
    assert.equal(overnightFromWindow("05:30", "06:00"), false);
    assert.equal(overnightFromWindow("22:30", "05:30"), true);
  });

  it("keeps a saved 12:03 value and grows a short phase on the display map", () => {
    const inputs: DayColumnInput[] = [
      {
        id: "lunch",
        parentId: null,
        kind: "cycle",
        label: "Lunch",
        startLocal: "10:00",
        endLocal: "14:00",
        overnight: false,
        days: [1],
        editable: true,
        attention: false,
      },
      {
        id: "short",
        parentId: "lunch",
        kind: "phase",
        label: "Handoff with a very long operational label",
        startLocal: "12:03",
        endLocal: "12:10",
        overnight: false,
        days: [1],
        editable: true,
        attention: false,
      },
    ];
    const layout = placeOperatingDay(inputs, 1);
    assert.ok(layout);
    assert.equal(layout.segments.find((segment) => segment.id === "short")?.startMinute, 12 * 60 + 3);
    const map = buildDayDisplayMap(layout);
    const shortHeight = map.y(12 * 60 + 10) - map.y(12 * 60 + 3);
    assert.ok(shortHeight >= 20);
    assert.equal(localFromMinutes(12 * 60 + 3), "12:03");
  });

  it("returns no layout for an empty weekday and keeps overlapping roots in separate lanes", () => {
    assert.equal(
      placeOperatingDay(
        [
          {
            id: "lunch",
            parentId: null,
            kind: "cycle",
            label: "Lunch",
            startLocal: "10:00",
            endLocal: "14:00",
            overnight: false,
            days: [1],
            editable: true,
            attention: false,
          },
        ],
        2,
      ),
      null,
    );
    const layout = placeOperatingDay(
      [
        {
          id: "lunch",
          parentId: null,
          kind: "cycle",
          label: "Lunch",
          startLocal: "10:00",
          endLocal: "14:00",
          overnight: false,
          days: [1],
          editable: true,
          attention: false,
        },
        {
          id: "overlap",
          parentId: null,
          kind: "cycle",
          label: "Receiving",
          startLocal: "11:00",
          endLocal: "12:30",
          overnight: false,
          days: [1],
          editable: true,
          attention: false,
        },
      ],
      1,
    );
    assert.ok(layout);
    assert.notEqual(
      layout.segments.find((segment) => segment.id === "lunch")?.lane,
      layout.segments.find((segment) => segment.id === "overlap")?.lane,
    );
  });
});

describe("Operating Rhythm draft identity and overnight form data", () => {
  it("keeps the day offset on a label edit and recomputes it when an endpoint changes", () => {
    const extended = { startLocal: "06:00", endLocal: "06:05", overnight: true };
    assert.equal(overnightFromWindow("06:00", "06:05", extended), true);
    assert.equal(overnightFromWindow("06:00", "06:05", { ...extended, overnight: false }), false);
    assert.equal(overnightFromWindow("06:00", "06:00", extended), true);
    const night = { startLocal: "22:00", endLocal: "06:00", overnight: true };
    assert.equal(overnightFromWindow("22:00", "23:00", night), false);
    assert.equal(overnightFromWindow("05:30", "06:00", night), false);
    assert.equal(overnightFromWindow("22:00", "06:00", { ...night, endLocal: "23:00", overnight: false }), true);
  });

  it("keeps group identity by id after a reorder and updates only that group", () => {
    const child = {
      cycleId: "ready-draft",
      keyTimeGroups: [
        { id: "group-b", dueLocal: "11:30", spaceIds: ["room-b"] },
        { id: "group-a", dueLocal: "11:25", spaceIds: ["room-a"] },
      ],
    };
    const selected = `${child.cycleId}:group-a`;
    const found = findKeyTimeGroup(
      {
        ...child,
        stableKey: "lunch_ready",
        nodeKind: "KEY_TIME",
        label: "Ready",
        window: "Key Point",
        status: "DRAFT",
        description: null,
        cycleType: "CUSTOM",
        applicableDaysOfWeek: [1],
        effectiveFrom: "2026-12-15",
        parentStableKey: "lunch",
        startLocal: null,
        endLocal: null,
        mealType: "LUNCH",
        locationInheritFromParent: false,
        locationMode: "EXPLICIT_UNITS",
        unitIds: [],
        spaceIds: [],
        overnight: false,
        effectiveTo: null,
        expectedMilestones: [],
        milestoneTimes: [],
        keyPointGrain: "LOCATION",
        keyTimeGroups: child.keyTimeGroups,
      },
      selected,
    );
    assert.equal(found?.group.id, "group-a");
    const next = replaceKeyTimeGroupDue(child.keyTimeGroups, { id: "group-a", index: 1 }, "11:20");
    assert.equal(next[0]?.dueLocal, "11:30");
    assert.deepEqual(next[0]?.spaceIds, ["room-b"]);
    assert.equal(next[1]?.dueLocal, "11:20");
    assert.deepEqual(next[1]?.spaceIds, ["room-a"]);
  });

  it("re-resolves a replaced group by room membership and clears an ambiguous selection", () => {
    const roots = presentOperatingRhythmRoots(
      [
        row({ id: "lunch", stableKey: "lunch", label: "Lunch", status: "DRAFT", startLocal: "10:00", endLocal: "14:00" }),
        row({
          id: "ready",
          stableKey: "lunch_ready",
          parentStableKey: "lunch",
          nodeKind: "KEY_TIME",
          label: "Ready",
          status: "DRAFT",
          startLocal: null,
          endLocal: null,
          keyTimeGroups: [
            { id: "new-a", dueLocal: "11:20", spaceIds: ["room-a"] },
            { id: "new-b", dueLocal: "11:30", spaceIds: ["room-b"] },
          ],
        }),
      ],
      "2026-12-14",
    );
    assert.equal(
      resolveRhythmSelection(roots, "ready:old-a", { cycleId: "ready", spaceIds: ["room-a"] }),
      "ready:new-a",
    );
    assert.equal(
      resolveRhythmSelection(roots, "ready:missing", { cycleId: "ready", spaceIds: ["room-a", "room-b"] }),
      null,
    );
    assert.equal(
      resolveRhythmSelection(roots, "ready:old-a", { cycleId: "ready", spaceIds: ["room-b"], dueLocal: "11:30" }),
      "ready:new-b",
    );
    assert.equal(
      resolveRhythmSelection(roots, "ready:old-a", { cycleId: "ready", spaceIds: ["room-c"], dueLocal: "11:30" }),
      null,
    );
    const readyChild = roots[0]?.children[0];
    assert.ok(readyChild);
    assert.equal(findKeyTimeGroup(readyChild, "ready:old-a", 0), null);
    const child = roots[0]?.children[0];
    assert.ok(child);
    assert.equal(keyPointColumnId(child, child.keyTimeGroups[0]!, 0), "ready:new-a");
  });

  it("writes overnight from the clock window and preserves Key Point metadata", () => {
    const form = new FormData();
    appendPeriodDraftFields(form, {
      cycleId: "closing",
      label: "Weekday Overnight closing",
      description: "Stations close",
      cycleType: "CLOSEOUT",
      startLocal: "05:30",
      endLocal: "06:00",
      days: [1, 2, 3, 4, 5],
      effectiveFrom: "2026-12-15",
      effectiveTo: null,
      parentStableKey: "weekday_overnight",
      locationMode: "ALL_DEPARTMENT_UNITS",
      unitIds: [],
      spaceIds: [],
      inherit: true,
      mealType: null,
      expectedMilestones: [],
      milestoneTimes: [],
    });
    assert.equal(form.get("overnight"), "false");
    assert.equal(form.get("startLocal"), "05:30");
    assert.equal(form.get("parentStableKey"), "weekday_overnight");
    assert.equal(form.get("locationInheritFromParent"), "true");

    const overnight = new FormData();
    appendPeriodDraftFields(overnight, {
      cycleId: "service",
      label: "Weekday Overnight service",
      description: null,
      cycleType: "SERVICE",
      startLocal: "22:30",
      endLocal: "05:30",
      days: [1],
      effectiveFrom: "2026-12-15",
      effectiveTo: null,
      parentStableKey: "weekday_overnight",
      locationMode: "EXPLICIT_UNITS",
      unitIds: ["unit-1"],
      spaceIds: ["room-1"],
      inherit: false,
      mealType: null,
      expectedMilestones: ["SERVICE_STARTED"],
      milestoneTimes: [{ unitId: "unit-1", configuredTime: "22:45" }],
    });
    assert.equal(overnight.get("overnight"), "true");
    assert.equal(overnight.get("unitIds"), "unit-1");
    assert.equal(overnight.get("expectedMilestones"), "SERVICE_STARTED");

    const fullDay = new FormData();
    appendPeriodDraftFields(fullDay, {
      cycleId: "all-day",
      label: "All day",
      description: null,
      cycleType: "CUSTOM",
      startLocal: "06:05",
      endLocal: "06:05",
      days: [1],
      effectiveFrom: "2026-12-15",
      effectiveTo: null,
      parentStableKey: null,
      locationMode: "ALL_DEPARTMENT_UNITS",
      unitIds: [],
      spaceIds: [],
      inherit: false,
      mealType: null,
      expectedMilestones: [],
      milestoneTimes: [],
    });
    assert.equal(fullDay.get("overnight"), "true");
    assert.equal(overnightFromWindow("06:00", "06:00"), true);

    const keyForm = new FormData();
    appendKeyPointDraftFields(
      keyForm,
      {
        stableKey: "lunch_ready",
        cycleId: "ready",
        nodeKind: "KEY_TIME",
        label: "Ready",
        window: "Key Point",
        status: "DRAFT",
        description: "Ready for service",
        cycleType: "CUSTOM",
        applicableDaysOfWeek: [1, 2],
        effectiveFrom: "2026-12-15",
        parentStableKey: "lunch",
        startLocal: null,
        endLocal: null,
        mealType: "LUNCH",
        locationInheritFromParent: false,
        locationMode: "ALL_DEPARTMENT_UNITS",
        unitIds: [],
        spaceIds: [],
        overnight: false,
        effectiveTo: "2026-12-31",
        expectedMilestones: [],
        milestoneTimes: [],
        occurrenceTracking: "OPTIONAL",
        keyPointGrain: "DEPARTMENT",
        keyTimeGroups: [
          { id: "g1", dueLocal: "11:25", spaceIds: [] },
          { id: "g2", dueLocal: "11:40", spaceIds: [] },
        ],
      },
      [
        { id: "g1", dueLocal: "11:20", spaceIds: [] },
        { id: "g2", dueLocal: "11:40", spaceIds: [] },
      ],
      "2026-12-15",
    );
    assert.equal(keyForm.get("locationMode"), "ALL_DEPARTMENT_UNITS");
    assert.equal(keyForm.get("mealType"), "LUNCH");
    assert.equal(keyForm.get("effectiveTo"), "2026-12-31");
    assert.equal(keyForm.get("applicableDaysOfWeek"), "1,2");
    const groups = JSON.parse(String(keyForm.get("keyTimeGroups"))) as Array<{ dueLocal: string }>;
    assert.equal(groups[0]?.dueLocal, "11:20");
    assert.equal(groups[1]?.dueLocal, "11:40");
  });
});

describe("Operating Rhythm follow-up draft integrity", () => {
  it("keeps an explicit unset meal on a replacement draft beside live Lunch", () => {
    const roots = presentOperatingRhythmRoots(
      [
        row({
          id: "live-lunch",
          stableKey: "lunch",
          label: "Lunch",
          status: "PUBLISHED",
          mealType: "LUNCH",
          startLocal: "10:00",
          endLocal: "14:00",
          effectiveFrom: new Date("2026-12-01T00:00:00.000Z"),
        }),
        row({
          id: "draft-lunch",
          stableKey: "lunch",
          label: "Lunch",
          status: "DRAFT",
          mealType: null,
          startLocal: "10:00",
          endLocal: "14:00",
          effectiveFrom: new Date("2026-12-15T00:00:00.000Z"),
        }),
      ],
      "2026-12-14",
    );
    assert.equal(roots[0]?.mealType, null);
    assert.equal(roots[0]?.draftCycleId, "draft-lunch");
  });

  it("shows scheduled-only children on their future parent without mixing live rows", () => {
    const roots = presentOperatingRhythmRoots(
      [
        row({
          id: "sched-lunch",
          stableKey: "lunch",
          label: "Lunch",
          status: "PUBLISHED",
          startLocal: "10:00",
          endLocal: "14:00",
          effectiveFrom: new Date("2026-12-15T00:00:00.000Z"),
        }),
        row({
          id: "sched-service",
          stableKey: "service",
          parentStableKey: "lunch",
          label: "Service",
          status: "PUBLISHED",
          startLocal: "11:30",
          endLocal: "13:30",
          effectiveFrom: new Date("2026-12-15T00:00:00.000Z"),
        }),
        row({
          id: "sched-ready",
          stableKey: "ready",
          parentStableKey: "lunch",
          nodeKind: "KEY_TIME",
          label: "Ready",
          status: "PUBLISHED",
          startLocal: null,
          endLocal: null,
          effectiveFrom: new Date("2026-12-15T00:00:00.000Z"),
          keyTimeGroups: [{ id: "g1", dueLocal: "11:25", spaceIds: ["room-a"] }],
        }),
      ],
      "2026-12-14",
    );
    assert.equal(roots[0]?.scheduledEffectiveFrom, "2026-12-15");
    assert.deepEqual(roots[0]?.children.map((child) => child.label).sort(), ["Ready", "Service"]);
    assert.equal(roots[0]?.children.every((child) => child.status === "PUBLISHED"), true);
  });
});

describe("Operating Rhythm editor authority and interaction contract", () => {
  it("keeps publication separate from manage, and never edits a live-only item", () => {
    const panel = source("src/app/(protected)/admin/departments/[departmentId]/operating-rhythm-panel.tsx");
    const column = source("src/app/(protected)/admin/departments/[departmentId]/operating-day-column.tsx");
    assert.match(panel, /canPublish && draftCount > 0/);
    assert.match(panel, /Make operating rhythm live/);
    assert.match(panel, /editable: Boolean\(canManage && root.draftCycleId\)/);
    assert.match(panel, /editable: canManage && child.status === "DRAFT"/);
    assert.match(column, /segment.editable \?/);
    assert.match(column, /Inspect/);
    assert.match(panel, /allowImmediateTesting \?/);
    assert.match(panel, /Make live today \(testing\)/);
  });

  it("selects from click without pointer events and keeps keyboard confirm separate from preview", () => {
    const column = source("src/app/(protected)/admin/departments/[departmentId]/operating-day-column.tsx");
    assert.match(column, /onClick=\{\(\) => onSelect\(segment.id\)\}/);
    assert.match(column, /event.key === "Enter"/);
    assert.match(column, /event.key === "Escape"/);
    assert.match(column, /ArrowUp/);
    assert.match(column, /onPointerCancel=\{onCancel\}/);
    assert.match(column, /Saving draft times. Run stays unchanged/);
  });
});
