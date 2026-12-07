import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { PlaceComparison, PreviewPeriod, PreviewSide } from "@/lib/calendar-preview/comparison";
import { CalendarPreviewScreen } from "./screen";

const path = "/build/departments/dining/calendar-preview";
const date = "2026-12-25";
const ordinaryPeriod: PreviewPeriod = {
  id: "ordinary-v4", stableKey: "standard", version: 4, label: "Retail hours", parentStableKey: null,
  startLocal: "08:00", endLocal: "16:00", overnight: false,
  startsAt: "2026-12-25T13:00:00Z", endsAt: "2026-12-25T21:00:00Z",
};
const shortPeriod = { ...ordinaryPeriod, id: "short-v2", stableKey: "reduced", version: 2, label: "Short day", endLocal: "12:00" };
const ordinary: PreviewSide = { periods: [ordinaryPeriod], coverage: [], keyTimes: [] };
const place: PlaceComparison = {
  key: "SPACE:retail", place: { kind: "SPACE", label: "Retail counter", id: "retail", unitId: "dining" }, basis: "source-pin",
  ordinary, alternative: null, ordinaryChoices: [ordinaryPeriod], alternativeChoices: [shortPeriod], staffingChanges: [],
};
const result: ComponentProps<typeof CalendarPreviewScreen>["result"] = {
  approval: null, status: "ready", date, timezone: "America/New_York", departmentName: "Dining", minDate: "2026-12-04",
  occurrences: [{ id: "winter", revision: 2, label: "Winter observance" }],
  comparison: { status: "ordinary", reason: null, issues: [], notices: ["Operator-restricted sources stay with their owner."],
    departmentKeyTimes: [{id: "rounds", label: "Handoff", dueLocal: "15:00", stableKey: "handoff", version: 1, spaceId: null}], places: [place] },
  continuity: { items: [{ label: "Resident meal rounds", place: "East dining", state: "continues", detail: "Due with the published Key Point." }], issues: [] },
};

test("a date-only GET shows ordinary operation and published choices; an exact occurrence revision unlocks the place form", () => {
  const render = (query: ComponentProps<typeof CalendarPreviewScreen>["query"]) =>
    renderToStaticMarkup(createElement(CalendarPreviewScreen, { path, result, query }));
  const browse = render({ date });
  assert.match(browse, /Ordinary operation/);
  assert.match(browse, /Winter observance/);
  assert.match(browse, /Retail counter/);
  assert.match(browse, /Resident meal rounds/);
  assert.match(browse, /Handoff · 3:00 PM/);
  assert.match(browse, /Operator-restricted sources stay with their owner/);
  assert.doesNotMatch(browse, /name="alternativePeriodId"/);
  assert.doesNotMatch(render({ date, occurrenceId: "winter", revision: "1" }), /name="alternativePeriodId"/);
  const selected = render({ date, occurrenceId: "winter", revision: "2" });
  const forms = [...selected.matchAll(/<form\b[^>]*>/g)].map(match => match[0]);
  assert.equal(forms.length, 3);
  for (const form of forms) {
    assert.ok(form.includes('method="get"'));
    assert.ok(form.includes(`action="${path}"`));
  }
  for (const [name, value] of Object.entries({ date, occurrenceId: "winter", revision: "2", placeKey: place.key, basis: place.basis })) {
    assert.ok(selected.includes(`name="${name}" value="${value}"`));
  }
  assert.match(selected, /name="ordinaryPeriodId"/);
  assert.match(selected, /value="ordinary-v4"/);
  assert.match(selected, /name="alternativePeriodId"/);
  assert.match(selected, /value="short-v2"/);
  const explanationInput = selected.match(/<input[^>]*data-local-explanation[^>]*>/)?.[0];
  assert.ok(explanationInput);
  assert.doesNotMatch(explanationInput, / name=/);
  assert.ok(explanationInput.includes('required'));
  assert.ok(explanationInput.includes('disabled'), 'wait for hydration before accepting typed notes');
  assert.ok(selected.includes('Copying the full link includes the note.'));
  const oldAddress = { date, occurrenceId: "winter", revision:"2", reason:"Old private note" };
  assert.ok(!render(oldAddress).includes(oldAddress.reason));
  assert.doesNotMatch(selected, /name="(?:actor|userId|facilityId|departmentId)"/);
});

test("a conflict stays visible alongside the staffing difference and independently established work", () => {
  const comparison = {
    status: "conflict" as const, reason: "Winter observance", issues: ["Unit-wide Coverage needs review."], notices: [], departmentKeyTimes: [],
    places: [{ ...place, alternative: { periods: [shortPeriod], coverage: [], keyTimes: [] }, staffingChanges: [
      { roleKey: "SERVER", roleLabel: "Server", unitId: null, spaceId: "retail", ordinaryCount: 3, alternativeCount: 1, delta: -2 },
    ] }],
  };
  const markup = renderToStaticMarkup(createElement(CalendarPreviewScreen, {
    path, result: { ...result, comparison, continuity: { items: [
      { label: "Confirmed board", state: "established", place: "Retail counter", detail: "Keeps its original basis." },
    ], issues: ["Restricted obligations require owner review."] } }, query: { date },
  }));
  for (const visible of ["Conflict requires review", "Comparison source", "Winter observance", "Unit-wide Coverage needs review.",
    "Ordinary published operation", "Alternative for this place", "Server", "2 fewer", "Confirmed board", "Established",
    "Restricted obligations require owner review."]) assert.ok(markup.includes(visible), visible);
});
