import assert from "node:assert/strict";
import test from "node:test";

import {
  customerTrialLockApplies,
  trialAccessOpen,
  trialLockAllowsPath,
  SETUP_TRIAL_MS,
} from "./trial-access";
import { publishedTrialProductKeys } from "./trial";

const start = new Date("2026-12-09T12:00:00Z");
const openEnd = new Date(start.getTime() + SETUP_TRIAL_MS);
const after = new Date(openEnd.getTime() + 1);

test("an unmanaged trial is open until the seventh day and then locks to billing", () => {
  assert.equal(SETUP_TRIAL_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(trialAccessOpen({ trialEndsAt: openEnd, billingStatus: "UNMANAGED", now: new Date(openEnd.getTime() - 1) }), true);
  assert.equal(trialAccessOpen({ trialEndsAt: openEnd, billingStatus: "UNMANAGED", now: after }), false);
  assert.equal(customerTrialLockApplies({ trialEndsAt: null, billingStatus: "UNMANAGED", now: after }), false);
  assert.equal(customerTrialLockApplies({ trialEndsAt: openEnd, billingStatus: "UNMANAGED", now: new Date(openEnd.getTime() - 1) }), false);
  assert.equal(customerTrialLockApplies({ trialEndsAt: openEnd, billingStatus: "UNMANAGED", now: after }), true);
  assert.equal(customerTrialLockApplies({ trialEndsAt: openEnd, billingStatus: "ACTIVE", now: after }), false);
  assert.equal(customerTrialLockApplies({ trialEndsAt: openEnd, billingStatus: "PAST_DUE", now: after }), false);
  assert.equal(customerTrialLockApplies({ trialEndsAt: openEnd, billingStatus: "CANCELED", now: after }), true);
});

test("a suspended subscription does not keep the trial window open", () => {
  for (const billingStatus of ["PAST_DUE", "CANCELED", "UNPAID", "PAUSED"]) {
    assert.equal(trialAccessOpen({ trialEndsAt: openEnd, billingStatus, now: start }), false, billingStatus);
  }
  assert.equal(trialAccessOpen({ trialEndsAt: openEnd, billingStatus: "INCOMPLETE", now: start }), true);
});

test("the lock leaves Billing, sign-in, and facility switching available", () => {
  assert.equal(trialLockAllowsPath("/admin/billing"), true);
  assert.equal(trialLockAllowsPath("/admin/billing/implementation"), true);
  assert.equal(trialLockAllowsPath("/api/billing/setup-intent"), true);
  assert.equal(trialLockAllowsPath("/api/auth/logout"), true);
  assert.equal(trialLockAllowsPath("/access"), true);
  assert.equal(trialLockAllowsPath("/access/enter"), true);
  assert.equal(trialLockAllowsPath("/dashboard"), false);
  assert.equal(trialLockAllowsPath("/setup"), false);
  assert.equal(trialLockAllowsPath("/admin/facility/builder"), false);
});

test("an empty product choice installs nothing and aliases collapse to one product", () => {
  assert.deepEqual(publishedTrialProductKeys([]), []);
  assert.deepEqual(publishedTrialProductKeys(["DIETARY", "HEALTHCARE_FOOD_NUTRITION"]), ["HEALTHCARE_FOOD_NUTRITION"]);
  assert.throws(() => publishedTrialProductKeys(["LAUNDRY"]));
});
