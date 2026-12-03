import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { PrismaClient, RoleKey } from "@prisma/client";
import bcrypt from "bcryptjs";

import { FACILITY_OPERATIONS_PAUSED_MESSAGE, facilityPauseAllowsMutation } from "@/lib/facility-operations-suspension";
import { changeFacilityOperationsSuspension } from "@/lib/harbor-console/facility-suspension";
import { createHarborSessionToken, verifyHarborSessionToken } from "@/lib/harbor-console/session";

import { grantUserFacilityAccess, restoreUserFacilityAccess, revokeUserFacilityAccess } from "@/lib/facility-access";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import { federalHolidayReferencesForYear } from "./federal-holidays";
import {
  changeObservance,
  DateContextError,
  getDateContextAccess,
  loadObservanceWorkspace,
  readDateContext,
  setDateDrafter,
} from "./service";

const url = process.env.VERIFY_DATABASE_URL;
if (url) assertDisposableDatabaseUrl(url);
const skip = url ? false : "requires a migrated disposable VERIFY_DATABASE_URL";
const referenceYear = 2027;
const ordinary = { kind: "ordinary", observances: [] };

async function member(db: PrismaClient, facilityId: string, roleKey: RoleKey, displayName: string) {
  const role = await db.role.upsert({ where: { key: roleKey }, update: {}, create: { key: roleKey, name: roleKey } });
  const user = await db.user.create({
    data: {
      facilityId, roleId: role.id, displayName, email: `cal03-${randomUUID()}@example.test`,
      emailVerifiedAt: new Date(), passwordHash: "unused-in-service-test",
    },
  });
  const access = await db.userFacilityAccess.create({ data: { facilityId, userId: user.id } });
  const period = await db.userFacilityRolePeriod.create({
    data: { userFacilityAccessId: access.id, roleKey, startsAt: new Date("2020-01-01T00:00:00Z") },
  });
  return { actor: { facilityId, actorUserId: user.id }, periodId: period.id, userId: user.id };
}

async function facility(db: PrismaClient) {
  const row = await db.facility.create({
    data: {
      displayName: `CAL-03 ${randomUUID()}`, timezone: "America/Los_Angeles",
      organization: { create: { name: "Calendar test organization" } },
    },
  });
  const admin = await member(db, row.id, RoleKey.FACILITY_ADMINISTRATOR, "Facility Administrator");
  const manager = await member(db, row.id, RoleKey.MANAGER, "Department manager");
  return { facilityId: row.id, admin, manager };
}

async function run(body: (db: PrismaClient, f: Awaited<ReturnType<typeof facility>>) => Promise<void>) {
  assert.ok(url);
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    await body(db, await facility(db));
  } finally {
    await db.$disconnect();
  }
}

function observance(serviceDate = "2027-07-05") {
  return { occurrenceId: randomUUID(), expectedRevision: 0, serviceDate, label: "Facility observance" };
}

function denied(operation: Promise<unknown>) {
  return assert.rejects(operation, (error) => error instanceof DateContextError && error.code === "FORBIDDEN");
}

