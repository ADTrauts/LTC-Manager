import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  deriveFacilityDepartmentCatalog,
  evaluateCustomerDepartmentOperability,
  evaluateDepartmentForAudience,
  getDepartmentProduct,
  hasInternalDepartmentProductAccess,
  customerCurrentDepartmentLabel,
  isCustomerCurrentDepartmentProductKey,
  listDepartmentProducts,
  marketplaceDenialReason,
  overrideDepartmentProductStatusForTest,
  resetDepartmentProductStatusOverridesForTest,
  resolveCommercialEntitlement,
  resolvePublishedDepartmentProductKeys,
  selectCustomerOperableDepartments,
  shouldPresentDepartmentOnCustomerCurrentSurface,
  DepartmentProductInstallError,
} from "./index";

function source(relative: string) {
  return readFileSync(join(process.cwd(), relative), "utf8");
}

describe("Department Product release visibility", () => {
  it("keeps Dietary, EVS, and Plant AVAILABLE", () => {
    assert.equal(getDepartmentProduct("DIETARY")?.status, "AVAILABLE");
    assert.equal(getDepartmentProduct("HEALTHCARE_FOOD_NUTRITION")?.status, "AVAILABLE");
    assert.equal(getDepartmentProduct("EVS")?.status, "AVAILABLE");
    assert.equal(getDepartmentProduct("PLANT")?.status, "AVAILABLE");
    assert.deepEqual(
      listDepartmentProducts().map((product) => product.productKey),
      ["HEALTHCARE_FOOD_NUTRITION", "EVS", "PLANT", "CAFETERIA_DINING"],
    );
  });

  it("returns Dietary, EVS, Plant, and Cafeteria Dining from the customer marketplace catalog", () => {
    const catalog = deriveFacilityDepartmentCatalog({
      departments: [
        { id: "dept_dietary", key: "DIETARY", isActive: true },
        { id: "dept_evs", key: "EVS", isActive: true },
        { id: "dept_plant", key: "PLANT", isActive: true },
      ],
      entitlements: [{ departmentKey: "DIETARY", status: "ACTIVE" }],
      entitlementsEnforced: true,
    });
    assert.deepEqual(
      catalog.map((item) => item.productKey),
      ["HEALTHCARE_FOOD_NUTRITION", "EVS", "PLANT", "CAFETERIA_DINING"],
    );
    assert.equal(catalog[0]?.installationKey, "DIETARY");
    assert.equal(catalog[0]?.installed, true);
    assert.equal(catalog[0]?.availableToAdd, false);
    const evs = catalog.find((item) => item.productKey === "EVS");
    assert.equal(evs?.installed, true);
    assert.equal(evs?.operable, false);
    assert.equal(evs?.availableToAdd, true);
    const plant = catalog.find((item) => item.productKey === "PLANT");
    assert.equal(plant?.installed, true);
    assert.equal(plant?.operable, false);
    assert.equal(plant?.availableToAdd, true);
  });

  it("offers uninstalled Plant as Add and keeps unentitled Plant out of the operable set when entitlements are enforced", () => {
    const catalog = deriveFacilityDepartmentCatalog({
      departments: [{ id: "dept_dietary", key: "DIETARY", isActive: true }],
      entitlements: [{ departmentKey: "DIETARY", status: "ACTIVE" }],
      entitlementsEnforced: true,
    });
    const plant = catalog.find((item) => item.productKey === "PLANT");
    assert.equal(plant?.installed, false);
    assert.equal(plant?.availableToAdd, true);
  });

  it("does not let unentitled Plant or unentitled EVS into the customer operable set", () => {
    const operable = selectCustomerOperableDepartments(
      [
        { id: "dept_dietary", key: "DIETARY", isActive: true },
        { id: "dept_evs", key: "EVS", isActive: true },
        { id: "dept_plant", key: "PLANT", isActive: true },
      ],
      {
        entitlements: [{ departmentKey: "DIETARY", status: "ACTIVE" }],
        billingStatus: "ACTIVE",
        entitlementsEnforced: true,
      },
    );
    assert.deepEqual(
      operable.map((row) => row.key),
      ["DIETARY"],
    );
  });
});

describe("Marketplace offer rules", () => {
  it("offers Add for AVAILABLE products that are not installed", () => {
    assert.equal(
      marketplaceDenialReason({ releaseStatus: "AVAILABLE", installed: false }),
      "add",
    );
  });

  it("shows Installed for AVAILABLE products that are already installed", () => {
    assert.equal(
      marketplaceDenialReason({ releaseStatus: "AVAILABLE", installed: true }),
      "installed",
    );
  });

  it("hides DEVELOPMENT products entirely", () => {
    assert.equal(
      marketplaceDenialReason({ releaseStatus: "DEVELOPMENT", installed: true }),
      "hidden",
    );
  });

  it("does not offer RETIRED products for new installation", () => {
    assert.equal(
      marketplaceDenialReason({ releaseStatus: "RETIRED", installed: false }),
      "retired",
    );
    const catalog = deriveFacilityDepartmentCatalog({
      products: [
        {
          ...listDepartmentProducts()[0]!,
          status: "RETIRED",
        },
      ],
      departments: [],
      entitlements: [],
    });
    assert.deepEqual(catalog, []);
  });
});

