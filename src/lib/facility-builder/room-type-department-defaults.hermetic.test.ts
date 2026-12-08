import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  desiredDepartmentsFromTypeDefaults,
  planResponsibilityExclusionsFromCheckboxSync,
  planTypeDefaultMaterialization,
} from "./room-type-department-defaults";

describe("planTypeDefaultMaterialization", () => {
  it("adds missing type defaults and leaves manual departments alone", () => {
    const plan = planTypeDefaultMaterialization({
      managedDepartmentIds: ["dietary"],
      desiredDepartmentIds: ["dietary"],
      existingDepartmentIds: ["plant"],
    });
    assert.deepEqual(plan.toCreate, ["dietary"]);
    assert.deepEqual(plan.toDelete, []);
  });

  it("removes type-managed departments that are no longer desired", () => {
    const plan = planTypeDefaultMaterialization({
      managedDepartmentIds: ["dietary", "evs"],
      desiredDepartmentIds: ["dietary"],
      existingDepartmentIds: ["dietary", "evs", "plant"],
    });
    assert.deepEqual(plan.toCreate, []);
    assert.deepEqual(plan.toDelete, ["evs"]);
  });

  it("does not re-add an excluded department (desired already filtered)", () => {
    const plan = planTypeDefaultMaterialization({
      managedDepartmentIds: ["dietary"],
      desiredDepartmentIds: [],
      existingDepartmentIds: [],
    });
    assert.deepEqual(plan.toCreate, []);
    assert.deepEqual(plan.toDelete, []);
  });
});

describe("desiredDepartmentsFromTypeDefaults", () => {
  it("subtracts exclusions", () => {
    assert.deepEqual(
      desiredDepartmentsFromTypeDefaults({
        defaultDepartmentIds: ["dietary", "evs"],
        excludedDepartmentIds: ["dietary"],
      }),
      ["evs"],
    );
  });
});

describe("planResponsibilityExclusionsFromCheckboxSync", () => {
  it("records opt-out when unchecking a type-default department", () => {
    const plan = planResponsibilityExclusionsFromCheckboxSync({
      typeDefaultDepartmentIds: ["dietary"],
      previousSelectedDepartmentIds: ["dietary", "plant"],
      nextSelectedDepartmentIds: ["plant"],
    });
    assert.deepEqual(plan.exclusionsToAdd, ["dietary"]);
    assert.deepEqual(plan.exclusionsToClear, []);
  });

  it("clears opt-out when re-checking a type-default department", () => {
    const plan = planResponsibilityExclusionsFromCheckboxSync({
      typeDefaultDepartmentIds: ["dietary"],
      previousSelectedDepartmentIds: ["plant"],
      nextSelectedDepartmentIds: ["dietary", "plant"],
    });
    assert.deepEqual(plan.exclusionsToAdd, []);
    assert.deepEqual(plan.exclusionsToClear, ["dietary"]);
  });

  it("ignores departments that are not type defaults", () => {
    const plan = planResponsibilityExclusionsFromCheckboxSync({
      typeDefaultDepartmentIds: ["dietary"],
      previousSelectedDepartmentIds: ["plant"],
      nextSelectedDepartmentIds: [],
    });
    assert.deepEqual(plan.exclusionsToAdd, []);
    assert.deepEqual(plan.exclusionsToClear, []);
  });
});
