import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CalendarComposer } from "./calendar-composer";
import {
  dayAt, gridDates, markers, matchesScope, move, railFor, shiftDate, validDate,
  type CalendarDay, type Entry, type Plan, type Selection, type Snapshot,
} from "./calendar-model";
import { OperationalCalendar } from "./operational-calendar";

const date = "2027-01-07";
const selection: Selection = { date, placeId: null, view: "Week" };
const row: Entry = {
  id: "service", kind: "period", title: "Counter service", start: 600, end: 840,
  clock: "10 AM", until: "2 PM", staffing: "2 cooks", compare: true,
};
const point: Entry = { id: "independent", kind: "point", title: "Cooler check", start: 760, clock: "12:40 PM" };
const ready = {
  date, placeId: null, observances: [], status: "ready", rows: [row, point], coverage: "available",
} satisfies CalendarDay;
const plan: Plan = {
  title: "Counter hours", state: "proposed",
  usual: { hours: "10 to 2", staffing: "2 cooks" },
  alternative: { hours: "11 to 1", staffing: "1 cook" },
  hoursNote: "Two hours shorter", staffingNote: "One fewer cook",
};
const snapshot: Snapshot = {
  revision: "r1", department: "Market", today: "2027-01-06", timezone: "America/Chicago",
  places: [{ id: "east", label: "Side room" }], placeId: null, days: { [date]: ready },
};
const unexpected = () => assert.fail("No action should run during render");
const body = (markup: string) => markup.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, "");
function render(data = snapshot, selected = selection, add = false) {
  return body(renderToStaticMarkup(
    <OperationalCalendar snapshot={data} selection={selected} onSelect={unexpected}
      {...(add ? { onAddEvent: unexpected } : {})} />,
  ));
}
function show(day: CalendarDay, view: Selection["view"] = "Week") {
  return render({ ...snapshot, days: { [date]: day } }, { ...selection, view });
}

test("civil dates reject rollover and noncanonical keys", () => {
  assert.ok(validDate("2028-02-29"));
  for (const bad of ["2027-02-29", "2027-2-01", "2027-01-07T00:00Z", "2027-04-31"]) {
    assert.equal(validDate(bad), false);
  }
});

test("navigation clamps leap months and moves across DST by civil day", () => {
  assert.equal(move({ ...selection, date: "2028-01-31", view: "Month" }, 1), "2028-02-29");
  assert.equal(move({ ...selection, date: "2027-03-31", view: "Month" }, -1), "2027-02-28");
  assert.equal(move(selection, -1), "2026-12-31");
  assert.equal(shiftDate("2027-03-14", 1), "2027-03-15");
  assert.equal(move({ ...selection, date: "2027-11-07", view: "Day" }, 1), "2027-11-08");
});

test("month and week include complete Monday-first weeks", () => {
  const month = gridDates("2028-02-29", "Month");
  assert.equal(month.length, 35);
  assert.equal(month[0], "2028-01-31");
  assert.equal(month[34], "2028-03-05");
  assert.deepEqual(gridDates(date, "Week"), monthOfWeek());
  assert.deepEqual(gridDates(date, "Day"), [date]);
});
function monthOfWeek() {
  return ["04", "05", "06", "07", "08", "09", "10"].map(day => "2027-01-" + day);
}

test("a day never loaded does not claim service, withdrawal, approval or zero staffing", () => {
  const html = render({ ...snapshot, days: {} });
  assert.match(html, /Not loaded/);
  assert.doesNotMatch(html, /Regular service|No entries|Withdrawn|Approved|0 cooks|Day unavailable/);
  assert.deepEqual(markers(undefined), []);
});

test("an authorized empty read is distinct from a failure or a regular day", () => {
  const html = show({ ...ready, rows: [] });
  assert.match(html, /No entries for this date and location/);
  assert.doesNotMatch(html, /Regular service|Day unavailable|Coverage unavailable/);
});