describe("Entitlement and operability", () => {
  it("denies AVAILABLE products that are installed but not entitled", () => {
    const result = evaluateCustomerDepartmentOperability({
      productKey: "DIETARY",
      releaseStatus: "AVAILABLE",
      installed: true,
      departmentActive: true,
      entitled: false,
    });
    assert.deepEqual(result, { operable: false, reason: "not_entitled" });
  });

  it("allows AVAILABLE + entitled + installed + active departments", () => {
    const result = evaluateCustomerDepartmentOperability({
      productKey: "DIETARY",
      releaseStatus: "AVAILABLE",
      installed: true,
      departmentActive: true,
      entitled: true,
    });
    assert.deepEqual(result, { operable: true, reason: "operable" });
  });

  it("never treats DEVELOPMENT as entitled or operable for customers", () => {
    assert.equal(
      resolveCommercialEntitlement({
        releaseStatus: "DEVELOPMENT",
        entitlementStatus: "ACTIVE",
        billingStatus: "ACTIVE",
        entitlementsEnforced: true,
        installed: true,
      }),
      false,
    );
    assert.equal(
      evaluateCustomerDepartmentOperability({
        productKey: "EVS",
        releaseStatus: "DEVELOPMENT",
        installed: true,
        departmentActive: true,
        entitled: true,
      }).operable,
      false,
    );
  });

  it("keeps an open trial Department operable and does not grandfather it after the window closes", () => {
    assert.equal(
      resolveCommercialEntitlement({
        releaseStatus: "AVAILABLE",
        entitlementStatus: null,
        billingStatus: "UNMANAGED",
        entitlementsEnforced: true,
        installed: true,
        trialInstalled: true,
        trialOpen: true,
      }),
      true,
    );
    assert.equal(
      resolveCommercialEntitlement({
        releaseStatus: "AVAILABLE",
        entitlementStatus: null,
        billingStatus: "UNMANAGED",
        entitlementsEnforced: false,
        installed: true,
        trialInstalled: true,
        trialOpen: false,
      }),
      false,
    );
    assert.equal(
      resolveCommercialEntitlement({
        releaseStatus: "AVAILABLE",
        entitlementStatus: "ACTIVE",
        billingStatus: "ACTIVE",
        entitlementsEnforced: true,
        installed: true,
        trialInstalled: true,
        trialOpen: false,
      }),
      true,
    );
    const catalog = deriveFacilityDepartmentCatalog({
      departments: [{ id: "dept_plant", key: "PLANT", isActive: true, trialInstalledAt: new Date("2026-12-09T00:00:00Z") }],
      entitlements: [],
      billingStatus: "UNMANAGED",
      entitlementsEnforced: true,
      trialOpen: true,
    });
    assert.equal(catalog.find((item) => item.productKey === "PLANT")?.operable, true);
    assert.equal(catalog.find((item) => item.productKey === "PLANT")?.licensed, false);
    const closed = deriveFacilityDepartmentCatalog({
      departments: [{ id: "dept_plant", key: "PLANT", isActive: true, trialInstalledAt: new Date("2026-12-01T00:00:00Z") }],
      entitlements: [],
      billingStatus: "UNMANAGED",
      entitlementsEnforced: false,
      trialOpen: false,
    });
    assert.equal(closed.find((item) => item.productKey === "PLANT")?.operable, false);
    const duringSetup = deriveFacilityDepartmentCatalog({
      departments: [{ id: "dept_plant", key: "PLANT", isActive: true, trialInstalledAt: new Date("2026-12-09T00:00:00Z") }],
      entitlements: [],
      billingStatus: "UNMANAGED",
      entitlementsEnforced: true,
      trialOpen: false,
      setupAccess: true,
    });
    assert.equal(duringSetup.find((item) => item.productKey === "PLANT")?.operable, true);
  });

  it("grandfathers unmanaged installed AVAILABLE products when entitlements are not enforced", () => {
    assert.equal(
      resolveCommercialEntitlement({
        releaseStatus: "AVAILABLE",
        entitlementStatus: null,
        billingStatus: "UNMANAGED",
        entitlementsEnforced: false,
        installed: true,
      }),
      true,
    );
    assert.equal(
      resolveCommercialEntitlement({
        releaseStatus: "DEVELOPMENT",
        entitlementStatus: null,
        billingStatus: "UNMANAGED",
        entitlementsEnforced: false,
        installed: true,
      }),
      false,
    );
  });

  it("grandfathers installed AVAILABLE products when enforcement is off even if facility billing is ACTIVE", () => {
    assert.equal(
      resolveCommercialEntitlement({
        releaseStatus: "AVAILABLE",
        entitlementStatus: null,
        billingStatus: "ACTIVE",
        entitlementsEnforced: false,
        installed: true,
      }),
      true,
    );
    const catalog = deriveFacilityDepartmentCatalog({
      departments: [
        { id: "dept_dietary", key: "DIETARY", isActive: true },
        { id: "dept_plant", key: "PLANT", isActive: true },
      ],
      entitlements: [{ departmentKey: "DIETARY", status: "ACTIVE" }],
      billingStatus: "ACTIVE",
      entitlementsEnforced: false,
    });
    const plant = catalog.find((item) => item.productKey === "PLANT");
    assert.equal(plant?.installed, true);
    assert.equal(plant?.licensed, false);
    assert.equal(plant?.operable, true);
    assert.equal(plant?.availableToAdd, false);
    const operable = selectCustomerOperableDepartments(
      [
        { id: "dept_dietary", key: "DIETARY", isActive: true },
        { id: "dept_plant", key: "PLANT", isActive: true },
      ],
      {
        entitlements: [{ departmentKey: "DIETARY", status: "ACTIVE" }],
        billingStatus: "ACTIVE",
        entitlementsEnforced: false,
      },
    );
    assert.deepEqual(
      operable.map((row) => row.key),
      ["DIETARY", "PLANT"],
    );
  });

  it("does not present an unentitled bootstrap Department as marketplace Installed when entitlements are enforced", () => {
    const catalog = deriveFacilityDepartmentCatalog({
      departments: [{ id: "dept_plant", key: "PLANT", isActive: true }],
      entitlements: [],
      billingStatus: "ACTIVE",
      entitlementsEnforced: true,
    });
    const plant = catalog.find((item) => item.productKey === "PLANT");
    assert.equal(plant?.installed, true);
    assert.equal(plant?.operable, false);
    assert.equal(plant?.availableToAdd, true);
  });

  it("keeps existing RETIRED entitled installations operable and blocks new ones", () => {
    assert.equal(
      evaluateCustomerDepartmentOperability({
        productKey: "DIETARY",
        releaseStatus: "RETIRED",
        installed: true,
        departmentActive: true,
        entitled: true,
      }).operable,
      true,
    );
    assert.equal(
      evaluateCustomerDepartmentOperability({
        productKey: "DIETARY",
        releaseStatus: "RETIRED",
        installed: false,
        departmentActive: false,
        entitled: true,
      }).reason,
      "not_installed",
    );
  });
});

