import assert from "node:assert/strict";
import test from "node:test";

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
