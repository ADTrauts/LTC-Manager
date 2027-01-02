import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { ManagerGridCell, managerArrowDate, managerCellModel, previousManagerDate } from "./manager-calendar-grid";
import { OperationalCalendar } from "./operational-calendar";
import type { Selection, Snapshot } from "./calendar-model";

const selection: Selection = { date: "2027-01-08", placeId: "SPACE:counter", view: "Week" };
const snapshot: Snapshot = {
  revision: "r1",
  today: "2027-01-06",
  timezone: "America/New_York",
  department: "Food and Nutrition",
  places: [{ id: "SPACE:counter", label: "Retail counter" }, { id: "SPACE:cafe", label: "Cafe" }],
  placeId: "SPACE:counter",
  timesLabel: "Service times",
  days: {
    "2027-01-08": {
      date: "2027-01-08", placeId: "SPACE:counter", observances: [], status: "ready", coverage: "available", rows: [],
    },
  },
  summaries: {
    "2027-01-07": {
      date: "2027-01-07", placeId: "SPACE:counter", status: "ready", observances: [],
      services: [{ title: "Holiday retail", clock: "11 AM", kind: "period", state: "review" }],
      points: [{ title: "Cooler check", clock: "12:40 PM" }],
    },
    "2027-01-09": {
      date: "2027-01-09", placeId: "SPACE:counter", status: "ready", observances: ["Orchard Day"],
      services: [{ title: "Holiday retail", clock: "11 AM", kind: "period" }],
      points: [],
    },
    "2027-01-10": {
      date: "2027-01-10", placeId: "SPACE:counter", status: "ready", observances: [], services: [], points: [],
    },
  },
};

const unexpected = () => assert.fail("No action should run during render");
const body = (markup: string) => markup.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, "");

function render(data = snapshot, selected = selection) {
  return body(renderToStaticMarkup(
    <OperationalCalendar snapshot={data} selection={selected} onSelect={unexpected} managerView={{ minDate: "2027-01-07" }} />,
  ));
}

test("manager Week cells show neighbor review, observance, empty service and no selected-day helper", () => {
  const html = render();
  assert.match(html, /Future dates only/);
  assert.doesNotMatch(html, /This view loads the selected day/);
  assert.match(html, /Needs review/);
  assert.match(html, /Holiday retail/);
  assert.match(html, /Cooler check/);
  assert.match(html, /Orchard Day/);
  assert.match(html, /No published service/);
  assert.doesNotMatch(html, /Cook required|Add event/);
});

test("Month stays scannable and a view-only snapshot still uses the selected day agenda", () => {
  const html = render(snapshot, { ...selection, view: "Month" });
  assert.match(html, /Month calendar/);
  assert.match(html, /Needs review/);
  assert.match(html, /No published service for this date and location/);
});

test("a selected ordinary date keeps its compact service and Key Point cues", () => {
  const html = render({
    ...snapshot,
    placeId: null,
    days: {
      "2027-01-07": {
        date: "2027-01-07", placeId: null, observances: [], status: "ready", coverage: "available",
        rows: [
          { id: "retail", title: "Retail", kind: "period", start: 600, end: 840, clock: "10 AM", until: "2 PM" },
          { id: "lunch", title: "Resident lunch", kind: "lunch", start: 720, end: 780, clock: "12 PM", until: "1 PM" },
          { id: "cooler", title: "Cooler check", kind: "point", start: 760, clock: "12:40 PM" },
        ],
      },
    },
    summaries: {
      "2027-01-08": { date: "2027-01-08", placeId: null, status: "ready", observances: [], services: [], points: [] },
      "2027-01-09": {
        date: "2027-01-09", placeId: null, status: "ready", observances: [],
        services: [{ title: "Holiday retail", clock: "11 AM", kind: "period" }], points: [],
      },
      "2027-01-10": { date: "2027-01-10", placeId: null, status: "ready", observances: [], services: [], points: [] },
    },
  }, { date: "2027-01-07", placeId: null, view: "Week" });
  assert.match(html, /Retail/);
  assert.match(html, /Resident lunch/);
  assert.match(html, /Cooler check/);
  assert.doesNotMatch(html, /Cook required/);
});

