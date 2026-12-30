import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

test("canonical Review uses one facility service date and SPACE filter", () => {
  const page = read("src/app/(protected)/reports/page.tsx");
  const ui = read("src/app/(protected)/reports/canonical-review.tsx");
  const nav = read("src/app/(protected)/reports/review-mode-nav.tsx");
  assert.match(page, /serviceDate: params\.date/);
  assert.match(page, /start && end && start !== end/);
  assert.match(page, /spaceId/);
  assert.match(page, /deptNav\.activeDepartmentId/);
  assert.doesNotMatch(page, /startDate/);
  assert.doesNotMatch(page, /params\.mode === "range"/);
  assert.match(ui, /ReviewDateForm/);
  assert.doesNotMatch(ui, /ReviewScopeNav/);
  assert.match(ui, /ReviewCard/);
  assert.match(ui, /lg:grid-cols-2/);
  assert.match(nav, /Legacy Report/);
  assert.match(nav, /id: "review"/);
});

test("canonical Review day page reads the same Runtime Location State object", () => {
  const page = read("src/app/(protected)/reports/page.tsx");
  assert.match(page, /todayKey: facts\.todayKey/);
  assert.match(page, /loadRuntimeLocationStates/);
  assert.match(page, /presentReviewLocationsFromRuntime/);
  assert.doesNotMatch(page, /loadOperatingLocationBoard/);
  assert.doesNotMatch(page, /loadDashboardRuntime/);
});

