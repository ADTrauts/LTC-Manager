import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { managerCalendarHref } from "./calendar-model";

import type { Selection, Snapshot } from "./calendar-model";
import { OperationalCalendar } from "./operational-calendar";

const date = "2027-01-07";
const selection: Selection = { date, placeId: null, view: "Week" };
const snapshot: Snapshot = {
  revision: "r1",
  today: "2027-01-06",
  timezone: "America/New_York",
  department: "Food and Nutrition",
  places: [
    { id: "UNIT:retail", label: "Retail" },
    { id: "SPACE:counter", label: "Retail counter" },
    { id: "SPACE:cafe", label: "Cafe" },
  ],
  placeId: null,
  timesLabel: "Service times",
  days: {
    [date]: {
      date,
      placeId: null,
      observances: [],
      status: "ready",
      coverage: "available",
      rows: [{
        id: "period:retail-short",
        title: "Holiday retail",
        kind: "period",
        start: 660,
        end: 780,
        clock: "11 AM",
        until: "1 PM",
        staffing: "1 Cook required",
      }],
      highlights: [{ title: "Approved", hours: "Holiday retail · 11 AM – 1 PM" }],
    },
  },
};

const unexpected = () => assert.fail("No action should run during render");
const body = (markup: string) => markup.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, "");

function render(data = snapshot, selected = selection, manager = true) {
  return body(renderToStaticMarkup(
    <OperationalCalendar
      snapshot={data}
      selection={selected}
      onSelect={unexpected}
      {...(manager ? { managerView: { minDate: date } } : {})}
    />,
  ));
}

test("manager mode returns to Tomorrow and does not offer Add event or a comparison plan", () => {
  const html = render();
  assert.match(html, /Tomorrow/);
  assert.match(html, /Future dates only/);
  assert.match(html, /Holiday retail/);
  assert.match(html, /aria-label="Holiday retail · 11 AM · Until 1 PM · 1 Cook required"/);
  assert.doesNotMatch(html, /<small>[^<]*1 Cook required/);
  assert.match(html, /Approved/);
  assert.doesNotMatch(html, /Add event|View plan details|No events|Withdrawn|Valentine|<form/);
});

test("standalone Calendar keeps Today when manager options are absent", () => {
  const html = render(snapshot, selection, false);
  assert.match(html, />Today</);
  assert.doesNotMatch(html, /Tomorrow|Future dates only/);
});

test("a current date in manager mode never shows tomorrow under another heading", () => {
  const html = render(snapshot, { ...selection, date: "2027-01-06" });
  assert.match(html, /future dates/i);
  assert.doesNotMatch(html, /Holiday retail/);
});

test("coverage failure keeps hours and removes staffing from markup", () => {
  const failed = {
    ...snapshot,
    days: {
      [date]: {
        ...snapshot.days[date]!,
        coverage: "unavailable" as const,
        rows: [{
          id: "period:retail-short",
          title: "Holiday retail",
          kind: "period" as const,
          start: 660,
          end: 780,
          clock: "11 AM",
          until: "1 PM",
        }],
        highlights: [{ title: "Approved", hours: "Holiday retail · 11 AM – 1 PM" }],
      },
    },
  };
  const html = render(failed);
  assert.match(html, /Coverage unavailable/);
  assert.match(html, /Holiday retail/);
  assert.doesNotMatch(html, /Cook/);
});

test("an ordinary published day keeps both breakfasts in the timeline and omits generic filler", () => {
  const html = render({
    ...snapshot,
    days: {
      [date]: {
        date, placeId: null, observances: [], status: "ready", coverage: "available",
        rows: [
          { id: "b1", title: "Breakfast", kind: "breakfast", start: 390, end: 480, clock: "6:30 AM", until: "8 AM", place: "Diet Office", staffing: "2 Cooks required" },
          { id: "b2", title: "Breakfast", kind: "breakfast", start: 420, end: 510, clock: "7 AM", until: "8:30 AM", place: "3 locations", staffing: "1 Server required" },
          { id: "dinner", title: "Dinner", kind: "dinner", start: 990, end: 1080, clock: "4:30 PM", until: "6 PM", place: "4 locations" },
        ],
      },
    },
  });
  assert.match(html, /6:30 AM/);
  assert.match(html, /Diet Office/);
  assert.match(html, /7 AM/);
  assert.match(html, /3 locations/);
  assert.match(html, /Dinner/);
  assert.match(html, /4:30 PM/);
  assert.match(html, /aria-label="Breakfast · 7 AM · Until 8:30 AM · 3 locations · 1 Server required"/);
  assert.doesNotMatch(html, /<small>[^<]*Server required/);
  assert.doesNotMatch(html, /Published hours for this future date/);
  assert.doesNotMatch(html, /oc-chip breakfast/);
  assert.match(html, /Regular service/);
  assert.match(html, /Show meal times/);
  assert.match(html, /oc-details oc-details-solo/);
});