test("unavailable neighbor cells stay generic and do not invent service", () => {
  const html = render({
    ...snapshot,
    summaries: { ...snapshot.summaries, "2027-01-09": { date: "2027-01-09", placeId: "SPACE:counter", status: "unavailable" } },
  });
  assert.match(html, /Day unavailable/);
  assert.doesNotMatch(html, /Orchard Day/);
});

test("Previous and ArrowUp reach partial periods without selecting an earlier day", () => {
  const min = "2027-01-07";
  const monday = { ...selection, date: "2027-01-11" };
  const february: Selection = { ...selection, date: "2027-02-01", view: "Month" };
  assert.equal(previousManagerDate(monday, min), min);
  assert.equal(previousManagerDate(february, min), min);
  assert.doesNotMatch(render(snapshot, monday), /aria-label="Previous week"[^>]*disabled/);
  assert.doesNotMatch(render(snapshot, february), /aria-label="Previous month"[^>]*disabled/);
  assert.equal(previousManagerDate(selection, min), null);
  assert.equal(previousManagerDate({ ...selection, view: "Month" }, min), null);
  assert.equal(previousManagerDate({ ...february, date: "2027-03-31" }, min), "2027-02-28");
  assert.equal(managerArrowDate(monday.date, -7, min), min);
  assert.equal(managerArrowDate(min, -7, min), null);
  assert.equal(managerArrowDate(min, -1, min), null);
  assert.equal(managerArrowDate(min, 7, min), "2027-01-14");
});

const key = "2027-01-07";
function cell(data: Snapshot, selected: boolean, week: boolean, showTimes = false) {
  const model = managerCellModel(data, key, selected ? key : selection.date, false);
  const html = renderToStaticMarkup(
    <ManagerGridCell dateKey={key} selected={selected} today={false} out={false}
      week={week} showTimes={showTimes} futureOnly={false} model={model} label="Thursday" short="Thu"
      onSelect={unexpected} onKeyDown={unexpected} />,
  );
  return { html, label: html.match(/aria-label="([^"]*)"/)?.[1] ?? "", text: html.replace(/<[^>]+>/g, "") };
}

test("Key Point only is distinct from empty, pending and unavailable before and after selection", () => {
  const point = { id: "p", title: "Cooler check", kind: "point" as const, clock: "12:40 PM", start: 760 };
  const base = { date: key, placeId: snapshot.placeId, observances: [] };
  const data: Snapshot = { ...snapshot,
    days: { [key]: { ...base, status: "ready", rows: [point], coverage: "available" } },
    summaries: { [key]: { ...base, status: "ready", services: [], points: [point] } },
  };
  for (const selected of [true, false]) {
    const { label, html } = cell(data, selected, false);
    assert.match(label, /Cooler check 12:40 PM/);
    assert.match(label, /No published service/);
    assert.match(html, /oc-symbol point/);
    assert.match(html, /oc-symbol empty/);
  }
  const pending = cell({ ...data, summaries: {} }, false, false);
  assert.match(pending.html, /oc-symbol pending/);
  assert.doesNotMatch(pending.label, /No published service/);
  const missing = cell({ ...data, summaries: { [key]: { ...base, status: "ready" } } }, false, false);
  assert.match(missing.label, /Not loaded/);
  assert.doesNotMatch(missing.label, /No published service/);
  const failure = cell({ ...data, summaries: { [key]: { ...base, status: "unavailable" } } }, false, false);
  assert.match(failure.html, /oc-symbol unavailable/);
  assert.equal(failure.label, "Thursday, Day unavailable");
});

test("Week switches ordinary starts once, keeps the saved local clock and announces it once", () => {
  const clock = "1:25 AM · UTC-05:00";
  const data: Snapshot = { ...snapshot, summaries: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready",
      services: [{ title: "Retail", kind: "period", clock }] },
  } };
  const off = cell(data, false, true);
  const on = cell(data, false, true, true);
  assert.equal(off.text.includes(clock), false);
  assert.equal(on.text.split(clock).length, 2);
  assert.equal(on.label.split(clock).length, 2);
  assert.equal(off.label, on.label);
});

// Order the two layouts explicitly so an invisible desktop label cannot satisfy a compact check.
function extras(html: string) {
  return ["wide", "compact"].map(layout =>
    html.match(new RegExp('<small class="oc-extra oc-extra-' + layout + '">([^<]*)</small>'))?.[1] ?? "");
}