test("private facility drafts require an explicit designation; publication, facility isolation and role losses are enforced", { skip }, () =>
  run(async (db, f) => {
    const sister = await facility(db);
    const colleague = await member(db, f.facilityId, RoleKey.MANAGER, "Other drafter");
    const draft = observance();
    const draftCommand = { ...f.manager.actor, ...draft, action: "DRAFT" as const };
    const editor = { ...f.admin.actor, userId: f.manager.userId };
    const managerWorkspace = { ...f.manager.actor, year: referenceYear };
    const day = { ...f.manager.actor, serviceDate: draft.serviceDate };

    assert.equal(await getDateContextAccess(db, f.manager.actor), "MEMBER");
    await denied(changeObservance(db, draftCommand));
    await denied(loadObservanceWorkspace(db, managerWorkspace));
    await denied(setDateDrafter(db, { ...f.manager.actor, userId: colleague.userId, enabled: true }));
    await assert.rejects(setDateDrafter(db, { ...sister.admin.actor, userId: f.manager.userId, enabled: true }), DateContextError);
    await denied(readDateContext(db, { ...day, facilityId: sister.facilityId }));
    assert.deepEqual(await readDateContext(db, day), ordinary);

    await setDateDrafter(db, { ...editor, enabled: true });
    await setDateDrafter(db, { ...f.admin.actor, userId: colleague.userId, enabled: true });
    assert.equal(await getDateContextAccess(db, f.manager.actor), "DRAFTER");
    const created = await changeObservance(db, draftCommand);
    assert.equal(created.number, 1);
    assert.equal((await loadObservanceWorkspace(db, managerWorkspace)).observances[0]?.id, draft.occurrenceId);
    assert.deepEqual((await loadObservanceWorkspace(db, { ...colleague.actor, year: referenceYear })).observances, []);
    await denied(changeObservance(db, { ...colleague.actor, ...draft, expectedRevision: 1, action: "DRAFT", label: "Changed by colleague" }));
    await denied(changeObservance(db, { ...draftCommand, expectedRevision: 1, action: "PUBLISH" }));
    assert.deepEqual(await readDateContext(db, day), ordinary);
    await setDateDrafter(db, { ...editor, enabled: false });
    await denied(changeObservance(db, draftCommand));
    await denied(loadObservanceWorkspace(db, managerWorkspace));

    const published = await changeObservance(db, { ...f.admin.actor, ...draft, expectedRevision: 1, action: "PUBLISH" });
    assert.equal(published.actorUserId, f.admin.userId);
    assert.equal((await readDateContext(db, day)).kind, "classified");
    assert.deepEqual(await readDateContext(db, { ...sister.admin.actor, serviceDate: draft.serviceDate }), ordinary);
    await assert.rejects(changeObservance(db, {
      ...sister.admin.actor, ...draft, expectedRevision: 2, action: "CANCEL", reason: "Different facility",
    }), DateContextError);

    await db.userFacilityRolePeriod.update({ where: { id: f.admin.periodId }, data: { endsAt: new Date() } });
    await denied(changeObservance(db, { ...f.admin.actor, ...draft, expectedRevision: 1, action: "PUBLISH" }));
    const successor = await member(db, f.facilityId, RoleKey.FACILITY_ADMINISTRATOR, "Current administrator");
    const correction = await changeObservance(db, {
      ...successor.actor, ...draft, expectedRevision: 2, action: "CORRECT", label: "Updated label", reason: "Corrected the name",
    });
    assert.equal(correction.actorUserId, successor.userId);

    await db.userFacilityRolePeriod.update({ where: { id: colleague.periodId }, data: { endsAt: new Date() } });
    await denied(loadObservanceWorkspace(db, { ...colleague.actor, year: referenceYear }));
    await setDateDrafter(db, { ...successor.actor, userId: colleague.userId, enabled: false });
    assert.deepEqual((await loadObservanceWorkspace(db, { ...successor.actor, year: referenceYear })).drafterIds, []);
  }));