// Exercise the real page and server-rendered components with read-only fixtures.
// Loader-only tests cannot catch a second read made by today's live room replay.
test("Reports keeps verified history when a timing source or the live room replay fails", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-14T17:08:00Z") });
  const today = "2026-12-14";
  const prior = "2026-12-13";
  const serviceDate = new Date(today);
  const point = {
    id: "c", facilityId: "f", departmentId: "d", stableKey: "lunch_service_started",
    version: 4, label: "Lunch", nodeKind: "KEY_TIME", parentStableKey: null,
    occurrenceTracking: "REQUIRED", keyPointGrain: "LOCATION", status: "PUBLISHED",
    cycleType: "SERVICE", applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6], locations: [],
    expectedMilestones: [], milestoneTimes: [], locationMode: "ALL_DEPARTMENT_UNITS",
    effectiveFrom: new Date(prior), effectiveTo: null, displaySequence: 1,
    keyTimeGroups: [{ id: "g", dueLocal: "12:00", rooms: [{ spaceId: "2C" }] }],
  };
  const identity = {
    facilityId: "f", departmentId: "d", serviceDate, cycleId: "c", cycleStableKey: point.stableKey,
    cycleVersion: 4, spaceId: "2C",
  };
  const facility = { id: "f", displayName: "Example", timezone: "America/New_York" };
  const unit = { id: "u", name: "North" };
  const many = (...rows: unknown[]) => ({ findMany: async () => rows });
  let fail = "";
  let liveReads = 0;
  let signedIn = true;
  const timing = (source: string, ...rows: unknown[]) => ({
    findMany: async (query: { where: { serviceDate: Date | object }; select?: Record<string, boolean> }) => {
      const replay = source === "actual" && !query.select?.cycleVersion;
      if (replay) liveReads++;
      if (source === fail || (replay && fail === "replay")) throw new Error("Synthetic timing failure");
      const date = query.where.serviceDate;
      return date instanceof Date && date.getTime() !== serviceDate.getTime() ? [] : rows;
    },
  });
  const prisma: Record<string, unknown> = {
    facility: { findFirst: async () => facility, findUnique: async () => facility },
    department: many({ id: "d", name: "Dietary", key: "DIETARY" }),
    unit: many(unit), unitSpace: many({ id: "2C", name: "Front Park", unitId: unit.id, unit }),
    departmentOperationalCycle: many(point),
    operationalCycleKeyTimeDayExpectation: timing("expectation", {
      ...identity, id: "exp", cycleLabel: point.label, keyTimeGroupId: "g",
      configuredDueLocal: "12:00", adjustedDueLocal: null,
    }),
    operationalCycleKeyPointActual: timing("actual", {
      ...identity, id: "actual", actualLocal: "12:03", recordedAt: new Date("2026-12-14T17:06:00Z"),
    }),
    operationalCycleTimingAdjustment: timing("adjustment"),
  };
  for (const name of [
    "placeNameChange", "logAttachment", "operationalEvidenceRecord", "operationalAssignmentTemplate",
    "operationalAssignmentPlan", "operationalAssignment", "scheduleEntry", "assetIssue",
    "operationalAssignmentEvent", "operationalRecordWaiver", "menu", "unitSpaceResponsibility",
    "departmentOperationalCycleLocation", "asset",
  ]) prisma[name] = many();

  const load = createRequire(import.meta.url);
  const replace = (moduleName: string, exports: unknown) => {
    const id = load.resolve(moduleName);
    const previous = load.cache[id];
    load.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
    t.after(() => {
      if (previous) load.cache[id] = previous;
      else delete load.cache[id];
    });
  };
  replace("@/lib/prisma", { prisma });
  replace("next/cache", { unstable_noStore() {} });
  replace("next/headers", { cookies: async () => ({}) });
  replace("@/lib/auth", { getSession: async () => signedIn ? { facilityId: "f" } : null });
  replace("@/lib/active-department-context", {
    resolveActiveDepartmentForShell: async () => ({ activeDepartmentId: "d" }),
  });
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, "React");
  Object.defineProperty(globalThis, "React", { value: React, configurable: true });
  t.after(() => {
    if (previousReact) Object.defineProperty(globalThis, "React", previousReact);
    else Reflect.deleteProperty(globalThis, "React");
  });
  const page = (load("./page.tsx") as typeof import("./page")).default;
  async function render(params: Record<string, string>) {
    const element = await page({ searchParams: Promise.resolve(params) });
    return renderToStaticMarkup(element).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  }

  await t.test("record detail reconciles drill-down totals, preserves export targets and distinguishes events", () => {
    const { RecordReviewDetail } = load("./audit-records-panel.tsx") as typeof import("./audit-records-panel");
    const { ReviewDateForm } = load("./review-date-form.tsx") as typeof import("./review-date-form");
    type Slot = import("@/lib/audit/audit-records").AuditRecordSlot;
    const slot: Slot = {
      recordForm: "Reading", requirementSegmentId: "first", attachmentStableKey: "washer", unitId: null,
      cycleStableKey: null, placeLabelCertainty: "SNAPSHOT", waiver: null, waiverAllowed: false, source: "CANONICAL_RECORD",
      requirementKey: "k1", serviceDate: prior, departmentId: "d", catalogStableKey: "sanitizer",
      catalogVersion: 2, definitionLabel: "Chemical check", assetId: "a", spaceId: null,
      assetLabel: "Washer A", placeLabel: "Washer A · Recorded at Front Park",
      slotState: "NEEDS_REVIEW", windowStartLocal: "11:00", windowEndLocal: "12:00",
      record: {
        id: "original", templateVersion: 1, valueNumber: 0, unit: "ppm", outOfStandard: true, valueText: null,
        recordedAt: null, occurredAt: null, recordedByLabel: null, correctiveActionText: null, status: "NEEDS_REVIEW",
      },
      followUps: [{
        id: "linked", valueNumber: 5, unit: "ppm", occurredAt: null, recordedAt: null,
        recordedByLabel: null, outOfStandard: false,
      }], corrections: [],
    };
    const second = {
      ...slot, requirementKey: "k2", slotState: "COMPLETE_WITH_CORRECTIVE_ACTION" as const, followUps: [],
      record: { ...slot.record!, id: "second", status: "COMPLETED_WITH_CORRECTIVE_ACTION", correctiveActionText: "Adjusted" },
    };
    const slots = [slot, second, { ...slot, assetId: "b", assetLabel: "Washer B", placeLabel: "Other washer" }];
    const props = {
      slots, assetId: "a", spaceId: null, definition: "sanitizer", departmentId: "d",
      from: prior, to: today, canOpenBook: true,
    };
    const form = renderToStaticMarkup(React.createElement(ReviewDateForm, {
      start: prior, end: today, todayKey: today, spaceId: null, locationOptions: [],
      testId: "test-record-form", definition: props.definition, assetId: "a", auditSlots: slots,
    }));
    assert.match(form, /Scheduled form/);
    assert.match(form, /Chemical check/);
    assert.match(form, /Washer A/);
    assert.match(form, /Washer B/);
    assert.doesNotMatch(form, /cooler_temperature/);
    const detail = (overrides: Partial<React.ComponentProps<typeof RecordReviewDetail>> = {}) =>
      renderToStaticMarkup(React.createElement(RecordReviewDetail, { ...props, ...overrides })).replaceAll("&amp;", "&");
    const markup = detail();
    assert.ok(markup.includes("0 ppm") && markup.includes("5 ppm"));
    assert.doesNotMatch(markup, /Other washer/);
    assert.match(markup, /\/staffing\/log-book\/original/);
    assert.match(markup, /\/staffing\/log-book\/linked/);
    const groups = [...markup.matchAll(/<details\b[^>]*>(.*?)<\/details>/g)].map((match) => match[1]!);
    for (const [label, count] of [["Expected", 2], ["Completed", 2], ["Exceptions", 2],
      ["Needs review", 1], ["Corrective action", 1]] as const) {
      const group = groups.find((text) => text.includes(label + " <strong>"));
      assert.ok(group, label);
      assert.ok(group.includes(`<strong>${count}</strong>`));
      const anchors = [...group.matchAll(/href="#([^"]+)"/g)];
      assert.equal(anchors.length, count);
      for (const match of anchors) assert.ok(markup.includes(`id="${match[1]}"`));
    }
    const links = [...markup.matchAll(/href="(\/[^"]*)"/g)].map((match) => new URL(match[1]!, "https://example.test"));
    const exports = links.filter((u) => u.pathname === "/reports/export");
    const event = links.find((u) => u.searchParams.get("kind") === "events")!;
    assert.equal(exports.length, 4);
    assert.equal(event.searchParams.has("template"), false);
    assert.equal(event.searchParams.get("department"), "d");
    for (const link of [...exports, event]) {
      assert.equal(link.searchParams.get("assetId"), "a");
      assert.equal(link.searchParams.get("from"), prior);
      assert.equal(link.searchParams.get("to"), today);
    }
    assert.doesNotMatch(detail({ canOpenBook: false }), /\/staffing\/log-book/);
    assert.doesNotMatch(detail({ spaceId: "2C" }), /\/reports\/export/);
    assert.match(detail({ spaceId: "2C" }), /Recorded in this room/);
    assert.match(detail({ slots: null }), /details are unavailable/);
    assert.match(detail({ slots: [] }), /No scheduled checks match/);
    assert.doesNotMatch(detail({ slots: [{ ...slot, slotState: "UNAVAILABLE" }] }), /mode=responses|Expected <strong>/);
  });

  await t.test("a healthy current day keeps live locations and both clocks", async () => {
    fail = "";
    const text = await render({ date: today, spaceId: "2C" });
    assert.match(text, /Front Park.*12:03 Entered 12:06/);
    assert.ok(liveReads > 0);
    assert.doesNotMatch(text, /Live location status is unavailable|Operational timing details are unavailable/);
  });
  for (const source of ["expectation", "actual", "adjustment"]) {
    for (const [name, params] of [
      ["today", { date: today }], ["past", { date: prior }], ["range", { start: prior, end: today }],
    ] as const) {
      await t.test(source + " outage, " + name, async () => {
        fail = source;
        const text = await render(params);
        assert.match(text, /Service unavailable/);
        assert.match(text, /Operational timing details are unavailable/);
        assert.match(text, /Records/);
        assert.doesNotMatch(text, /No milestones configured|No service cycles were effective|Open a service day when/);
        assert.doesNotMatch(text, /Service not recorded|No operational exceptions were identified/);
        if (name === "today") assert.match(text, /Live location status is unavailable/);
      });
    }
  }
  await t.test("only live replay fails, summary and verified timing remain", async () => {
    fail = "replay";
    const text = await render({ date: today, spaceId: "2C" });
    assert.match(text, /Live location status is unavailable/);
    assert.match(text, /Late service milestones 1/);
    assert.match(text, /Front Park.*12:03 Entered 12:06/);
    assert.doesNotMatch(text, /Operational timing details are unavailable/);
  });
  await t.test("a genuine empty day keeps its empty state", async () => {
    fail = "";
    const text = await render({ date: prior });
    assert.match(text, /No milestones configured|No service cycles were effective/);
    assert.doesNotMatch(text, /Service unavailable|Live location status is unavailable/);
  });
  await t.test("unauthenticated requests still redirect before loading any report", async () => {
    signedIn = false;
    await assert.rejects(render({ date: today }), /NEXT_REDIRECT/);
  });
});