test("a stale or ambiguous place cannot display the previous scope", () => {
  const scoped = { ...selection, placeId: "east" };
  const data = { ...snapshot, placeId: "east" };
  assert.equal(matchesScope(data, scoped), true);
  assert.equal(matchesScope({ ...data, places: [] }, scoped), false);
  assert.equal(matchesScope({ ...data, places: [...data.places, ...data.places] }, scoped), false);
  assert.equal(matchesScope({ ...snapshot, revision: "" }, selection), false);
  const html = render(snapshot, scoped, true);
  assert.match(html, /Calendar unavailable/);
  assert.doesNotMatch(html, /Counter service|Side room|Add event/);
});

test("a mismatched date or location under the correct map key is never displayed", () => {
  for (const bad of [{ ...ready, date: "2027-01-08" }, { ...ready, placeId: "east" }]) {
    const data = { ...snapshot, days: { [date]: bad } };
    assert.equal(dayAt(data, date), undefined);
    assert.doesNotMatch(render(data), /Counter service|Cooler check|Regular service/);
  }
});

test("ordinary hours and observances do not imply a plan decision", () => {
  const html = show({ ...ready, observances: ["Open house"] });
  assert.match(html, /Open house/);
  assert.match(html, /Counter service/);
  assert.match(html, /12:40 PM/);
  assert.doesNotMatch(html, /Approved|Proposed|Withdrawn|Needs review|Compare plans/);
});

test("a proposal keeps the usual hours in effect with a separate comparison", () => {
  const html = show({ ...ready, plan });
  assert.match(html, /class="oc-effect"><span>Usual hours<\/span><strong>10 to 2/);
  assert.match(html, /11 to 1[\s\S]*For comparison/);
  assert.match(html, /Compare plans/);
  assert.doesNotMatch(html, /<button[^>]*>Approve</);
});

test("approval and review identify the alternative in effect and preserve independent points", () => {
  for (const state of ["approved", "review"] as const) {
    const changed = { ...row, start: 660, end: 780, clock: "11 AM", until: "1 PM", staffing: "1 cook" };
    const html = show({ ...ready, rows: [changed, point], plan: { ...plan, state } });
    assert.match(html, /class="oc-effect"><span>Approved<\/span><strong>11 to 1/);
    assert.equal(html.includes("Needs review"), state === "review");
    assert.match(html, /Cooler check/);
  }
});

test("withdrawal is explicit, with no alternative carried forward", () => {
  const html = show({ ...ready, withdrawn: true });
  assert.match(html, /Withdrawn/);
  assert.match(html, /2 cooks/);
  assert.doesNotMatch(html, /11 to 1|Approved|Proposed/);
});

test("failed coverage hides row, comparison and highlight staffing but preserves hours", () => {
  const html = show({
    ...ready, coverage: "unavailable", plan,
    highlights: [{ title: "Front desk", hours: "Noon", staffing: "3 hosts" }],
  });
  assert.match(html, /Coverage unavailable/);
  assert.match(html, /10 to 2/);
  assert.match(html, /11 to 1/);
  assert.match(html, /Noon/);
  assert.doesNotMatch(html, /cooks?|3 hosts|One fewer/i);
});

test("unavailable service retains the authorized observance but no stale rows or comparison", () => {
  const failed = { ...ready, status: "unavailable" as const, observances: ["Open house"], plan };
  const html = show(failed, "Day");
  assert.match(html, /Day unavailable/);
  assert.match(html, /Open house/);
  assert.doesNotMatch(html, /Counter service|Cooler check|2 cooks|Compare plans|oc-track/);
});

test("time rail accounts for overnight placement and refuses misleading ranges", () => {
  const rail = railFor([{ ...row, start: 1410, end: 1510 }]);
  assert.ok(rail && rail.origin <= 1410 && rail.origin + rail.span >= 1510);
  assert.ok(rail.labels.some(t => t.endsWith("+1")));
  assert.equal(railFor([{ ...row, end: 590 }]), null);
  assert.equal(railFor([{ ...point, start: Number.NaN }]), null);
  assert.match(show(ready, "Day"), /oc-point/);
});

