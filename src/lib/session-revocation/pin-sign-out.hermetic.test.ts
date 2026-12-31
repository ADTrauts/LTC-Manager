import assert from "node:assert/strict";
import test from "node:test";

import { pendingPinWork, pinHandoff } from "@/lib/offline/space/pin-handoff";
import type { FacilitySession } from "@/lib/auth";
import { endSignedOutPinCredential, type PrismaLike, validateSessionAuthority } from "./session-version";

const staff: FacilitySession = {
  authKind: "employee", authMethod: "QUICK_PIN", scopeKind: "facility",
  uid: "employee-a", facilityId: "site-a", role: "STAFF",
  name: "Staff", email: "", sessionVersion: 0,
};

function fixture() {
  const row = {
    id: staff.uid, facilityId: staff.facilityId, status: "ACTIVE", roleType: staff.role,
    primaryDepartmentId: null, employeeDepartments: [], sessionVersion: 0,
  };
  const client = {
    employee: {
      updateMany: async ({ where, data }: {
        where: { id: string; facilityId: string; sessionVersion: number };
        data: { sessionVersion: { increment: number } };
      }) => {
        if (where.id !== row.id || where.facilityId !== row.facilityId ||
            where.sessionVersion !== row.sessionVersion) return { count: 0 };
        row.sessionVersion += data.sessionVersion.increment;
        return { count: 1 };
      },
      findFirst: async ({ where }: { where: { id: string; facilityId: string } }) =>
        where.id === row.id && where.facilityId === row.facilityId ? row : null,
      findUnique: async () => row,
    },
  } as unknown as PrismaLike;
  return { row, client };
}

test("PIN sign-out invalidates the old shift and a retry leaves the next sign-in valid", async () => {
  const { row, client } = fixture();
  assert.equal((await validateSessionAuthority(staff, client)).valid, true);
  assert.equal(await endSignedOutPinCredential(client, staff), "revoked");
  assert.equal(row.sessionVersion, 1);
  assert.equal((await validateSessionAuthority(staff, client)).valid, false);
  const next = { ...staff, sessionVersion: 1 };
  assert.equal(await endSignedOutPinCredential(client, staff), "revoked");
  assert.equal((await validateSessionAuthority(next, client)).valid, true);
  assert.equal(await endSignedOutPinCredential(client, next), "revoked");
  assert.equal(row.sessionVersion, 2);
});

test("only a matching employee, facility and PIN version can end a PIN session", async () => {
  const { row, client } = fixture();
  const cases: Partial<FacilitySession>[] = [
    { uid: "employee-b" }, { facilityId: "site-b" }, { uid: "" }, { facilityId: "" },
    { authMethod: "PASSWORD" }, { authKind: "user" }, { authKind: "harbor_staff" },
    { sessionVersion: undefined }, { sessionVersion: -1 }, { sessionVersion: 0.5 },
    { sessionVersion: 1 },
  ];
  for (const fields of cases) {
    assert.equal(await endSignedOutPinCredential(client, { ...staff, ...fields }), "skipped");
    assert.equal(row.sessionVersion, 0);
  }
});

test("PIN sign-out does not report success after a storage failure", async () => {
  const { client } = fixture();
  const unavailable = async () => { throw new Error("unavailable"); };
  const broken = { employee: { updateMany: unavailable } } as unknown as PrismaLike;
  await assert.rejects(endSignedOutPinCredential(broken, staff), /unavailable/);
  const stale = { employee: { updateMany: async () => ({ count: 0 }), findFirst: unavailable } };
  await assert.rejects(endSignedOutPinCredential(stale as unknown as PrismaLike, staff), /unavailable/);
  assert.equal((await validateSessionAuthority(staff, client)).valid, true);
});

const issuanceId = "c123456789012345678901234";
const firstId = "cc661b5c-668d-429e-b731-ecacb7d1f71f";
const secondId = "d535ab00-4732-44ae-86d0-981c6be3c53f";
const queued = [{ issuanceId, commandIds: [firstId] }];

test("PIN leave request accepts bounded identifiers only", () => {
  assert.deepEqual(pendingPinWork(queued), queued);
  for (const value of [
    undefined, [...queued, ...queued], [{ ...queued[0], note: "not an ID" }],
    [{ issuanceId, commandIds: ["unknown"] }], [{ issuanceId, commandIds: Array(201).fill(firstId) }],
  ]) assert.deepEqual(pendingPinWork(value), []);
});

function pendingFixture() {
  const { row, client } = fixture();
  const session = { ...staff, activeUnitId: "unit-a" };
  const issuance = {
    id: issuanceId, actorEmployeeId: session.uid, actorUserId: null, actorRole: staff.role,
    sessionVersion: 0, authMethod: staff.authMethod, facilityId: staff.facilityId,
    deviceFacilityId: staff.facilityId, unitId: "unit-a", deviceBoundUnitId: "unit-a",
    bundleVersion: "space/1", recoveryKeyEnvelope: { keyId: "keep" },
  };
  const tx = Object.assign({}, client, {
    offlineBundleIssuance: {
      findMany: async () => [issuance],
      update: async ({ data }: { data: { recoveryKeyEnvelope: { keyId: string } } }) => {
        issuance.recoveryKeyEnvelope = data.recoveryKeyEnvelope;
        return issuance;
      },
    },
  }) as unknown as PrismaLike;
  return { tx, row, session, issuance };
}

test("ordinary PIN sign-out can carry forward only the original pending action IDs", async () => {
  const { tx, row, session, issuance } = pendingFixture();
  await endSignedOutPinCredential(tx, session, queued);
  const grant = pinHandoff(issuance.recoveryKeyEnvelope);
  assert.equal(grant?.version, 1);
  assert.deepEqual(grant?.commandIds, [firstId]);
  assert.equal(issuance.recoveryKeyEnvelope.keyId, "keep");
  const wider = [{ issuanceId, commandIds: [firstId, secondId] }];
  await endSignedOutPinCredential(tx, session, wider);
  assert.deepEqual(pinHandoff(issuance.recoveryKeyEnvelope), grant);
  await endSignedOutPinCredential(tx, { ...session, sessionVersion: row.sessionVersion }, wider);
  assert.deepEqual(pinHandoff(issuance.recoveryKeyEnvelope), { ...grant, version: 2 });
  assert.equal(issuance.sessionVersion, 0);
});

test("a reset, another unit, a different employee or a different role breaks continuity", async () => {
  for (const change of [{ reset: true }, { deviceBoundUnitId: "unit-b" }, { actorEmployeeId: "employee-b" },
      { actorRole: "MANAGER" }, { deviceFacilityId: "other" }, { authMethod: "PASSWORD" }]) {
    const { tx, row, session, issuance } = pendingFixture();
    if ("reset" in change) row.sessionVersion++;
    else Object.assign(issuance, change);
    await endSignedOutPinCredential(tx, { ...session, sessionVersion: row.sessionVersion }, queued);
    assert.equal(pinHandoff(issuance.recoveryKeyEnvelope), null);
  }
});