test("Month and Week count shared symbols independently of named entries", () => {
  for (const state of ["approved", "review", undefined] as const) {
    const base = { date: key, placeId: null, status: "ready" as const, observances: ["Facility observance"] };
    const services = [
      { kind: "period" as const, title: "Retail", clock: "11 AM", state },
      { kind: "period" as const, title: "Resident lunch", clock: "12 PM" },
    ];
    const rows = services.map((service, i) => ({ ...service, id: String(i), start: 660 + 60 * i }));
    const data: Snapshot = { ...snapshot, placeId: null,
      summaries: { [key]: { ...base, services } },
      days: { [key]: { ...base, coverage: "available", rows } },
    };
    for (const selected of [true, false]) {
      for (const week of [true, false]) {
        const { html, label } = cell(data, selected, week);
        assert.deepEqual(extras(html), ["", state ? "" : "+1 more"]);
        assert.match(html, /oc-symbol facility/);
        assert.match(html, /oc-symbol regular/);
        assert.doesNotMatch(html, /oc-dots[\s\S]*oc-symbol period/);
        if (state) assert.match(html, new RegExp("oc-symbol " + state));
        assert.match(label, /Retail 11 AM/);
        assert.match(label, /Resident lunch 12 PM/);
        if (state) assert.ok(label.includes(state === "review" ? "Needs review" : "Approved"));
      }
    }
  }
});

test("two ordinary services share a compact symbol even when both names fit", () => {
  const services = ["Counter", "Café"].map(title => ({ kind: "period" as const, title, clock: "11 AM" }));
  const data: Snapshot = { ...snapshot, summaries: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready", services },
  } };
  for (const week of [true, false]) {
    const { html, label } = cell(data, false, week, true);
    assert.deepEqual(extras(html), ["", "+1 more"]);
    assert.match(html, /oc-symbol regular/);
    assert.equal(label.split("11 AM").length - 1, 2);
  }
});

test("no-service and pending cues cannot hide shared Key Point symbols", () => {
  const points = ["Cooler", "Freezer"].map(title => ({ title, clock: "12 PM" }));
  const base = { date: key, placeId: snapshot.placeId, status: "ready" as const, services: [] };
  const data: Snapshot = { ...snapshot, summaries: { [key]: { ...base, points } } };
  const result = cell(data, false, false);
  assert.deepEqual(extras(result.html), ["", "+1 more"]);
  assert.match(result.html, /oc-symbol empty/);
  assert.match(result.label, /Cooler 12 PM, Freezer 12 PM, No published service/);
  assert.deepEqual(extras(cell({ ...data, summaries: {} }, false, false).html), ["", ""]);
  assert.deepEqual(extras(cell({ ...data, summaries: { [key]: base } }, false, false).html), ["", ""]);
});

test("compact Month keeps each simultaneous warning symbol without a false fourth item", () => {
  const data: Snapshot = { ...snapshot, days: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready", observances: [], coverage: "unavailable",
      rows: [
        { id: "r", title: "Retail", kind: "period", clock: "11 AM", start: 660, state: "review" },
        { id: "c", title: "Café", kind: "period", clock: "12 PM", start: 720, state: "approved" },
      ] },
  } };
  const { html, label } = cell(data, true, false);
  assert.deepEqual(extras(html), ["+1 more · Approved", ""]);
  assert.match(label, /Retail 11 AM Needs review, Café 12 PM Approved, Coverage unavailable/);
  for (const tone of ["coverage", "review", "approved"]) assert.ok(html.includes("oc-symbol " + tone));
});

test("dense grids keep status text, associate review with its service and bound the time strip", () => {
  const services = Array.from({ length: 12 }, (_, i) => ({
    title: "Retail " + i, clock: i === 11 ? "1 PM" : "11 AM", kind: "period" as const,
    state: i === 11 ? "review" as const : undefined,
  }));
  const data: Snapshot = { ...snapshot, summaries: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready", observances: ["First", "Second"], services },
  } };
  for (const week of [false, true]) {
    const { text, html, label } = cell(data, false, week, true);
    assert.match(text, /Retail 11Needs review/);
    assert.deepEqual(extras(html), [week ? "" : "+1 more", "+11 more"]);
    assert.equal(text.includes("+8 starts"), week);
    assert.match(html, /oc-symbol review/);
    assert.match(label, /Retail 11 1 PM Needs review/);
    assert.equal(text.split("11 AM").length - 1, week ? 3 : 0);
    assert.equal(text.includes("1 PM"), week);
    assert.doesNotMatch(html, /oc-chip period/);
  }
  const outage = cell({ ...data, days: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready", coverage: "unavailable",
      observances: ["First", "Second"], rows: services.map((row, i) => ({ ...row, id: String(i), start: 660 })) },
  } }, true, false);
  assert.match(outage.text, /CoverageUnavailable/);
  assert.match(outage.text, /Needs review/);
  assert.match(outage.label, /Coverage unavailable/);
});

