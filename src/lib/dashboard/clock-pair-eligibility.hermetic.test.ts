import assert from "node:assert/strict";
import test from "node:test";

import type { DashboardViewer } from "./viewer/types";
import { dashboardClockPairApplies, dashboardClockStorageKey, dashboardSupervisorClockPairApplies } from "./clock-pair-eligibility";
import { invalidateStaleDashboardClockState } from "./clock-pair-storage";

const cards = [
  { id: "attention", form: "full", accessMode: "MANAGE" },
  { id: "timeline", form: "full", accessMode: "MANAGE" },
  { id: "coverage", form: "full", accessMode: "MANAGE" },
];

function viewer(partial: Partial<DashboardViewer> = {}): DashboardViewer {
  return {
    authority: "MANAGER",
    scope: { kind: "DEPARTMENT", departmentId: "dietary" },
    session: { authKind: "user", facilityId: "f", role: "MANAGER" },
    ...partial,
  } as DashboardViewer;
}

function applies(partial: Parameters<typeof dashboardClockPairApplies>[0]["viewer"] extends never ? never : object = {}) {
  return dashboardClockPairApplies({
    homePath: "/dashboard",
    editing: false,
    operationsSuspended: false,
    viewer: viewer(),
    chosenLayout: null,
    cards,
    ...partial,
  });
}

test("the clock pair is only the built-in manager department view", () => {
  assert.equal(applies(), true);
  assert.equal(applies({ viewer: viewer({ authority: "DEPARTMENT_LEADER" }) }), false);
  assert.equal(applies({ viewer: viewer({ authority: "SUPERVISOR" }) }), false);
  assert.equal(applies({ viewer: viewer({ scope: { kind: "TEAM", departmentId: "dietary", teamIds: [], roomIds: [] } }) }), false);
  assert.equal(applies({
    viewer: viewer({
      session: {
        authKind: "user",
        accessKind: "partner",
        scopeKind: "facility",
        facilityId: "f",
        partnerOrganizationId: "org",
        facilityPartnerOrganizationId: "rel",
      } as never,
    }),
  }), false);
  assert.equal(applies({ viewer: viewer({ session: { authKind: "employee", facilityId: "f", role: "MANAGER" } as never }) }), false);
  assert.equal(applies({ chosenLayout: [] }), false);
  assert.equal(applies({ chosenLayout: [{ card: "timeline" }] }), false);
  assert.equal(applies({ editing: true }), false);
  assert.equal(applies({ operationsSuspended: true }), false);
  assert.equal(applies({ homePath: "/partner" }), false);
  assert.equal(applies({ cards: cards.filter((card) => card.id !== "timeline") }), false);
  assert.equal(applies({ cards: cards.map((card) => card.id === "timeline" ? { ...card, form: "summary" } : card) }), false);
  assert.equal(applies({ cards: cards.map((card) => card.id === "attention" ? { ...card, accessMode: "VIEW" } : card) }), false);
});

const supervisorCards = [
  { id: "attention", form: "full", accessMode: "MANAGE" },
  { id: "shift_now", form: "full", accessMode: "MANAGE" },
  { id: "coverage", form: "full", accessMode: "MANAGE" },
];

function supervisorApplies(partial: object = {}) {
  return dashboardSupervisorClockPairApplies({
    homePath: "/dashboard",
    editing: false,
    operationsSuspended: false,
    viewer: viewer({ authority: "SUPERVISOR", session: { authKind: "user", facilityId: "f", role: "SUPERVISOR" } as never }),
    chosenLayout: null,
    cards: supervisorCards,
    ...partial,
  });
}

