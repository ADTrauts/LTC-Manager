import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  departmentProductOffersMenus,
  getDepartmentProduct,
  isDepartmentProductAvailableForInstall,
  isDepartmentProductCustomerVisible,
  listDepartmentProducts,
  resolveDepartmentProductForInstallationKey,
} from "./registry";
import { getRolesForDepartment, isRoleValidForDepartment, OPERATIONAL_ROLE_REGISTRY } from "@/lib/scheduling/assignment-roles";

describe("Cafeteria Dining Department Product (AVAILABLE)", () => {
  it("is registered at AVAILABLE and is customer-visible and installable", () => {
    const product = getDepartmentProduct("CAFETERIA_DINING");
    assert.ok(product);
    assert.equal(product.name, "Cafeteria Dining");
    assert.equal(product.installationKey, "CAFETERIA");
    assert.equal(product.status, "AVAILABLE");
    assert.equal(product.domainCapability, null);
    assert.equal(product.versionLabel, "1.0");
    assert.equal(product.releasedOn, "2026-12-08");
    assert.equal(isDepartmentProductCustomerVisible(product), true);
    assert.equal(isDepartmentProductAvailableForInstall(product), true);
  });

  it("resolves the installed Department key CAFETERIA to the Product", () => {
    assert.equal(getDepartmentProduct("CAFETERIA")?.productKey, "CAFETERIA_DINING");
    assert.equal(resolveDepartmentProductForInstallationKey("CAFETERIA")?.productKey, "CAFETERIA_DINING");
  });

  it("keeps Food and Nutrition, EVS, and Plant AVAILABLE alongside Cafeteria Dining", () => {
    assert.equal(getDepartmentProduct("DIETARY")?.productKey, "HEALTHCARE_FOOD_NUTRITION");
    assert.equal(getDepartmentProduct("EVS")?.productKey, "EVS");
    assert.equal(getDepartmentProduct("PLANT")?.productKey, "PLANT");
    assert.equal(
      listDepartmentProducts().filter((product) => product.status === "AVAILABLE").length,
      4,
    );
  });

  it("offers Menus and the cafeteria Rhythm starter", () => {
    assert.equal(departmentProductOffersMenus("CAFETERIA"), true);
    assert.equal(getDepartmentProduct("CAFETERIA_DINING")?.starters.cycleStarter, "cafeteria");
  });

  it("gives the station roles to CAFETERIA only, with globally unique role keys", () => {
    const roles = getRolesForDepartment("CAFETERIA");
    assert.equal(roles.length, 9);
    assert.ok(isRoleValidForDepartment("STATION_COOK", "CAFETERIA"));
    assert.ok(!isRoleValidForDepartment("STATION_COOK", "DIETARY"));
    assert.ok(!isRoleValidForDepartment("COOK", "CAFETERIA"));
    assert.ok(!isRoleValidForDepartment("DISCHARGE_CLEAN", "CAFETERIA"));

    const keys = OPERATIONAL_ROLE_REGISTRY.map((role) => role.key);
    assert.equal(new Set(keys).size, keys.length, "operational role keys must be unique");
  });
});
