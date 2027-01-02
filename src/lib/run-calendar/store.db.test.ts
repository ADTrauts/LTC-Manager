import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";

import type { Selection } from "@/components/operational-calendar/calendar-model";
import type { CalendarDraft } from "@/components/operational-calendar/calendar-composer";
import type { FacilitySession } from "@/lib/auth";
import { runCalendarDepartmentChoice } from "@/lib/calendar-preview/authority";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import {
  calendarPreviewOperationalState,
  createCalendarPreviewFixture,
} from "../../../tests/fixtures/calendar-preview";
import { readCalendarEntries, saveCalendarChange } from "./store";

const url = process.env.VERIFY_DATABASE_URL;
if (url) assertDisposableDatabaseUrl(url);
const skip = url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.";
// Wednesday at 9 PM in the fixture's America/New_York, already Thursday in UTC.
const now = new Date("2027-01-07T02:00:00Z");
const today = "2027-01-06";
const tomorrow = "2027-01-07";
type Fixture = Awaited<ReturnType<typeof createCalendarPreviewFixture>>;

async function withFacility(body: (db: PrismaClient, f: Fixture) => Promise<void>) {
  assertDisposableDatabaseUrl(url);
  const previous = {
    VSSYL_MANAGER_CALENDAR_ENABLED: process.env.VSSYL_MANAGER_CALENDAR_ENABLED,
    CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED: process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED,
    BILLING_ENTITLEMENTS_ENABLED: process.env.BILLING_ENTITLEMENTS_ENABLED,
  };
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    process.env.VSSYL_MANAGER_CALENDAR_ENABLED = "true";
    process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = "true";
    process.env.BILLING_ENTITLEMENTS_ENABLED = "true";
    await body(db, await createCalendarPreviewFixture(db, now));
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await db.$disconnect();
  }
}

async function colleague(db: PrismaClient, f: Fixture, role: "MANAGER" | "STAFF"): Promise<FacilitySession> {
  const { facilityId, departmentId } = f;
  const roleRow = await db.role.upsert({ where: { key: role }, update: {}, create: { key: role, name: role } });
  const user = await db.user.create({
    data: { facilityId, roleId: roleRow.id, email: randomUUID() + "@example.test", displayName: "Calendar " + role },
  });
  await db.userFacilityAccess.create({
    data: {
      userId: user.id, facilityId,
      rolePeriods: { create: { roleKey: role, startsAt: new Date("2027-01-01T00:00:00Z") } },
    },
  });
  await db.employee.create({
    data: {
      facilityId, userId: user.id, firstName: "Calendar", lastName: role,
      primaryDepartmentId: departmentId, roleType: role,
    },
  });
  return {
    ...f.session, uid: user.id, role, name: user.displayName,
    email: user.email, sessionVersion: user.sessionVersion,
  };
}

function meeting(changes: Partial<CalendarDraft> = {}): CalendarDraft {
  return {
    kind: "meeting", date: tomorrow, title: "Morning huddle", start: "09:00", end: "09:30",
    location: "Main kitchen", repeat: "once", support: false, ...changes,
  };
}

test("All departments offers only the current administrator's authorized Calendar without changing scope", { skip }, () =>
  withFacility(async (db, f) => {
    const all = { showAllDepartmentNav: true, activeDepartmentId: null, activeOperationalDepartmentKey: null };
    const choice = (session: FacilitySession) => runCalendarDepartmentChoice(session, all, db, now);
    const admin = { ...f.session, role: "FACILITY_ADMINISTRATOR" as const };
    assert.equal(await choice(f.session), null);
    assert.equal(await choice(admin), null, "session role alone grants no access");
    const access = await db.userFacilityAccess.findFirstOrThrow({
      where: { userId: f.session.uid, facilityId: f.facilityId },
    });
    await db.userFacilityRolePeriod.updateMany({
      where: { userFacilityAccessId: access.id }, data: { roleKey: "FACILITY_ADMINISTRATOR" },
    });
    const evs = await db.department.create({
      data: { facilityId: f.facilityId, key: "EVS", name: "First department", sortOrder: 1 },
    });
    const before = await calendarPreviewOperationalState(db, f);
    assert.deepEqual(await choice(admin), { id: f.departmentId, name: "Food and Nutrition" });
    assert.equal(await runCalendarDepartmentChoice(admin, {
      ...all, showAllDepartmentNav: false, activeDepartmentId: evs.id, activeOperationalDepartmentKey: evs.key,
    }, db, now), null);
    assert.equal(await choice({ ...admin, authMethod: "QUICK_PIN" }), null);
    process.env.VSSYL_MANAGER_CALENDAR_ENABLED = "false";
    assert.equal(await choice(admin), null);
    process.env.VSSYL_MANAGER_CALENDAR_ENABLED = "true";
    assert.deepEqual(await calendarPreviewOperationalState(db, f), before);
    await db.department.update({ where: { id: f.departmentId }, data: { showInEmployeeApp: false } });
    assert.equal(await choice(admin), null);
  }),
);

