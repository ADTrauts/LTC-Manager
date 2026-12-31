import { equipmentRoomAtSubmission } from "../canonical-logs/submit-canonical-log";
import { canOpenDepartmentBook, equipmentRoomLabel, eventPredicate, eventRegisterCsv, eventRegisterRoomLabel, logBookDayHref, logBookQuery, savedRoomPredicate } from "./log-book";
import { logBookRoomChoices, selectedRoomLabel, type RoomReader } from "./record-room-choices";
import assert from "node:assert/strict";
import test from "node:test";

import {
  decideEvidenceAuthority,
  requireEvidenceCorrect,
  requireEvidenceManage,
  requireEvidencePublish,
  requireEvidenceSubmit,
} from "./evidence-authority";

test("flag off denies all evidence authority", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: false,
    role: "MANAGER",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "d1",
    departmentExists: true,
    primaryDepartmentId: "d1",
  });
  assert.equal(d.canSubmit, false);
  assert.equal(d.canManage, false);
  assert.equal(d.canPublish, false);
  assert.equal(d.canViewLogBook, false);
  assert.match(d.reason ?? "", /not enabled/i);
});

test("cross-facility access is denied", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "MANAGER",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f2",
    departmentId: "d1",
    departmentExists: true,
    primaryDepartmentId: "d1",
  });
  assert.equal(d.canSubmit, false);
  assert.match(d.reason ?? "", /Cross-facility/i);
});

test("STAFF may submit and view own only", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "STAFF",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "d1",
    departmentExists: true,
    primaryDepartmentId: null,
  });
  assert.equal(d.canSubmit, true);
  assert.equal(d.canViewOwn, true);
  assert.equal(d.canViewDepartment, false);
  assert.equal(d.canViewLogBook, false);
  assert.equal(d.canCorrect, false);
  assert.equal(d.canManage, false);
  assert.equal(d.canPublish, false);
  assert.doesNotThrow(() => requireEvidenceSubmit(d));
});

test("LEAD_TEAM_MEMBER may submit but not manage or Log Book department-wide", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "LEAD_TEAM_MEMBER",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "d1",
    departmentExists: true,
    primaryDepartmentId: null,
  });
  assert.equal(d.canSubmit, true);
  assert.equal(d.canViewOwn, true);
  assert.equal(d.canViewLogBook, false);
  assert.equal(d.canManage, false);
  assert.equal(d.canPublish, false);
});

test("SUPERVISOR may view Log Book and correct but not manage/publish", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "SUPERVISOR",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "d1",
    departmentExists: true,
    primaryDepartmentId: "d1",
  });
  assert.equal(d.canSubmit, true);
  assert.equal(d.canViewDepartment, true);
  assert.equal(d.canViewLogBook, true);
  assert.equal(d.canCorrect, true);
  assert.equal(d.canManage, false);
  assert.equal(d.canPublish, false);
  assert.doesNotThrow(() => requireEvidenceCorrect(d));
  assert.throws(() => requireEvidenceManage(d));
});

test("MANAGER may manage and publish", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "MANAGER",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "d1",
    departmentExists: true,
    primaryDepartmentId: "d1",
  });
  assert.equal(d.canManage, true);
  assert.equal(d.canPublish, true);
  assert.equal(d.canViewLogBook, true);
  assert.equal(d.canCorrect, true);
  assert.doesNotThrow(() => requireEvidenceManage(d));
  assert.doesNotThrow(() => requireEvidencePublish(d));
});

test("GM may manage and publish", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "GM",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "d1",
    departmentExists: true,
    primaryDepartmentId: "d1",
  });
  assert.equal(d.canManage, true);
  assert.equal(d.canPublish, true);
});

test("FA without primaryDepartmentId match is denied", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "FACILITY_ADMINISTRATOR",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "dietary",
    departmentExists: true,
    primaryDepartmentId: "other",
  });
  assert.equal(d.canSubmit, false);
  assert.equal(d.canManage, false);
  assert.match(d.reason ?? "", /Facility Administrator/);
  assert.throws(() => requireEvidenceManage(d), /Facility Administrator/);
});

test("FA with primaryDepartmentId match may manage", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "FACILITY_ADMINISTRATOR",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "dietary",
    departmentExists: true,
    primaryDepartmentId: "dietary",
  });
  assert.equal(d.canManage, true);
  assert.equal(d.canPublish, true);
  assert.equal(d.canSubmit, true);
});

test("Quick PIN may submit but never grants Build", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "MANAGER",
    authMethod: "QUICK_PIN",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "d1",
    departmentExists: true,
    primaryDepartmentId: "d1",
  });
  assert.equal(d.canSubmit, true);
  assert.equal(d.canViewLogBook, true);
  assert.equal(d.canCorrect, true);
  assert.equal(d.canManage, false);
  assert.equal(d.canPublish, false);
  assert.match(d.reason ?? "", /Quick PIN/i);
});

