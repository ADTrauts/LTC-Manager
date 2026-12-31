import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { DeviceSession } from "@prisma/client";

import { createSessionToken, verifySessionToken, type FacilitySession } from "@/lib/auth";
import { needsPinReview } from "@/lib/offline/space/pin-handoff";
import { deviceRevoked, observeDevice, ownDevices, registerLogin, revokeOtherDevices } from "./device-sessions";
import { endSignedOutPinCredential, type PrismaLike, validateSessionAuthority } from "./session-version";

const now = Math.floor(Date.now()/1000);
function login(uid = "e1"): FacilitySession {
  return {
    uid, name: "Staff", email: "", facilityId: "facility", role: "STAFF",
    authKind: "employee", authMethod: "QUICK_PIN", scopeKind: "facility",
    deviceSessionId: randomUUID(), sessionVersion: 0, iat: now, exp: now + 3600, activeUnitId: "u1",
  };
}

function fixture() {
  const rows: DeviceSession[] = [];
  const employee = { id: "e1", status: "ACTIVE", sessionVersion: 0, facilityId: "facility",
    roleType: "STAFF", primaryDepartmentId: null, employeeDepartments: [] };
  function select({ where }: { where: Record<string, unknown> }) {
    return rows.filter(row => Object.entries(where).every(([k, v]) => {
      const field = row[k as keyof DeviceSession];
      if (v && typeof v === "object" && "not" in v) return field !== v.not;
      if (v && typeof v === "object" && "gt" in v) return Number(field) > Number(v.gt);
      return field === v;
    }));
  }
  const db = {
    employee: { findUnique: async () => employee },
    unit: { findMany: async () => [{ id: "u1", name: "Kitchen" }] },
    deviceSession: {
      findUnique: (input: Parameters<typeof select>[0]) => select(input)[0] ?? null,
      findUniqueOrThrow: (input: Parameters<typeof select>[0]) => select(input)[0],
      findFirst: (input: Parameters<typeof select>[0]) => select(input)[0] ?? null,
      findMany: select,
      deleteMany: async () => ({ count: 0 }),
      createMany: ({ data }: { data: Partial<DeviceSession>[] }) => {
        for (const row of data) {
          if (!rows.some(r => r.sessionKey === row.sessionKey)) rows.push({
            id: randomUUID(), lastActiveAt: new Date(), acknowledgedAt: null, revokedAt: null, ...row,
          } as DeviceSession);
        }
      },
      updateMany: (input: Parameters<typeof select>[0] & { data: Partial<DeviceSession> }) => {
        const matched = select(input);
        for (const row of matched) Object.assign(row, input.data);
        return { count: matched.length };
      },
    },
  } as unknown as PrismaLike;
  return { db, employee, rows };
}

test("two real PIN logins in the same second are distinct, including after token verification", async () => {
  process.env.AUTH_SECRET ??= randomUUID();
  const input = { ...login(), sessionVersion: 0, deviceSessionId: undefined, authKind: "employee" as const };
  const first = await verifySessionToken(await createSessionToken(input));
  const next = await verifySessionToken(await createSessionToken(input));
  assert.ok(first.deviceSessionId);
  assert.notEqual(first.deviceSessionId, next.deviceSessionId);
  assert.equal(first.jti, undefined);
});

test("ordinary PIN sign-out affects one login and cannot revive through retries or observation", async () => {
  const { db, employee } = fixture();
  const a = login(), b = login();
  for (const s of [a,b]) await observeDevice(db,s,"iPad");
  assert.equal(await endSignedOutPinCredential(db,a), "revoked");
  assert.equal(await endSignedOutPinCredential(db,a), "revoked");
  assert.equal(await observeDevice(db,a,"iPad"), null);
  assert.equal((await validateSessionAuthority(a, db)).valid, false);
  assert.equal((await validateSessionAuthority(b, db)).valid, true);
  assert.equal(employee.sessionVersion, 0);
  employee.sessionVersion++;
  assert.equal((await validateSessionAuthority(b, db)).valid, false);
});

test("remote sign-out rejects self and other identities, scopes pending rows and acknowledges reconnect", async () => {
  const { db } = fixture();
  const [a,b,c,d] = [login(),login(),login(),login("e2")];
  const [current,other,,foreign] = await Promise.all([a,b,c,d].map(s => observeDevice(db,s,"Android")));
  assert.ok(current && other && foreign);
  assert.equal(await revokeOtherDevices(db,a,current.id,current.id),false);
  assert.equal(await revokeOtherDevices(db,a,current.id,foreign.id),false);
  assert.equal(await revokeOtherDevices(db,a,other.id,current.id),false);
  assert.equal(await revokeOtherDevices(db,a,current.id,other.id),true);
  const list = () => ownDevices(db,a,current.id);
  assert.equal((await list()).length,3);
  assert.equal((await list()).filter(row => row.revokedAt).length,1);
  assert.equal((await list())[0].unitName,"Kitchen");
  assert.equal(await deviceRevoked(db,b),true);
  assert.equal((await list()).length,2);
  assert.equal(await revokeOtherDevices(db,a,current.id),true);
  assert.equal(await deviceRevoked(db,c),true);
  assert.equal(await deviceRevoked(db,d),false);
  assert.equal(await deviceRevoked(db,a),false);
  assert.deepEqual((await list()).map(d => d.id),[current.id]);
});

test("an unidentified PIN session or storage failure cannot signal a completed sign-out", async () => {
  const { db } = fixture();
  const a=login();
  assert.equal(await endSignedOutPinCredential(db,{ ...a, deviceSessionId: undefined }), "skipped");
  assert.equal(await endSignedOutPinCredential(db,{ ...a, authMethod: "PASSWORD" }), "skipped");
  await assert.rejects(endSignedOutPinCredential({ deviceSession: {
    createMany: async () => { throw new Error("unavailable"); },
  } } as unknown as PrismaLike,a), /unavailable/);
});

test("a different login under the same PIN version must review the original work", () => {
  const a=login(), b=login();
  const meta={ pinLogin:a.deviceSessionId! };
  assert.equal(needsPinReview(meta,a),false);
  assert.equal(needsPinReview(meta,b),true);
  assert.equal(needsPinReview({},b),true);
});

test("a new grant can be revoked before it checks in or opens the account menu", async () => {
  const { db } = fixture();
  const a = login(), b = login();
  const current = await observeDevice(db, a, "iPad");
  assert.ok(current);
  await registerLogin(db, b, null, "iPad");
  const list = await ownDevices(db, a, current.id);
  assert.equal(list.length, 2);
  assert.equal(await revokeOtherDevices(db, a, current.id), true);
  assert.equal(await deviceRevoked(db, b), true);
  assert.equal(await deviceRevoked(db, a), false);
});