test("linked federal dates stay distinct from local observances; moving and cancelling preserve published history and staffed work", { skip }, () =>
  run(async (db, f) => {
    const federal = federalHolidayReferencesForYear(referenceYear);
    const actual = federal.find(entry => entry.serviceDate === "2027-07-04" && entry.kind === "actual");
    const observed = federal.find(entry => entry.serviceDate === "2027-07-05" && entry.kind === "observed");
    assert.ok(actual && observed);
    assert.notEqual(actual.id, observed.id);
    assert.equal(actual.relatedId, observed.id);
    assert.equal(observed.relatedId, actual.id);
    assert.equal(actual.classificationKey, observed.classificationKey);
    const read = (serviceDate: string) => readDateContext(db, { ...f.manager.actor, serviceDate });
    assert.deepEqual(await read(actual.serviceDate), ordinary);
    assert.deepEqual(await read(observed.serviceDate), ordinary);
    const department = await db.department.create({ data: { facilityId: f.facilityId, key: "DIETARY", name: "Resident dining" } });
    const employee = await db.employee.create({ data: { facilityId: f.facilityId, firstName: "Dining", lastName: "Cook", roleType: RoleKey.STAFF } });
    const serviceDate = facilityLocalDateToServiceDate(observed.serviceDate);
    const plan = await db.operationalAssignmentPlan.create({
      data: { facilityId: f.facilityId, departmentId: department.id, serviceDate, status: "CONFIRMED", confirmedAt: new Date(), confirmedByUserId: f.admin.userId },
    });
    const placement = await db.operationalAssignment.create({
      data: { facilityId: f.facilityId, departmentId: department.id, planId: plan.id, employeeId: employee.id, serviceDate, roleKey: "COOK", roleLabel: "Cook" },
    });

    const input = { ...f.admin.actor, ...observance(observed.serviceDate), referenceId: observed.id };
    const original = await changeObservance(db, { ...input, action: "PUBLISH" });
    const localDate = "2027-07-06";
    assert.equal(original.governingTimezone, "America/Los_Angeles");
    assert.equal((await read(observed.serviceDate)).observances[0]?.referenceId, observed.id);
    await assert.rejects(changeObservance(db, { ...input, expectedRevision: 1, action: "CORRECT", serviceDate: localDate }), DateContextError);
    const correction = await changeObservance(db, { ...input, expectedRevision: 1, action: "CORRECT", serviceDate: localDate, reason: "Facility observes Tuesday" });
    assert.deepEqual(await read(actual.serviceDate), ordinary);
    assert.deepEqual(await read(observed.serviceDate), ordinary);
    assert.equal((await read(localDate)).observances[0]?.id, input.occurrenceId);
    const cancelled = await changeObservance(db, {
      ...input, expectedRevision: 2, action: "CANCEL", serviceDate: localDate, reason: "Local observance withdrawn",
    });
    assert.deepEqual(await read(localDate), ordinary);
    const history = (await loadObservanceWorkspace(db, { ...f.admin.actor, year: referenceYear })).observances[0];
    assert.equal(history?.id, input.occurrenceId);
    const revisions = [...history.revisions].sort((left, right) => left.number - right.number);
    assert.deepEqual(revisions.map(r => [r.number, r.status, r.serviceDate, r.reason, r.actorUserId, r.recordedAt]), [
      [1, "PUBLISHED", observed.serviceDate, null, f.admin.userId, original.recordedAt],
      [2, "PUBLISHED", localDate, "Facility observes Tuesday", f.admin.userId, correction.recordedAt],
      [3, "CANCELLED", localDate, "Local observance withdrawn", f.admin.userId, cancelled.recordedAt],
    ]);
    assert.deepEqual(await db.operationalAssignmentPlan.findUniqueOrThrow({ where: { id: plan.id } }), plan);
    assert.deepEqual(await db.operationalAssignment.findUniqueOrThrow({ where: { id: placement.id } }), placement);
    assert.equal(await db.operationalAssignmentEvent.count({ where: { planId: plan.id } }), 0);
  }));