test("department missing denies", () => {
  const d = decideEvidenceAuthority({
    flagEnabled: true,
    role: "MANAGER",
    authMethod: "PASSWORD",
    sessionFacilityId: "f1",
    facilityId: "f1",
    departmentId: "missing",
    departmentExists: false,
    primaryDepartmentId: "missing",
  });
  assert.equal(d.canSubmit, false);
  assert.match(d.reason ?? "", /Department not found/i);
});

test("department event exports require a password supervisor and separate rechecks from as-needed events", () => {
  assert.equal(canOpenDepartmentBook({ role: "SUPERVISOR", authMethod: "PASSWORD" }), true);
  assert.equal(canOpenDepartmentBook({ role: "SUPERVISOR", authMethod: "QUICK_PIN" }), false);
  assert.equal(canOpenDepartmentBook({ role: "STAFF", authMethod: "PASSWORD" }), false);
  assert.deepEqual(eventPredicate(), {
    followsRecordId: null,
    NOT: { requirementKey: { startsWith: "followup|" } },
    OR: [
      { scheduleKind: "AD_HOC" },
      { attachmentStableKey: { not: null }, logRequirementKey: null },
    ],
  });
});

test("a saved record opens its Log Book department and service day even after midnight", () => {
  const departmentId = "south & north";
  const savedDay = "2026-12-29";
  const href = new URL(logBookDayHref(departmentId, savedDay), "https://example.test");
  assert.equal(href.pathname, "/staffing/log-book");
  const scope = { facilityId: "f", departmentId, todayKey: "2026-12-30" };
  const result = logBookQuery(href.searchParams, scope);
  assert.ok(result);
  assert.equal(result.filters.departmentId, departmentId);
  assert.equal(result.filters.dateFromKey, savedDay);
  assert.equal(result.filters.dateToKey, savedDay);
  assert.equal(logBookQuery(href.searchParams, { ...scope, departmentId: "other" }), null);
});

test("event paging pins dates, room, equipment, form and department without copying page into CSV", () => {
  const scope = { facilityId: "f", departmentId: "d", todayKey: "2026-12-30" };
  const result = logBookQuery(new URLSearchParams({
    kind: "events", department: "d", page: "2", range: "week", assetId: "a", spaceId: "r",
    template: "milk", purpose: "INSPECTION", status: "NEEDS_REVIEW", corrective: "1",
  }), scope);
  assert.ok(result);
  assert.equal(result.page, 2);
  assert.equal(result.filters.eventsOnly, true);
  assert.equal(result.filters.pageSize, 50);
  assert.equal(result.query.has("page"), false);
  assert.equal(result.query.get("from"), "2026-12-24");
  assert.equal(result.query.get("to"), "2026-12-30");
  const nextDay = logBookQuery(result.query, { ...scope, todayKey: "2026-12-31" });
  assert.deepEqual(nextDay?.filters, { ...result.filters, page: 1 });
  for (const invalid of ["page=0", "page=999999999", "department=other", "kind=events&kind=other",
    "purpose=bogus", "from=2026-02-29", "from=2026-12-30&to=2026-12-29"]) {
    assert.equal(logBookQuery(new URLSearchParams(invalid), scope), null, invalid);
  }
});

test("the as-needed CSV retains zero, units, repeated choices and correction count on one row per event", () => {
  const at = new Date("2026-12-29T15:00Z");
  const row = {
    id: "one", operationalDate: at, recordedAt: at, occurredAt: at, templateVersion: 2,
    templateName: '=HYPERLINK("test")', status: "COMPLETED", _count: { corrections: 1 },
    templateSnapshotJson: { kind: "CANONICAL_LOG", snapshotSchemaVersion: 2, catalog: {
      fields: [{ fieldKey: "number", unitLabel: "ppm" }],
      repeatingGroups: [{ groupKey: "rows", label: "Product", columns: [{ columnKey: "condition" }] }],
    } },
    values: [
      { fieldKey: "number", fieldType: "NUMBER", label: "Reading", valueNumber: 0 },
      { fieldKey: "condition", groupKey: "rows", rowKey: "A", label: "OK", fieldType: "YES_NO", valueBoolean: false },
    ],
  } as unknown as Parameters<typeof eventRegisterCsv>[0][number];
  const csv = eventRegisterCsv([row], "Receiving");
  assert.equal(csv.split("\r\n").length, 2);
  assert.match(csv, /"'\=HYPERLINK\(""test""\)"/);
  assert.match(csv, /"1","Reading = 0 ppm\nProduct \[A\] · OK = No"/);
});