test("Week renders one selected date, supplied zone and optional draft entry only", () => {
  const html = render();
  assert.equal((html.match(/class="oc-cell"/g) ?? []).length, 7);
  assert.equal((html.match(/aria-current="date"/g) ?? []).length, 1);
  assert.match(html, /Thursday, January 7/);
  assert.match(html, /America\/Chicago/);
  assert.doesNotMatch(html, /Add event|<form|<a href=/);
  assert.match(render(snapshot, selection, true), /Add event/);
});

test("labels are escaped in date buttons, location options and agenda rows", () => {
  const title = '"><img src=x onerror=alert(1)>';
  const html = render({ ...snapshot, places: [{ id: "east", label: title }], days: {
    [date]: { ...ready, rows: [{ ...row, kind: "meeting", title }], observances: [title] },
  } });
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img|<script/);
});

test("the picker offers all five choices without exposing template contents or a sample organization", () => {
  const html = body(renderToStaticMarkup(
    <CalendarComposer date={date} templates={[{
      id: "private-template", name: "Private sample", description: "Not in the menu",
      values: { kind: "event", title: "Private draft", date, start: "12:00" },
    }]} onContinue={unexpected} onClose={unexpected} />,
  ));
  for (const choice of ["Meeting", "Event", "Service request", "Reminder", "From template"]) {
    assert.ok(html.includes("<b>" + choice + "</b>"));
  }
  assert.doesNotMatch(html, /Private sample|Private draft|private-template|Activities|Dietary|Valentine|Terrace View|<form/);
});

test("only an actual review decision can set the review marker", () => {
  for (const html of [
    show({ ...ready, coverage: "unavailable" }),
    show({ date, placeId: null, status: "unavailable", observances: [] }),
  ]) {
    assert.match(html, /class="oc-chip unavailable"/);
    assert.doesNotMatch(html, /Needs review|oc-chip review/);
  }
  const active = show({ ...ready, coverage: "unavailable", plan: { ...plan, state: "review" } });
  assert.match(active, /oc-chip review/);
  assert.match(active, /oc-chip unavailable/);
  assert.doesNotMatch(active, /2 cooks|1 cook/);
});

test("a withdrawal and a plan cannot both be in effect", () => {
  for (const state of ["proposed", "approved", "review"] as const) {
    const html = show({ ...ready, withdrawn: true, plan: { ...plan, state } });
    assert.match(html, /Day unavailable/);
    assert.doesNotMatch(html, /Usual hours apply|In effect|2 cooks|Approved|Counter service/);
  }
  assert.match(show({ ...ready, withdrawn: true }), /class="oc-chip withdrawn"/);
});

test("an independent event on an unavailable day cannot reintroduce a stale operating plan", () => {
  const event = { id: "h", kind: "meeting" as const, title: "Leads huddle", start: 570, clock: "9:30 AM" };
  const failed = { ...ready, plan, status: "unavailable" as const, events: [event] };
  const html = show(failed, "Day");
  assert.match(html, /Day unavailable/);
  assert.match(html, /Leads huddle/);
  assert.doesNotMatch(html, /2 cooks|Counter service|Cooler check|Compare plans|oc-track/);
  assert.match(show(failed, "Month"), /Leads huddle/);
});

test("an observance on an unloaded date does not imply service", () => {
  const html = show({ date, placeId: null, observances: ["Local holiday"], status: "unloaded" });
  assert.match(html, /Local holiday/);
  assert.match(html, /Service hours haven’t been loaded/);
  assert.doesNotMatch(html, /No entries|Needs review|regular service|Day unavailable/i);
});

test("location changes cannot carry over a separately loaded event", () => {
  const event = { id: "m", title: "Private huddle", kind: "meeting" as const, start: 540, clock: "9 AM" };
  const html = show({ date, placeId: "east", status: "unavailable", events: [event], observances: [] });
  assert.doesNotMatch(html, /Private huddle/);
});

test("day chart controls retain exact service and Key Point times even in compact layouts", () => {
  const html = show(ready, "Day");
  assert.match(html, /aria-label="Counter service · 10 AM · 2 PM"/);
  assert.match(html, /aria-label="Cooler check · 12:40 PM"/);
});
