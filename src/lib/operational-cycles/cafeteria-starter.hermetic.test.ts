import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildCafeteriaDefaultCyclePlans,
  buildCafeteriaStarterPreview,
  cafeteriaStarterWouldCreateCount,
} from "./cafeteria-starter";
import { resolveCycleStarterForDepartmentProduct } from "@/lib/department-products/cycle-starter";

const HHMM = /^\d{2}:\d{2}$/;
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [0, 6];

describe("Cafeteria Dining Rhythm starter", () => {
  const plans = buildCafeteriaDefaultCyclePlans();
  const roots = plans.filter((plan) => plan.parentStableKey === null);
  const children = plans.filter((plan) => plan.parentStableKey !== null);

  it("creates eight roots (four dayparts on weekdays and weekends) with three phases each", () => {
    assert.equal(roots.length, 8);
    assert.equal(children.length, 24);
    assert.equal(plans.length, 32);
    for (const root of roots) {
      const phases = children.filter((child) => child.parentStableKey === root.stableKey);
      assert.equal(phases.length, 3, root.stableKey);
    }
  });

  it("keeps stable keys unique and every parent present", () => {
    const keys = plans.map((plan) => plan.stableKey);
    assert.equal(new Set(keys).size, keys.length);
    const keySet = new Set(keys);
    for (const child of children) {
      assert.ok(keySet.has(child.parentStableKey!), child.stableKey);
    }
  });

  it("applies weekday and weekend day sets without overlap", () => {
    const weekdayRoots = roots.filter((root) => root.stableKey.startsWith("weekday_"));
    const weekendRoots = roots.filter((root) => root.stableKey.startsWith("weekend_"));
    assert.equal(weekdayRoots.length, 4);
    assert.equal(weekendRoots.length, 4);
    for (const root of weekdayRoots) assert.deepEqual(root.applicableDaysOfWeek, WEEKDAYS);
    for (const root of weekendRoots) assert.deepEqual(root.applicableDaysOfWeek, WEEKEND);
    for (const child of children) {
      assert.deepEqual(
        child.applicableDaysOfWeek,
        child.stableKey.startsWith("weekday_") ? WEEKDAYS : WEEKEND,
        child.stableKey,
      );
    }
  });

  it("has the four dayparts on each profile, with Overnight the only cross-midnight daypart", () => {
    const labels = roots.map((root) => root.label).sort();
    assert.deepEqual(labels, [
      "Weekday Breakfast",
      "Weekday Dinner",
      "Weekday Lunch",
      "Weekday Overnight",
      "Weekend Breakfast",
      "Weekend Dinner",
      "Weekend Lunch",
      "Weekend Overnight",
    ]);
    for (const root of roots) {
      assert.equal(root.overnight, root.stableKey.endsWith("_overnight"), root.stableKey);
    }
  });

  it("flags a phase overnight only when its own window crosses midnight", () => {
    for (const child of children) {
      const crosses = child.endLocal! < child.startLocal!;
      assert.equal(child.overnight, crosses, child.stableKey);
    }
    const overnightPhases = children.filter((child) => child.overnight).map((child) => child.stableKey).sort();
    assert.deepEqual(overnightPhases, [
      "weekday_overnight_service",
      "weekend_overnight_service",
    ]);
  });

  it("gives every root contiguous phases that tile its window", () => {
    for (const root of roots) {
      assert.ok(root.startLocal && HHMM.test(root.startLocal), root.stableKey);
      assert.ok(root.endLocal && HHMM.test(root.endLocal), root.stableKey);
      const phases = children
        .filter((child) => child.parentStableKey === root.stableKey)
        .sort((a, b) => a.displaySequence - b.displaySequence);
      assert.equal(phases[0]!.startLocal, root.startLocal, root.stableKey);
      assert.equal(phases[phases.length - 1]!.endLocal, root.endLocal, root.stableKey);
      for (let index = 0; index < phases.length - 1; index += 1) {
        assert.equal(phases[index]!.endLocal, phases[index + 1]!.startLocal, root.stableKey);
      }
    }
  });

  it("uses no meal types, no milestones, and no Key Points", () => {
    for (const plan of plans) {
      assert.equal(plan.mealType, null);
      assert.deepEqual(plan.expectedMilestones, []);
      assert.equal(plan.nodeKind, "PERIOD", plan.stableKey);
    }
  });

  it("previews as roots with phases and counts every plan as creatable", () => {
    const preview = buildCafeteriaStarterPreview();
    assert.equal(preview.length, 8);
    assert.ok(preview.every((root) => root.children.length === 3));
    assert.equal(cafeteriaStarterWouldCreateCount(new Set()), 32);
    const existing = new Set(plans.map((plan) => plan.stableKey));
    assert.equal(cafeteriaStarterWouldCreateCount(existing), 0);
  });

  it("is resolved for the Cafeteria Dining Product and its installed key", () => {
    for (const key of ["CAFETERIA", "CAFETERIA_DINING"]) {
      const starter = resolveCycleStarterForDepartmentProduct(key);
      assert.ok(starter, key);
      assert.equal(starter.kind, "cafeteria");
      assert.equal(starter.preview.length, 8);
    }
  });

  it("leaves the Food and Nutrition and EVS starters unchanged", () => {
    assert.equal(resolveCycleStarterForDepartmentProduct("DIETARY")?.kind, "dietary");
    assert.equal(resolveCycleStarterForDepartmentProduct("EVS")?.kind, "evs");
    assert.equal(resolveCycleStarterForDepartmentProduct("PLANT"), null);
  });
});