test("equipment room capture is facility and department scoped and ignores inconsistent placement", async () => {
  const room = { id: "room-a", unitId: "unit", facilityId: "f", name: "Prep" };
  const tx = { asset: { findFirst: async ({ where }: { where: unknown }) => {
    assert.deepEqual(where, { id: "asset", departmentId: "d", unit: { facilityId: "f" } });
    return { unitId: "unit", space: room };
  } } } as unknown as Parameters<typeof equipmentRoomAtSubmission>[0];
  const saved = await equipmentRoomAtSubmission(tx, "f", "d", "asset");
  assert.deepEqual(saved, { id: "room-a", name: "Prep" });
  room.name = "Receiving";
  assert.equal(equipmentRoomLabel(saved?.name, room.name), "Recorded in Prep");
  assert.equal(equipmentRoomLabel(null, room.name), "Current room · Receiving");
  assert.equal(equipmentRoomLabel(null, null), "Room not recorded");
  room.unitId = "different";
  assert.equal(await equipmentRoomAtSubmission(tx, "f", "d", "asset"), null);
  room.unitId = "unit";
  room.facilityId = "other";
  assert.equal(await equipmentRoomAtSubmission(tx, "f", "d", "asset"), null);
});

test("room filters and event exports use recorded equipment placement, never the live relation", () => {
  assert.deepEqual(savedRoomPredicate("room-a"), { OR: [
    { spaceId: "room-a" },
    { assetId: { not: null }, spaceId: null, placeLabelSnapshot: { not: null },
      templateSnapshotJson: { path: ["equipmentRoomId"], equals: "room-a" } },
  ] });
  const at = new Date("2026-12-29T15:00Z");
  const row = {
    id: "entry", operationalDate: at, recordedAt: at, occurredAt: at, templateVersion: 1,
    templateName: "Reading", status: "COMPLETED", _count: { corrections: 0 },
    placeLabelSnapshot: "Prep", assetId: "asset", templateSnapshotJson: { equipmentRoomId: "room-a" }, values: [],
  } as unknown as Parameters<typeof eventRegisterCsv>[0][number];
  assert.match(eventRegisterCsv([row], "Food"), /"Prep","","room-a","asset"/);
});

test("Log Book uses authorized current parent labels only for observed rooms and keeps retired choices", async () => {
  let queries = 0;
  const client = { unitSpace: { async findMany({ where }: { where: unknown }) {
    queries++;
    assert.deepEqual(where, {
      facilityId: "f", isActive: true, id: { in: ["a", "b", "retired"] },
      responsibilities: { some: { departmentId: { in: ["food"] } } },
      OR: [{ unitId: null }, { unit: { facilityId: "f" } }],
    });
    return [
      { id: "a", name: "Servery", unit: { facilityId: "f", name: "1B Lighthouse" } },
      { id: "b", name: "Servery", unit: { facilityId: "f", name: "2A Garden" } },
    ];
  } } } as unknown as RoomReader;
  const saved = new Map([["a", "Prep"], ["b", "Servery"], ["retired", "Former pantry"]]);
  assert.deepEqual(await logBookRoomChoices(client, "f", "food", saved), new Map([
    ["a", "1B Lighthouse / Servery"], ["b", "2A Garden / Servery"], ["retired", "Former pantry"],
  ]));
  assert.equal(saved.get("a"), "Prep");
  assert.equal((await logBookRoomChoices(client, "f", "food", new Map())).size, 0);
  assert.equal(queries, 1);
});

test("export room context requires a scoped match and never rewrites saved placement", async () => {
  let queries = 0;
  const client = { unitSpace: { async findMany({ where }: { where: { id: unknown; responsibilities: unknown } }) {
    queries++;
    assert.deepEqual(where.id, { in: ["a"] });
    assert.deepEqual(where.responsibilities, { some: { departmentId: { in: ["food"] } } });
    return [{ id: "a", name: "Dining Room", unit: { facilityId: "f", name: "1B Lighthouse" } }];
  } } } as unknown as RoomReader;
  const slot = { departmentId: "food", spaceId: "a", placeLabel: "Old dining hall" };
  const slots = [slot, slot, { departmentId: "other", spaceId: "b" }];
  const entry = {
    facilityId: "f", departmentId: "food", spaceId: null, assetId: "stove",
    placeLabelSnapshot: "Prep", templateSnapshotJson: { equipmentRoomId: "a" },
  } as unknown as Parameters<typeof eventRegisterCsv>[0][number];
  assert.equal(await selectedRoomLabel(client, "f", "unknown", slots), null);
  assert.equal(await eventRegisterRoomLabel("f", "b", [entry], client), null);
  assert.equal(await eventRegisterRoomLabel("other", "a", [entry], client), null);
  assert.equal(queries, 0);
  assert.equal(await selectedRoomLabel(client, "f", "a", slots), "1B Lighthouse / Dining Room");
  assert.equal(await eventRegisterRoomLabel("f", "a", [entry], client), "1B Lighthouse / Dining Room");
  assert.equal(queries, 2);
  assert.equal(slot.placeLabel, "Old dining hall");
  assert.equal(entry.placeLabelSnapshot, "Prep");
});