test("unavailable and empty days stay distinct from an unloaded date", () => {
  const unavailable = render({
    ...snapshot,
    days: { [date]: { date, placeId: null, observances: ["Founders Day"], status: "unavailable" } },
  });
  assert.match(unavailable, /Day unavailable/);
  assert.match(unavailable, /Founders Day/);
  const empty = render({
    ...snapshot,
    days: { [date]: { date, placeId: null, observances: [], status: "ready", coverage: "available", rows: [] } },
  });
  assert.match(empty, /No published service for this date and location/);
  const unloaded = render({ ...snapshot, days: {} });
  assert.match(unloaded, /Not loaded|hasn’t been loaded/);
});

test("navigation URLs keep view, date and exact place", () => {
  assert.equal(
    managerCalendarHref("/build/departments/dietary-a/calendar", {
      date, view: "Month", placeId: "SPACE:cafe",
    }),
    "/build/departments/dietary-a/calendar?date=2027-01-07&view=Month&place=SPACE%3Acafe",
  );
});

test("the Calendar host and pages stay read-only and keep Preview links", () => {
  const files = [
    "src/app/(protected)/build/departments/[departmentId]/calendar/page.tsx",
    "src/app/partner/calendar/page.tsx",
    "src/components/operational-calendar/manager-calendar-page.tsx",
    "src/components/operational-calendar/manager-calendar-client.tsx",
    "src/app/(protected)/admin/departments/[departmentId]/page.tsx",
    "src/app/partner/department/page.tsx",
    "src/app/(protected)/build/departments/[departmentId]/calendar-preview/page.tsx",
    "src/app/partner/calendar-preview/page.tsx",
  ].map((file) => readFileSync(join(process.cwd(), file), "utf8")).join("\n");
  assert.match(files, /VSSYL_MANAGER_CALENDAR_ENABLED|managerCalendarEnabled/);
  assert.match(files, /requirePartnerOperationalContext/);
  assert.match(files, /calendar-preview/);
  assert.doesNotMatch(files, /onAddEvent|localStorage|sessionStorage|CalendarComposer/);
  const client = readFileSync(join(process.cwd(), "src/components/operational-calendar/manager-calendar-client.tsx"), "utf8");
  assert.match(client, /router\.push/);
  assert.match(client, /managerView/);
});

test("a manager sees a review warning on the date, the service and the summary", () => {
  const day = snapshot.days[date]!;
  assert.equal(day.status, "ready");
  const data: Snapshot = { ...snapshot, days: { [date]: {
    ...day, rows: [{ ...day.rows[0]!, note: "Needs review", state: "review" }],
    highlights: [{ state: "review", title: "Needs review", hours: "Holiday retail" }],
  } } };
  const html = render(data);
  assert.match(html, /oc-chip review/);
  assert.match(html, /oc-state review/);
  assert.match(html, /data-state="review"/);
  assert.doesNotMatch(html, /View plan details/);
});

test("the manager cannot select an earlier day and a folded clock keeps its agenda", () => {
  const week = render();
  assert.match(week, /aria-label="Previous week"[^>]*disabled/);
  assert.match(week, /aria-current="date"[^>]*disabled/);
  const day = snapshot.days[date]!;
  assert.equal(day.status, "ready");
  const data: Snapshot = { ...snapshot, days: { [date]: { ...day,
    rows: [{ ...day.rows[0]!, textOnly: true, clock: "1:25 AM · UTC-05:00" }],
  } } };
  const html = render(data, { ...selection, view: "Day" });
  assert.match(html, /UTC-05:00/);
  assert.doesNotMatch(html, /class="oc-card oc-rail"/);
});