test("concurrent publication retries share a revision and stale incompatible corrections preserve the winning change", { skip }, () =>
  run(async (db, f) => {
    const input = { ...f.admin.actor, ...observance(), action: "PUBLISH" as const };
    const [first, replay] = await Promise.all([changeObservance(db, input), changeObservance(db, input)]);
    assert.deepEqual(replay, first);
    const choices = ["Early closure", "Revised observance"].map(label => ({
      ...input, expectedRevision: 1, action: "CORRECT" as const, label, reason: "Updated notice",
    }));
    const outcomes = await Promise.allSettled(choices.map(choice => changeObservance(db, choice)));
    const successes = outcomes.filter(result => result.status === "fulfilled");
    const failures = outcomes.filter(result => result.status === "rejected");
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.ok(failures[0].reason instanceof DateContextError);
    assert.equal(failures[0].reason.code, "CONFLICT");
    assert.equal(successes[0].value.number, 2);
    assert.deepEqual(await changeObservance(db, input), first);
    const day = await readDateContext(db, { ...f.manager.actor, serviceDate: input.serviceDate });
    assert.deepEqual(day.observances.map(row => row.label), [successes[0].value.label]);
    const ws = await loadObservanceWorkspace(db, { ...f.admin.actor, year: referenceYear });
    assert.equal(ws.observances.length, 1);
    assert.equal(ws.observances[0].revisions.length, 2);
  }));

test("reactivating facility access requires a fresh draft designation; unactivated and inactive accounts cannot be designated", { skip }, () =>
  run(async (db, f) => {
    const ownerFacility = await db.facility.findUniqueOrThrow({ where: { id: f.facilityId }, select: { organizationId: true } });
    const home = await db.facility.create({ data: { ...ownerFacility, displayName: "Other home facility" } });
    const colleague = await member(db, home.id, RoleKey.MANAGER, "Multi-facility manager");
    const accessChange = {
      actorUserId: f.admin.userId, actorFacilityId: f.facilityId,
      targetUserId: colleague.userId, targetFacilityId: f.facilityId,
    };
    const actor = { facilityId: f.facilityId, actorUserId: colleague.userId };
    const designation = { ...f.admin.actor, userId: colleague.userId, enabled: true };
    const draft = { ...actor, ...observance(), action: "DRAFT" as const };
    await grantUserFacilityAccess(db, accessChange);
    await setDateDrafter(db, designation);
    const originalDraft = await changeObservance(db, draft);
    await revokeUserFacilityAccess(db, accessChange);
    assert.equal(await getDateContextAccess(db, actor), null);
    await denied(changeObservance(db, draft));
    await restoreUserFacilityAccess(db, accessChange);
    assert.equal(await getDateContextAccess(db, actor), "MEMBER");
    assert.deepEqual((await loadObservanceWorkspace(db, { ...f.admin.actor, year: referenceYear })).drafterIds, []);
    await denied(changeObservance(db, draft));
    await setDateDrafter(db, designation);
    assert.equal(await getDateContextAccess(db, actor), "DRAFTER");
    assert.deepEqual(await changeObservance(db, draft), originalDraft);

    const fixtureAccount = await member(db, f.facilityId, RoleKey.MANAGER, "Account eligibility");
    const grant = { ...f.admin.actor, userId: fixtureAccount.userId, enabled: true };
    const where = { id: fixtureAccount.userId };
    await db.user.update({ where, data: { emailVerifiedAt: null } });
    await assert.rejects(setDateDrafter(db, grant), error => error instanceof DateContextError && error.code === "INVALID");
    await db.user.update({ where, data: { emailVerifiedAt: new Date(), passwordHash: null } });
    await assert.rejects(setDateDrafter(db, grant), error => error instanceof DateContextError && error.code === "INVALID");
    await db.user.update({ where, data: { isActive: false, passwordHash: "unused-in-service-test" } });
    await assert.rejects(setDateDrafter(db, grant), error => error instanceof DateContextError && error.code === "INVALID");
  }));