test("the supervisor clock pair keeps Shift now and Needs attention on Department and Team", () => {
  assert.equal(supervisorApplies(), true);
  assert.equal(supervisorApplies({
    viewer: viewer({
      authority: "SUPERVISOR",
      scope: { kind: "TEAM", departmentId: "dietary", teamIds: ["north"], roomIds: ["room-a"] },
      session: { authKind: "user", facilityId: "f", role: "SUPERVISOR" } as never,
    }),
  }), true);
  assert.equal(supervisorApplies({ viewer: viewer({ authority: "MANAGER" }) }), false);
  assert.equal(supervisorApplies({ cards: supervisorCards.filter((card) => card.id !== "shift_now") }), false);
  assert.equal(supervisorApplies({ cards: [...supervisorCards, { id: "timeline", form: "full", accessMode: "MANAGE" }] }), true);
  assert.equal(applies({ viewer: viewer({ authority: "SUPERVISOR" }) }), false);
  assert.equal(supervisorApplies({ chosenLayout: [] }), false);
  assert.equal(supervisorApplies({
    viewer: viewer({
      authority: "SUPERVISOR",
      session: { authKind: "employee", facilityId: "f", role: "SUPERVISOR" } as never,
    }),
  }), false);
});

test("supervisor clock storage binds lens and membership without manager key changes", () => {
  const owner = { kind: "USER" as const, userId: "u1" };
  assert.equal(
    dashboardClockStorageKey({
      facilityId: "fac",
      serviceDate: "2026-12-14",
      authority: "MANAGER",
      scope: { kind: "DEPARTMENT", departmentId: "dietary" },
      layoutOwner: owner,
    }, "manager"),
    "vssyl-dashboard-clock:fac:dietary:2026-12-14:USER:u1",
  );
  const teamKey = dashboardClockStorageKey({
    facilityId: "fac",
    serviceDate: "2026-12-14",
    authority: "SUPERVISOR",
    scope: { kind: "TEAM", departmentId: "dietary", teamIds: ["west", "north"], roomIds: ["room-c", "room-a"] },
    layoutOwner: owner,
  }, "supervisor");
  assert.equal(teamKey, "vssyl-dashboard-clock:fac:dietary:2026-12-14:USER:u1:SUPERVISOR:team:dietary:north,west|room-a,room-c");
  assert.equal(teamKey?.includes("Servery"), false);
});

test("a lens or membership change drops the previous clock selection", () => {
  const key = (userId: string, rooms?: string[]) => {
    const value = dashboardClockStorageKey({
      facilityId: "fac",
      serviceDate: "2026-12-14",
      authority: "SUPERVISOR",
      scope: rooms
        ? { kind: "TEAM", departmentId: "dietary", teamIds: ["north"], roomIds: rooms }
        : { kind: "DEPARTMENT", departmentId: "dietary" },
      layoutOwner: { kind: "USER", userId },
    }, "supervisor");
    assert.ok(value);
    return value;
  };
  const team = key("u1", ["room-a"]);
  const changed = key("u1", ["room-c"]);
  const department = key("u1");
  const other = key("u10", ["room-a"]);
  const manager = "vssyl-dashboard-clock:fac:dietary:2026-12-14:USER:u2";
  const store = new Map<string, string>([["unrelated", "keep"]]);
  for (const id of [team, changed, department, other, manager]) {
    store.set(id, "lunch");
    store.set(`${id}:detail`, JSON.stringify({ expanded: true }));
  }
  const sessionStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
  const previous = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { sessionStorage };
  try {
    invalidateStaleDashboardClockState(changed);
    for (const id of [team, department]) {
      assert.equal(store.has(id), false);
      assert.equal(store.has(`${id}:detail`), false);
    }
    invalidateStaleDashboardClockState(changed);
    for (const id of [changed, other, manager]) {
      assert.equal(store.get(id), "lunch");
      assert.equal(store.has(`${id}:detail`), true);
    }
    const blocked = { get sessionStorage() { throw new Error("storage is blocked"); } };
    (globalThis as { window?: unknown }).window = blocked;
    assert.doesNotThrow(() => invalidateStaleDashboardClockState(changed));
    assert.doesNotThrow(() => invalidateStaleDashboardClockState(manager));
    assert.equal(store.get("unrelated"), "keep");
  } finally {
    if (previous === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = previous;
  }
});
