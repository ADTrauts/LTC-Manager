import assert from "node:assert/strict";
import test from "node:test";

import { occurrenceDates, parseCalendarDraft } from "./validation";

const base = { title: "  Lunch setup  ", date: "2028-02-28", start: "10:15" };
const meeting = { ...base, kind: "meeting", location: "Main kitchen", end: "10:45" } as const;
const request = {
  ...base, kind: "request", location: "Retail", organizer: "Food and Nutrition",
  recipient: "Plant", instructions: "  Set out two tables.  ",
} as const;
const reminder = { ...base, kind: "reminder" } as const;

test("Calendar input strips inactive form state, template references and empty optional fields", () => {
  const parsed = parseCalendarDraft({
    ...meeting, templateId: "copy_01", attendees: "  Leads  ", note: "  First\r\nNext  ",
    guests: 7, support: false, recipient: "Plant", instructions: "hidden", organizer: "  ",
  });
  assert.deepEqual(parsed, {
    ...meeting, title: "Lunch setup", note: "First\nNext", attendees: "Leads", support: false, repeat: "once",
  });
  assert.deepEqual(parseCalendarDraft(JSON.parse(JSON.stringify(parsed))), parsed);
});

test("Untrusted form values cannot grant authority or persist hidden response data", () => {
  for (const bad of [
    null, [], "meeting", 1, new Date(), Object.create(meeting),
    JSON.parse('{"__proto__":{}}'), { ...meeting, facilityId: "foreign" }, { ...meeting, ownerId: "other" },
    { ...meeting, operatorPeriodId: null }, { ...meeting, state: "accepted" }, { ...meeting, support: "false" },
    { ...meeting, kind: "other" }, { ...meeting, visibility: "personal" }, { ...meeting, repeat: "forever" },
    { ...meeting, title: { html: "Lunch" } }, { ...meeting, templateId: "../other" },
  ]) assert.equal(parseCalendarDraft(bad), null);
});

test("Civil dates, clock times and end times require an unambiguous same-day interval", () => {
  for (const date of ["2027-02-29", "2028-04-31", "2027-1-01", "2027-01-07T12:00:00Z", "0000-02-29"]) {
    assert.equal(parseCalendarDraft({ ...meeting, date }), null);
  }
  for (const start of ["9:15", "09:60", "24:00", "00:00Z", "-1:15", "09:15:00", ""]) {
    assert.equal(parseCalendarDraft({ ...meeting, start }), null);
  }
  for (const end of [meeting.start, "00:30", undefined]) assert.equal(parseCalendarDraft({ ...meeting, end }), null);
  assert.ok(parseCalendarDraft({ ...meeting, date: "2028-02-29" }));
});

test("Text and guest counts follow the composer bounds without implicit conversions", () => {
  const event = { ...meeting, kind: "event", guests: 5000 };
  assert.equal(parseCalendarDraft(event)?.guests, 5000);
  for (const guests of [0, -1, 2.1, NaN, Infinity, 5001, "2", null]) {
    assert.equal(parseCalendarDraft({ ...event, guests }), null);
  }
  for (const title of ["  ", "x\u0000y", "a\nb", "a\u007fb", "x\ud800y", "x".repeat(91)]) {
    assert.equal(parseCalendarDraft({ ...meeting, title }), null);
  }
  assert.equal(parseCalendarDraft({ ...meeting, location: " " }), null);
  for (const [field, n] of Object.entries({
    title: 90, location: 100, organizer: 120, attendees: 180, note: 550,
  })) {
    assert.ok(parseCalendarDraft({ ...meeting, [field]: "x".repeat(n) }));
    assert.equal(parseCalendarDraft({ ...meeting, [field]: "x".repeat(n + 1) }), null);
  }
});

test("Personal reminders stay personal by default and carry no recipient or meeting fields", () => {
  assert.deepEqual(parseCalendarDraft({ ...reminder, recipient: "Ops", attendees: "Team", end: "10:30" }),
    { ...reminder, title: "Lunch setup", support: false, visibility: "personal" });
  assert.equal(parseCalendarDraft({ ...reminder, visibility: "team" })?.visibility, "team");
  assert.equal(parseCalendarDraft({ ...reminder, visibility: "everyone" }), null);
  assert.equal(parseCalendarDraft({ ...reminder, support: true }), null);
  assert.deepEqual(occurrenceDates(reminder), [base.date]);
});

test("Support entries require two departments, instructions and a valid deadline", () => {
  assert.deepEqual(parseCalendarDraft({ ...request, note: "old", deliveryTime: "10:00" }),
    { ...request, title: "Lunch setup", support: true, instructions: "Set out two tables." });
  for (const changes of [
    { recipient: "  " }, { organizer: "   " }, { recipient: "  FOOD AND NUTRITION" }, { instructions: "" },
    { instructions: "x".repeat(551) }, { recipient: "x".repeat(121) }, { support: false },
  ]) assert.equal(parseCalendarDraft({ ...request, ...changes }), null);
  const supported = { ...request, ...meeting, support: true };
  assert.ok(parseCalendarDraft({ ...supported, deliveryTime: "10:15" }));
  assert.equal(parseCalendarDraft(supported), null);
  assert.equal(parseCalendarDraft({ ...supported, deliveryTime: "10:16" }), null);
  assert.equal(parseCalendarDraft({ ...supported, deliveryTime: "09:00", repeat: "weekly" }), null);
});

test("Meeting series use civil-day arithmetic across leap days, daylight time and year boundaries", () => {
  assert.deepEqual(occurrenceDates(meeting), ["2028-02-28"]);
  assert.deepEqual(occurrenceDates({ ...meeting, repeat: "daily" }),
    ["2028-02-28", "2028-02-29", "2028-03-01", "2028-03-02", "2028-03-03"]);
  assert.deepEqual(occurrenceDates({ ...meeting, date: "2027-03-07", repeat: "weekly" }),
    ["2027-03-07", "2027-03-14", "2027-03-21", "2027-03-28"]);
  assert.deepEqual(occurrenceDates({ ...meeting, date: "2027-12-22", repeat: "biweekly" }),
    ["2027-12-22", "2028-01-05", "2028-01-19", "2028-02-02"]);
  assert.deepEqual(occurrenceDates({ ...meeting, date: "9999-12-31", repeat: "daily" }), []);
});