test("multiple facility occurrences may share a civil day; cancelling one keeps the other, and a failed read never supplies an ordinary day", { skip }, () =>
  run(async (db, f) => {
    const refs = federalHolidayReferencesForYear(referenceYear);
    const actual = refs.find(ref => ref.serviceDate === "2027-07-04" && ref.kind === "actual");
    const observed = refs.find(ref => ref.serviceDate === "2027-07-05" && ref.kind === "observed");
    assert.ok(actual && observed);
    const date = "2027-07-05";
    const first = { ...f.admin.actor, ...observance(date), referenceId: actual.id };
    const second = { ...f.admin.actor, ...observance(date), referenceId: observed.id };
    await changeObservance(db, { ...first, action: "PUBLISH" });
    await changeObservance(db, { ...second, action: "PUBLISH" });
    const reader = { ...f.manager.actor, serviceDate: date };
    const both = await readDateContext(db, reader);
    assert.equal(both.kind, "classified");
    assert.deepEqual(both.observances.map(r => r.referenceId).sort(), [actual.id, observed.id].sort());
    assert.equal(both.observances[0].classificationKey, both.observances[1].classificationKey);
    await changeObservance(db, { ...first, action: "CANCEL", expectedRevision: 1, reason: "Use the observed date" });
    assert.deepEqual((await readDateContext(db, reader)).observances.map(r => r.id), [second.occurrenceId]);
    await assert.rejects(readDateContext(db, { ...reader, serviceDate: "2027-02-30" }),
      error => error instanceof DateContextError && error.code === "INVALID");

    const unavailable = db.$extends({
      query: { facilityDateOccurrence: { async findMany() { throw new Error("simulated storage outage"); } } },
    }) as unknown as PrismaClient;
    await assert.rejects(readDateContext(unavailable, reader), error => error instanceof DateContextError && error.code === "UNAVAILABLE");
  }));

test("a facility suspension freezes observance and drafting changes while its published dates remain readable", { skip }, () =>
  run(async (db, f) => {
    assert.equal(facilityPauseAllowsMutation("/facility/observances"), false);
    const published = { ...f.admin.actor, ...observance(), action: "PUBLISH" as const };
    await changeObservance(db, published);

    const password = randomUUID();
    const owner = await db.platformStaff.create({ data: {
      displayName: "Calendar test owner", role: "OWNER", email: `cal-pause-${randomUUID()}@example.test`,
      passwordHash: await bcrypt.hash(password, 4),
    } });
    process.env.AUTH_SECRET ??= "disposable-calendar-test-only";
    const session = await verifyHarborSessionToken(await createHarborSessionToken({
      uid: owner.id, name: owner.displayName, email: owner.email, sessionVersion: owner.sessionVersion, staffRole: owner.role,
    }, { mfaVerified: true }));
    const row = await db.facility.findUniqueOrThrow({ where: { id: f.facilityId }, select: { displayName: true } });
    const transition = { facilityId: f.facilityId, password, confirmationName: row.displayName, reason: "Calendar pause regression" };
    const pause = await changeFacilityOperationsSuspension(db, session, {
      ...transition, operation: "suspend", requestKey: randomUUID(), expectedRevision: 0,
    });
    assert.equal(pause.ok, true);
    const grant = { ...f.admin.actor, userId: f.manager.userId, enabled: true };
    const correction = { ...published, action: "CORRECT" as const, expectedRevision: 1, label: "Revised observance", reason: "Correct label" };
    const paused = (error: unknown) => error instanceof DateContextError &&
      error.code === "FORBIDDEN" && error.message === FACILITY_OPERATIONS_PAUSED_MESSAGE;
    await assert.rejects(setDateDrafter(db, grant), paused);
    await assert.rejects(changeObservance(db, correction), paused);
    const read = await readDateContext(db, { ...f.manager.actor, serviceDate: published.serviceDate });
    assert.deepEqual(read.observances.map(item => [item.label, item.number]), [[published.label, 1]]);
    assert.equal(await getDateContextAccess(db, f.manager.actor), "MEMBER");

    const resume = await changeFacilityOperationsSuspension(db, session, {
      ...transition, operation: "reactivate", requestKey: randomUUID(), expectedRevision: 1,
    });
    assert.equal(resume.ok, true);
    await setDateDrafter(db, grant);
    assert.equal((await changeObservance(db, correction)).number, 2);
  }));