function create(values: CalendarDraft) {
  return { action: "create", requestId: randomUUID(), values };
}

function calendar(db: PrismaClient, f: Fixture, session = f.session) {
  async function read(selection: Partial<Selection> = {}) {
    const result = await readCalendarEntries(session, f.departmentId, {
      date: tomorrow, view: "Day", placeId: null, ...selection,
    }, db, now);
    assert.equal(result.status, "ready");
    return result;
  }
  const save = async (change: unknown, asOf = now) =>
    (await saveCalendarChange(session, f.departmentId, change, db, asOf)).status;
  return { read, save };
}

test("Run persists a meeting once, rejects changed retries, and leaves operations alone", { skip }, () =>
  withFacility(async (db, f) => {
    const before = await calendarPreviewOperationalState(db, f);
    const { save, read } = calendar(db, f);
    const change = create(meeting());
    assert.equal(await save(change), "saved");
    assert.equal(await save(change), "saved");
    assert.equal(await save({ ...change, values: meeting({ title: "Changed retry" }) }), "conflict");
    // A new Prisma client must see the committed row independently.
    const fresh = new PrismaClient({ datasources: { db: { url } } });
    try {
      const { entries } = await calendar(fresh, f).read();
      assert.equal(entries.length, 1);
      assert.equal(entries[0].values.title, "Morning huddle");
      assert.equal(entries[0].values.date, tomorrow);
      assert.equal(entries[0].canCancel, true);
    } finally {
      await fresh.$disconnect();
    }
    assert.equal((await read({ date: today })).entries.length, 0);
    assert.equal((await read({ placeId: "SPACE:" + f.retail.id })).entries.length, 0);
    assert.deepEqual(await calendarPreviewOperationalState(db, f), before);
  }),
);

test("Only the organizer can cancel a single occurrence and retries cannot resurrect it", { skip }, () =>
  withFacility(async (db, f) => {
    const owner = calendar(db, f);
    const other = calendar(db, f, await colleague(db, f, "MANAGER"));
    const series = create(meeting({ repeat: "weekly" }));
    assert.equal(await owner.save(series), "saved");
    assert.equal(await owner.save(series), "saved");
    const next = { date: "2027-01-14" };
    assert.deepEqual((await owner.read({ view: "Month" })).entries.map(e => e.values.date), [
      "2027-01-07", "2027-01-14", "2027-01-21", "2027-01-28",
    ]);
    const [first] = (await owner.read()).entries;
    const following = (await owner.read(next)).entries;
    assert.equal(following.length, 1);
    assert.notEqual(first.id, following[0].id);
    const cancel = { action: "cancel", id: first.id, date: tomorrow };
    assert.equal((await other.read()).entries[0].canCancel, false);
    assert.equal(await other.save(cancel), "denied");
    assert.equal(await owner.save({ ...cancel, date: next.date }), "denied");
    assert.equal((await owner.read()).entries.length, 1);
    assert.equal(await owner.save(cancel), "saved");
    assert.equal((await other.read()).entries.length, 0);
    assert.equal(await owner.save(series), "conflict");
    assert.equal((await owner.read()).entries.length, 0);
    assert.equal((await owner.read(next)).entries[0].id, following[0].id);
    const where = { ownerId: f.session.uid, seriesId: series.requestId };
    assert.equal(await db.runCalendarEntry.count({ where: { ...where, cancelledAt: { not: null } } }), 1);
  }),
);

test("Personal reminders and saved templates stay private while department reminders are shared", { skip }, () =>
  withFacility(async (db, f) => {
    const owner = calendar(db, f);
    const other = calendar(db, f, await colleague(db, f, "MANAGER"));
    const reminder = { kind: "reminder", date: tomorrow, start: "10:00" } as const;
    assert.equal(await owner.save(create({ ...reminder, title: "Personal call", visibility: "personal" })), "saved");
    assert.equal(await owner.save(create({ ...reminder, title: "Check stock", visibility: "team" })), "saved");
    const template = { action: "template", name: "Daily briefing", values: meeting() };
    assert.equal(await owner.save(template), "saved");
    assert.equal(await owner.save(template), "saved");
    assert.equal(await owner.save({ ...template, values: meeting({ title: "Overwrite" }) }), "conflict");
    assert.equal((await owner.read({ date: today })).templates[0].values.date, today);
    const mine = await owner.read({ view: "Week" });
    assert.deepEqual(mine.entries.map(e => e.values.title).sort(), ["Check stock", "Personal call"]);
    assert.equal(mine.templates.length, 1);
    assert.equal(mine.templates[0].name, template.name);
    assert.equal(mine.templates[0].values.title, template.values.title);
    const shared = await other.read({ view: "Month" });
    assert.deepEqual(shared.entries.map(e => e.values.title), ["Check stock"]);
    assert.equal(shared.templates.length, 0);
    assert.equal(await other.save({ ...template, values: meeting({ title: "Other manager" }) }), "saved");
    assert.equal((await owner.read()).templates[0].values.title, template.values.title);
    assert.equal((await other.read()).templates[0].values.title, "Other manager");
  }),
);

