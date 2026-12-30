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
    assert.match(text, /\+\d+ more/);
    assert.match(html, /oc-symbol review/);
    assert.match(label, /Retail 11 1 PM Needs review/);
    assert.equal(text.split("11 AM").length - 1, week ? 3 : 0);
    assert.equal(text.includes("1 PM"), week);
  }
  const outage = cell({ ...data, days: {
    [key]: { date: key, placeId: snapshot.placeId, status: "ready", coverage: "unavailable",
      observances: ["First", "Second"], rows: services.map((row, i) => ({ ...row, id: String(i), start: 660 })) },
  } }, true, false);
  assert.match(outage.text, /CoverageUnavailable/);
  assert.match(outage.text, /Needs review/);
  assert.match(outage.label, /Coverage unavailable/);
});
