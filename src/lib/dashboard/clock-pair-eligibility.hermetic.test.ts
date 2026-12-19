import assert from "node:assert/strict";
import test from "node:test";

import type { DashboardViewer } from "./viewer/types";
import { dashboardClockPairApplies } from "./clock-pair-eligibility";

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