test("Run denies staff, stale privileges, PIN and cross-facility access on both reads and writes", { skip }, () =>
  withFacility(async (db, f) => {
    const foreign = await createCalendarPreviewFixture(db, now);
    const staff = await colleague(db, f, "STAFF");
    const owner = calendar(db, f);
    assert.equal(await owner.save(create(meeting())), "saved");
    const [entry] = (await owner.read()).entries;
    const cancel = { action: "cancel", id: entry.id, date: tomorrow };
    const selection = { date: tomorrow, view: "Day", placeId: null } as const;
    const forbidden: FacilitySession[] = [
      staff, { ...staff, role: "MANAGER" }, { ...f.session, authMethod: "QUICK_PIN" }, foreign.session,
    ];
    for (const actor of forbidden) {
      const restricted = calendar(db, f, actor);
      assert.equal((await readCalendarEntries(actor, f.departmentId, selection, db, now)).status, "denied");
      assert.equal(await restricted.save(create(meeting())), "denied");
      assert.equal(await restricted.save(cancel), "denied");
    }
    const outside = calendar(db, foreign);
    assert.equal((await outside.read()).entries.length, 0);
    assert.equal(await outside.save(cancel), "denied");
    assert.equal(await owner.save({ action: "update", id: entry.id, values: meeting() }), "invalid");
    assert.equal((await owner.read()).entries.length, 1);
    process.env.VSSYL_MANAGER_CALENDAR_ENABLED = "false";
    assert.equal((await readCalendarEntries(f.session, f.departmentId, selection, db, now)).status, "denied");
    assert.equal(await owner.save(create(meeting())), "denied");
  }),
);

test("Run validates the facility clock and disallows backdating, forged fields and late cancellation", { skip }, () =>
  withFacility(async (db, f) => {
    const { save, read } = calendar(db, f);
    for (const values of [
      meeting({ end: "08:59" }), meeting({ date: "2027-02-29" }), meeting({ date: "2027-01-05" }),
      meeting({ date: "2027-03-14", start: "02:30", end: "03:45" }), // DST gap in New York.
      meeting({ date: today, start: "20:30", end: "21:30" }), { ...meeting(), ownerId: randomUUID() },
    ]) assert.equal(await save(create(values)), "invalid");
    assert.equal(await db.runCalendarEntry.count({ where: { facilityId: f.facilityId } }), 0);
    assert.equal(await save(create(meeting({ date: today, start: "21:15", end: "21:30" }))), "saved");
    const [entry] = (await read({ date: today })).entries;
    assert.equal(entry.canCancel, true);
    const atStart = new Date("2027-01-07T02:15:00Z");
    assert.equal(await save({ action: "cancel", id: entry.id, date: today }, atStart), "denied");
    assert.equal((await db.runCalendarEntry.findUniqueOrThrow({ where: { id: entry.id } })).cancelledAt, null);
  }),
);

test("A later handoff blocks the entire series without losing an eligible single meeting", { skip }, () =>
  withFacility(async (db, f) => {
    const vendor = await db.organization.create({ data: { name: "Calendar vendor " + randomUUID() } });
    await db.departmentOperatorRelationship.create({
      data: {
        departmentId: f.departmentId, organizationId: vendor.id,
        effectiveFrom: new Date("2027-01-14T00:00:00Z"),
      },
    });
    const { save, read } = calendar(db, f);
    assert.equal(await save(create(meeting())), "saved");
    const repeat = create(meeting({ title: "Crosses handoff", repeat: "weekly" }));
    assert.equal(await save(repeat), "denied");
    assert.equal(await db.runCalendarEntry.count({
      where: { ownerId: f.session.uid, seriesId: repeat.requestId },
    }), 0);
    assert.deepEqual((await read()).entries.map(e => e.values.title), ["Morning huddle"]);
  }),
);

test("Events and service requests remain Calendar records without changing service or notifying another team", { skip }, () =>
  withFacility(async (db, f) => {
    const before = await calendarPreviewOperationalState(db, f);
    const { save, read } = calendar(db, f);
    const request: CalendarDraft = {
      kind: "request", date: tomorrow, title: "Table setup", start: "10:30", location: "Dining room",
      organizer: "Food and Nutrition", recipient: "Plant Operations", instructions: "Set out six tables.",
    };
    assert.equal(await save(create({ ...request, organizer: "Wrong department" })), "invalid");
    assert.equal(await save(create(request)), "saved");
    assert.equal(await save(create({
      kind: "event", date: tomorrow, title: "Resident social", start: "11:00",
      end: "12:00", location: "Dining room", guests: 16,
    })), "saved");
    const { entries } = await read();
    assert.deepEqual(entries.map(e => e.values.kind), ["request", "event"]);
    assert.equal(entries[0].values.recipient, request.recipient);
    assert.equal(entries[1].values.guests, 16);
    assert.deepEqual(await calendarPreviewOperationalState(db, f), before);
  }),
);
