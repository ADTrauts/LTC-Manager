import assert from "node:assert/strict";
import test from "node:test";
import type { FacilitySession } from "@/lib/auth";
import { loadDepartmentSnapshot } from "./department-snapshot";

const session: FacilitySession = {
  facilityId: "home", scopeKind: "facility", authKind: "user", authMethod: "PASSWORD",
  uid: "viewer", name: "Viewer", email: "viewer@example.test", role: "SUPERVISOR",
};
const scope = { facilityId: "home", departmentId: "d", timezone: "America/New_York", now: new Date("2026-12-28T01:30:00Z") };
const member = { mode: "MANAGE", departmentId: "d", isMember: true, isHead: false } as const;

test("snapshot uses Facility time for a member or head and excludes personal details", async () => {
  for (const access of [member, { ...member, isMember: false, isHead: true }]) {
    const result = await loadDepartmentSnapshot(session, scope, async () => access);
    assert.match(result?.loadedAt ?? "", /Dec 27, 2026.*8:30/);
    assert.doesNotMatch(JSON.stringify(result), /viewer|example/);
  }
});

test("no lookup outside a direct Facility password session with a valid clock and role", async () => {
  let calls = 0;
  const read = async () => { calls++; return member; };
  for (const change of [{ facilityId: "away" }, { role: "STAFF" }, { authKind: "employee" },
    { authMethod: "QUICK_PIN" }, { scopeKind: "organization" }, { accessKind: "partner" }]) {
    assert.equal(await loadDepartmentSnapshot({ ...session, ...change } as FacilitySession, scope, read), undefined);
  }
  for (const change of [{ now: new Date(NaN) }, { timezone: "Unknown/Zone" }, { departmentId: "" }]) {
    assert.equal(await loadDepartmentSnapshot(session, { ...scope, ...change }, read), undefined);
  }
  assert.equal(calls, 0);
});

test("withhold on Department mismatch, unavailable access, lower ceiling or MANAGE alone", async () => {
  for (const access of [null, { ...member, isMember: false }, { ...member, departmentId: "other" },
    ...(["SUMMARY", "VIEW", "NONE"] as const).map(mode => ({ ...member, mode }))]) {
    assert.equal(await loadDepartmentSnapshot(session, scope, async () => access), undefined);
  }
  assert.equal(await loadDepartmentSnapshot(session, scope, async () => { throw Error("offline"); }), undefined);
});