describe("Internal development access", () => {
  it("lets Harbor staff exercise DEVELOPMENT products", () => {
    assert.equal(
      hasInternalDepartmentProductAccess({
        authKind: "harbor_staff",
        productKey: "EVS",
      }),
      true,
    );
    assert.equal(
      evaluateDepartmentForAudience({
        audience: "internal",
        productKey: "EVS",
        releaseStatus: "DEVELOPMENT",
        installed: true,
        departmentActive: true,
        entitled: false,
      }).operable,
      true,
    );
  });

  it("does not let feature flags grant DEVELOPMENT products to a normal customer user", () => {
    assert.equal(
      hasInternalDepartmentProductAccess({
        authKind: "user",
        productKey: "EVS",
      }),
      false,
    );
    assert.equal(
      hasInternalDepartmentProductAccess({
        authKind: "user",
        productKey: "PLANT",
      }),
      false,
    );
    const access = source("src/lib/department-products/eligibility.ts");
    assert.doesNotMatch(access, /evsOperationsEnabled/);
    assert.doesNotMatch(access, /plantOperationsEnabled/);
    const picker = source("src/lib/active-department-context.ts");
    assert.doesNotMatch(picker, /isEvsOperationsEnabled/);
    assert.doesNotMatch(picker, /isPlantOperationsEnabled/);
  });

  it("does not grant DEVELOPMENT products to facility manager roles by themselves", () => {
    assert.equal(
      hasInternalDepartmentProductAccess({
        authKind: "user",
        productKey: "EVS",
      }),
      false,
    );
    try {
      overrideDepartmentProductStatusForTest("EVS", "DEVELOPMENT");
      assert.throws(
        () => resolvePublishedDepartmentProductKeys(["EVS"]),
        (error: unknown) =>
          error instanceof DepartmentProductInstallError && error.code === "UNAVAILABLE_PRODUCT",
      );
    } finally {
      resetDepartmentProductStatusOverridesForTest();
    }
  });
});