test("Month keeps duplicate breakfasts out of the named chips and still announces both starts", () => {
  const services = [
    { kind: "breakfast" as const, title: "Breakfast", clock: "6:30 AM" },
    { kind: "breakfast" as const, title: "Breakfast", clock: "7:00 AM" },
    { kind: "lunch" as const, title: "Lunch", clock: "11:30 AM" },
    { kind: "dinner" as const, title: "Dinner", clock: "4:30 PM" },
  ];
  const data: Snapshot = { ...snapshot, summaries: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready", observances: [], services },
  } };
  const month = cell(data, false, false);
  const week = cell(data, false, true);
  assert.doesNotMatch(month.html, /oc-chip breakfast|oc-chip lunch|oc-chip dinner|\+2 more/);
  assert.doesNotMatch(month.text, /Regular service/);
  assert.match(month.label, /Breakfast 6:30 AM, Breakfast 7:00 AM, Lunch 11:30 AM, Dinner 4:30 PM/);
  assert.match(month.label, /Regular service/);
  assert.match(month.html, /oc-symbol regular/);
  assert.doesNotMatch(month.html, /oc-symbol empty/);
  assert.doesNotMatch(week.html, /oc-chip breakfast/);
  assert.match(week.html, /oc-symbol regular/);
  assert.deepEqual(extras(month.html), ["", "+1 more"]);
  assert.deepEqual(extras(week.html), ["", "+1 more"]);
  assert.match(week.label, /Breakfast 6:30 AM/);
  assert.match(week.label, /Breakfast 7:00 AM/);
  const empty = cell({ ...snapshot, summaries: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready", observances: [], services: [] },
  } }, false, false);
  assert.match(empty.html, /No published service/);
  assert.match(empty.html, /oc-symbol empty/);
  assert.doesNotMatch(empty.html, /Regular service|oc-symbol regular/);
  const missing = cell({ ...snapshot, summaries: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready" },
  } }, false, false);
  assert.match(missing.label, /Not loaded/);
  assert.doesNotMatch(missing.html, /Regular service|No published service/);
});

test("a review marker is not counted again as an ordinary compact service", () => {
  const data: Snapshot = { ...snapshot, summaries: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready", observances: [],
      services: [{ title: "Holiday retail", kind: "period", clock: "11 AM", state: "review" }] },
  } };
  const { html } = cell(data, false, true);
  assert.deepEqual(extras(html), ["", ""]);
  assert.match(html, /oc-symbol review/);
  assert.doesNotMatch(html, /oc-symbol regular|oc-symbol period/);
});

test("manager legend uses distinct regular and empty symbols", () => {
  const html = render({
    ...snapshot,
    days: {
      "2027-01-08": {
        date: "2027-01-08", placeId: "SPACE:counter", observances: [], status: "ready", coverage: "available",
        rows: [{ id: "lunch", title: "Lunch", kind: "lunch", start: 690, end: 780, clock: "11:30 AM", until: "1 PM" }],
      },
    },
  });
  assert.match(html, /oc-details oc-details-solo/);
  const legend = html.match(/<div class="oc-legend">([\s\S]*?)<\/div>/)?.[1] ?? "";
  const regular = legend.match(/<span class="regular">([\s\S]*?)<\/span>/)?.[1] ?? "";
  const empty = legend.match(/<span class="empty">([\s\S]*?)<\/span>/)?.[1] ?? "";
  assert.match(legend, /Regular service/);
  assert.match(legend, /No published service/);
  assert.match(regular, /oc-symbol regular/);
  assert.match(empty, /oc-symbol empty/);
  assert.notEqual(regular, empty);
});