describe("Customer current Department presentation", () => {
  it("presents AVAILABLE product keys on current customer labels and omits DEVELOPMENT", () => {
    assert.equal(isCustomerCurrentDepartmentProductKey("DIETARY"), true);
    assert.equal(isCustomerCurrentDepartmentProductKey("EVS"), true);
    assert.equal(isCustomerCurrentDepartmentProductKey("PLANT"), true);
    assert.equal(
      shouldPresentDepartmentOnCustomerCurrentSurface("EVS", "customer"),
      true,
    );
    assert.equal(
      shouldPresentDepartmentOnCustomerCurrentSurface("EVS", "internal"),
      true,
    );
    assert.equal(
      customerCurrentDepartmentLabel({ name: "Dietary", key: "DIETARY" }),
      "Dietary",
    );
    assert.equal(
      customerCurrentDepartmentLabel({
        name: "Plant Operations",
        key: "PLANT",
      }),
      "Plant Operations",
    );
    assert.equal(
      customerCurrentDepartmentLabel({ name: "Environmental Services", key: "EVS" }),
      "Environmental Services",
    );
    try {
      overrideDepartmentProductStatusForTest("EVS", "DEVELOPMENT");
      assert.equal(isCustomerCurrentDepartmentProductKey("EVS"), false);
      assert.equal(
        shouldPresentDepartmentOnCustomerCurrentSurface("EVS", "customer"),
        false,
      );
      assert.equal(
        customerCurrentDepartmentLabel({ name: "Environmental Services", key: "EVS" }),
        null,
      );
    } finally {
      resetDepartmentProductStatusOverridesForTest();
    }
  });
});

describe("Cross-surface eligibility authority", () => {
  it("uses one eligibility selector from picker, Admin, Employees, and Build Logs", () => {
    assert.match(
      source("src/lib/active-department-context.ts"),
      /loadCustomerOperableDepartments/,
    );
    assert.match(
      source("src/app/(protected)/admin/departments/page.tsx"),
      /loadCustomerOperableDepartments/,
    );
    assert.match(
      source("src/app/(protected)/employees/page.tsx"),
      /loadCustomerOperableDepartments/,
    );
    assert.match(
      source("src/app/(protected)/build/logs/page.tsx"),
      /loadCustomerOperableDepartments/,
    );
    assert.match(
      source("src/lib/locations/load-units-page.ts"),
      /loadCustomerOperableDepartments/,
    );
    assert.match(
      source("src/lib/facility-builder/load-facility-hierarchy.ts"),
      /loadCustomerOperableDepartments/,
    );
    assert.match(
      source("src/app/(protected)/admin/departments/[departmentId]/page.tsx"),
      /assertCustomerDepartmentContext/,
    );
    assert.match(
      source("src/lib/locations/adapt-projection.ts"),
      /shouldPresentDepartmentOnCustomerCurrentSurface/,
    );
    assert.match(
      source("src/lib/employees-department-tabs.ts"),
      /loadCustomerOperableDepartments/,
    );
    assert.match(
      source("src/app/(protected)/assets/builder/page.tsx"),
      /loadDepartmentsForCurrentSurface/,
    );
    assert.match(
      source("src/lib/scheduling/load-department-week-schedule.ts"),
      /loadCustomerOperableDepartments/,
    );
  });

  it("does not delete historical EVS or Plant rows to hide them", () => {
    const picker = source("src/lib/active-department-context.ts");
    assert.doesNotMatch(picker, /department\.delete/);
    assert.doesNotMatch(source("src/lib/department-products/eligibility.ts"), /deleteMany/);
    assert.match(source("src/lib/ensure-default-departments.ts"), /EVS/);
    assert.match(source("src/lib/ensure-default-departments.ts"), /PLANT/);
    const sourceLoad = source("src/lib/projection/load-source.ts");
    assert.match(sourceLoad, /departments:/);
    assert.doesNotMatch(sourceLoad, /isCustomerCurrentDepartmentProductKey/);
    assert.doesNotMatch(sourceLoad, /loadCustomerOperableDepartments/);
  });

  it("installs only after billing writes entitlements, and never from a failed update", () => {
    const add = source("src/lib/billing/add-departments.ts");
    assert.match(add, /stripe\.subscriptions\.update/);
    assert.match(add, /syncStripeSubscriptionById/);
    assert.doesNotMatch(add, /applyFacilitySubscription\(/);
    const apply = source("src/lib/billing/apply-stripe-event.ts");
    assert.match(apply, /isDepartmentProductCommerciallyRecognized/);
    assert.match(apply, /installDepartmentsForActiveEntitlements/);
    assert.doesNotMatch(add, /installDepartmentProduct\(/);
  });
});
