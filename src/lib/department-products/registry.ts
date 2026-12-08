/**
 * Vssyl Department Product registry.
 *
 * Vssyl Inc. publishes Department Products. A facility installs a product
 * as a Department row. This registry is not a shared-engine admission list
 * and not a plugin host.
 *
 * Industry and facility-type applicability are catalog metadata only.
 * They do not grant entitlement, release visibility, or installation.
 * Facility classification is derived from existing Organization.organizationType
 * and Facility.vocabularyProfile — not a second persisted taxonomy.
 *
 * A product existing in this registry does not make it customer-visible.
 * Customer visibility requires release status AVAILABLE.
 *
 * Product identity and facility Department identity are not the same thing.
 * Food and Nutrition is the Vssyl Product. Healthcare is its industry.
 * A new install is named Food and Nutrition. A facility may rename it.
 *
 * Compatibility:
 *   Canonical product key: HEALTHCARE_FOOD_NUTRITION
 *   Legacy alias / persisted install key: DIETARY
 *   DIETARY is not a second sellable Product. It resolves to the same lineage.
 */

import {
  FACILITY_INDUSTRIES,
  FACILITY_TYPES,
  type FacilityIndustry,
  type FacilityType,
} from "@/lib/facility-classification";

export const DEPARTMENT_PRODUCT_INDUSTRIES = FACILITY_INDUSTRIES;
export type DepartmentProductIndustry = FacilityIndustry;

export const DEPARTMENT_PRODUCT_FACILITY_TYPES = FACILITY_TYPES;
export type DepartmentProductFacilityType = FacilityType;

export const DEPARTMENT_PRODUCT_KEYS = [
  "HEALTHCARE_FOOD_NUTRITION",
  "EVS",
  "PLANT",
  "CAFETERIA_DINING",
] as const;
export type DepartmentProductKey = (typeof DEPARTMENT_PRODUCT_KEYS)[number];

/**
 * Historical commercial/install key. One product lineage — not a second Product.
 * Persisted Department.key and FacilityDepartmentEntitlement.departmentKey stay
 * on this value so existing installations and Stripe metadata do not fork.
 */
export const LEGACY_DEPARTMENT_PRODUCT_ALIASES = {
  DIETARY: "HEALTHCARE_FOOD_NUTRITION",
} as const satisfies Record<string, DepartmentProductKey>;

export type LegacyDepartmentProductAlias = keyof typeof LEGACY_DEPARTMENT_PRODUCT_ALIASES;

export type DepartmentProductReferenceKey = DepartmentProductKey | LegacyDepartmentProductAlias;

export const DEPARTMENT_PRODUCT_RELEASE_STATUSES = [
  "DEVELOPMENT",
  "AVAILABLE",
  "RETIRED",
] as const;
export type DepartmentProductReleaseStatus = (typeof DEPARTMENT_PRODUCT_RELEASE_STATUSES)[number];
export type DepartmentProductStatus = DepartmentProductReleaseStatus;

/**
 * Optional exact-key domain module attached to a product.
 * Null means the product uses shared Vssyl Core only.
 */
export type DepartmentProductDomainCapability = "dietary" | "evs" | "plant";

/**
 * References to existing product-owned starters.
 * Values name current modules; they do not copy starter data.
 */
export type DepartmentProductStarterRefs = {
  /** Configuration-time operating-rhythm starter. Plant has none. */
  cycleStarter?: "dietary" | "evs" | "cafeteria";
  /** `OPERATIONAL_ROLE_REGISTRY` keyed by productKey — product-authoring. */
  assignmentRoles?: true;
  /** Generic Team Member / Lead / Supervisor / Manager tiers — lazy on load. */
  jobRoleTiers?: "generic";
  /** Facility Builder responsibility presets — configuration-time. */
  responsibilityPresets?: true;
  /** Department may own first-class Menus. Not a Menu schema hard-code. */
  menus?: true;
};

export type DepartmentProduct = {
  productKey: DepartmentProductKey;
  name: string;
  /**
   * Persisted Department.key and entitlement.departmentKey for this lineage.
   * May differ from productKey when a legacy install key is preserved.
   */
  installationKey: string;
  /** Default facility Department.name on first install. Not the commercial name. */
  defaultDepartmentName: string;
  industry: DepartmentProductIndustry;
  /** Operating environments this Product was designed for. Not a second Product. */
  facilityTypes: readonly DepartmentProductFacilityType[];
  status: DepartmentProductReleaseStatus;
  /** Customer marketplace subtitle. Omit for products that are not customer-visible. */
  shortDescription?: string;
  /** Customer marketplace capability list. Only certified AVAILABLE products declare these. */
  customerCapabilities?: readonly string[];
  /** Display / bootstrap sort on the facility Department row. */
  sortOrder: number;
  domainCapability: DepartmentProductDomainCapability | null;
  starters: DepartmentProductStarterRefs;
  /**
   * Certified product release label, such as "1.0".
   * Null until a release is declared. Not a git SHA and not a template version.
   */
  versionLabel: string | null;
  /** ISO date (YYYY-MM-DD) that release became the current customer release. */
  releasedOn: string | null;
};

const DEPARTMENT_PRODUCTS: readonly DepartmentProduct[] = [
  {
    productKey: "HEALTHCARE_FOOD_NUTRITION",
    name: "Food and Nutrition",
    installationKey: "DIETARY",
    defaultDepartmentName: "Food and Nutrition",
    industry: "HEALTHCARE",
    facilityTypes: ["HOSPITAL", "LONG_TERM_CARE"],
    status: "AVAILABLE",
    shortDescription: "Food and nutrition operations for hospitals and long-term care.",
    customerCapabilities: [
      "Operating Rhythm",
      "Records",
      "Menus",
      "People & Coverage",
      "Audit / Reports",
    ],
    sortOrder: 10,
    domainCapability: "dietary",
    starters: {
      cycleStarter: "dietary",
      assignmentRoles: true,
      jobRoleTiers: "generic",
      responsibilityPresets: true,
      menus: true,
    },
    versionLabel: null,
    releasedOn: null,
  },
  {
    productKey: "EVS",
    name: "Environmental Services",
    installationKey: "EVS",
    defaultDepartmentName: "Environmental Services",
    industry: "HEALTHCARE",
    facilityTypes: ["HOSPITAL", "LONG_TERM_CARE"],
    status: "AVAILABLE",
    shortDescription:
      "Housekeeping coverage, operating windows, and cleaning Records for hospitals and long-term care.",
    customerCapabilities: [
      "Operating Rhythm",
      "Records",
      "People & Coverage",
      "Assignments",
      "Audit / Reports",
    ],
    sortOrder: 20,
    domainCapability: "evs",
    starters: {
      cycleStarter: "evs",
      assignmentRoles: true,
      jobRoleTiers: "generic",
      responsibilityPresets: true,
    },
    versionLabel: "1.0",
    releasedOn: "2026-11-24",
  },
  {
    productKey: "PLANT",
    name: "Facility Plant Operations",
    installationKey: "PLANT",
    defaultDepartmentName: "Plant Operations",
    industry: "HEALTHCARE",
    facilityTypes: ["HOSPITAL", "LONG_TERM_CARE"],
    status: "AVAILABLE",
    sortOrder: 30,
    domainCapability: "plant",
    shortDescription:
      "Manage facility maintenance requests, Issues, Work Orders, Assets, and Preventive Maintenance in one operational workspace.",
    customerCapabilities: [
      "Maintenance Requests and triage",
      "Issues and Work Orders",
      "Asset maintenance history",
      "Preventive Maintenance",
      "Records and Procedures",
      "Labor, parts, and vendor expense capture",
    ],
    starters: {
      assignmentRoles: true,
      jobRoleTiers: "generic",
      responsibilityPresets: true,
    },
    versionLabel: "1.0",
    releasedOn: "2026-10-07",
  },
  {
    // Blueprint: docs/product/18_CAFETERIA_DINING.md. Released for customer install 2026-12-08.
    productKey: "CAFETERIA_DINING",
    name: "Cafeteria Dining",
    installationKey: "CAFETERIA",
    defaultDepartmentName: "Cafeteria Dining",
    industry: "OTHER",
    facilityTypes: ["OTHER"],
    status: "AVAILABLE",
    shortDescription:
      "Multi-station cafeteria and business dining: dayparts, station Menus, and station staffing.",
    customerCapabilities: [
      "Operating Rhythm",
      "Records",
      "Menus",
      "People & Coverage",
      "Audit / Reports",
    ],
    sortOrder: 40,
    domainCapability: null,
    starters: {
      cycleStarter: "cafeteria",
      assignmentRoles: true,
      jobRoleTiers: "generic",
      responsibilityPresets: true,
      menus: true,
    },
    versionLabel: "1.0",
    releasedOn: "2026-12-08",
  },
];

const PRODUCT_BY_KEY = new Map<string, DepartmentProduct>(
  DEPARTMENT_PRODUCTS.map((product) => [product.productKey, product]),
);

/**
 * Installed Department.key → Product. Needed when the install key differs from the product key
 * and has no legacy alias (CAFETERIA_DINING installs as CAFETERIA). Dietary resolves through
 * LEGACY_DEPARTMENT_PRODUCT_ALIASES instead.
 */
const PRODUCT_BY_INSTALLATION_KEY = new Map<string, DepartmentProduct>(
  DEPARTMENT_PRODUCTS.filter((product) => product.installationKey !== product.productKey).map(
    (product) => [product.installationKey, product],
  ),
);

function findCommittedProduct(canonical: string): DepartmentProduct | null {
  return PRODUCT_BY_KEY.get(canonical) ?? PRODUCT_BY_INSTALLATION_KEY.get(canonical) ?? null;
}

/**
 * Test-only Product status overlay. Never mutates committed DEPARTMENT_PRODUCTS.
 * Production Next.js refuses the override unless an explicit certification flag is set.
 */
const TEST_STATUS_OVERRIDES = new Map<string, DepartmentProductReleaseStatus>();

function assertDepartmentProductStatusOverrideAllowed() {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_DEPARTMENT_PRODUCT_STATUS_OVERRIDE !== "1"
  ) {
    throw new Error("Department Product status overrides are test-only.");
  }
}

function applyDepartmentProductStatusOverride(
  product: DepartmentProduct,
): DepartmentProduct {
  const override = TEST_STATUS_OVERRIDES.get(product.productKey);
  if (!override || override === product.status) return product;
  return { ...product, status: override };
}

/** Controlled AVAILABLE / RETIRED simulation. Pass null to clear one key. */
export function overrideDepartmentProductStatusForTest(
  productKey: string,
  status: DepartmentProductReleaseStatus | null,
): void {
  assertDepartmentProductStatusOverrideAllowed();
  const canonical = canonicalizeDepartmentProductKey(productKey);
  if (!canonical) return;
  if (status === null) {
    TEST_STATUS_OVERRIDES.delete(canonical);
    return;
  }
  TEST_STATUS_OVERRIDES.set(canonical, status);
}

export function resetDepartmentProductStatusOverridesForTest(): void {
  TEST_STATUS_OVERRIDES.clear();
}

/** Committed registry status, ignoring any test overlay. */
export function getCommittedDepartmentProductStatus(
  productKey: string | null | undefined,
): DepartmentProductReleaseStatus | null {
  const canonical = canonicalizeDepartmentProductKey(productKey);
  if (!canonical) return null;
  return findCommittedProduct(canonical)?.status ?? null;
}

export function canonicalizeDepartmentProductKey(
  key: string | null | undefined,
): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed in LEGACY_DEPARTMENT_PRODUCT_ALIASES) {
    return LEGACY_DEPARTMENT_PRODUCT_ALIASES[trimmed as LegacyDepartmentProductAlias];
  }
  return trimmed;
}

export function isLegacyDepartmentProductAlias(
  key: string | null | undefined,
): key is LegacyDepartmentProductAlias {
  return key === "DIETARY";
}

export function isCanonicalDepartmentProductKey(
  key: string | null | undefined,
): key is DepartmentProductKey {
  return (
    key === "HEALTHCARE_FOOD_NUTRITION" ||
    key === "EVS" ||
    key === "PLANT" ||
    key === "CAFETERIA_DINING"
  );
}

export function getDepartmentProduct(
  productKey: string | null | undefined,
): DepartmentProduct | null {
  const canonical = canonicalizeDepartmentProductKey(productKey);
  if (!canonical) return null;
  const product = findCommittedProduct(canonical);
  return product ? applyDepartmentProductStatusOverride(product) : null;
}

export function isDepartmentProductKey(
  key: string | null | undefined,
): key is DepartmentProductReferenceKey {
  return getDepartmentProduct(key) !== null;
}

export function departmentProductLineageKeys(
  product: { productKey: string; installationKey: string },
): readonly string[] {
  if (product.installationKey === product.productKey) {
    return [product.productKey];
  }
  return [product.productKey, product.installationKey];
}

export function persistableDepartmentProductKey(
  key: string | null | undefined,
): string | null {
  return getDepartmentProduct(key)?.installationKey ?? null;
}

export function departmentProductKeysBelongToSameLineage(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const leftProduct = getDepartmentProduct(left);
  const rightProduct = getDepartmentProduct(right);
  return Boolean(leftProduct && rightProduct && leftProduct.productKey === rightProduct.productKey);
}

export function matchDepartmentRecordForProduct<T extends { key: string }>(
  departments: readonly T[],
  product: { productKey: string; installationKey: string },
): T | undefined {
  return (
    departments.find((row) => row.key === product.installationKey) ??
    departments.find((row) => row.key === product.productKey)
  );
}

export function matchEntitlementStatusForProduct(
  entitlements: readonly { departmentKey: string; status: "ACTIVE" | "REVOKED" }[],
  product: { productKey: string; installationKey: string },
): "ACTIVE" | "REVOKED" | null {
  // The persisted installation key is authoritative when legacy alias rows coexist.
  // A stale alias must not undo an explicit canonical revocation (or vice versa).
  const canonical = entitlements.find((row) => row.departmentKey === product.installationKey);
  if (canonical) return canonical.status;
  const lineage = new Set(departmentProductLineageKeys(product));
  const matches = entitlements.filter((row) => lineage.has(row.departmentKey));
  if (matches.some((row) => row.status === "ACTIVE")) return "ACTIVE";
  if (matches.length > 0) return "REVOKED";
  return null;
}

export function listDepartmentProducts(): readonly DepartmentProduct[] {
  if (TEST_STATUS_OVERRIDES.size === 0) return DEPARTMENT_PRODUCTS;
  return DEPARTMENT_PRODUCTS.map(applyDepartmentProductStatusOverride);
}

export function listDepartmentProductsForIndustry(
  industry: DepartmentProductIndustry,
): readonly DepartmentProduct[] {
  return listDepartmentProducts().filter((product) => product.industry === industry);
}

/**
 * Interpret an existing facility Department.key as a Vssyl product installation.
 * User-created keys that are not registry products return null.
 */
export function resolveDepartmentProductForInstallationKey(
  departmentKey: string | null | undefined,
): DepartmentProduct | null {
  return getDepartmentProduct(departmentKey);
}

/** AVAILABLE products may be sold, entitled, and newly installed. */
export function isDepartmentProductOfferedForSale(product: {
  status: DepartmentProductReleaseStatus;
}): boolean {
  return product.status === "AVAILABLE";
}

/** Customer marketplace and new facility installation. */
export function isDepartmentProductAvailableForInstall(product: {
  status: DepartmentProductReleaseStatus;
}): boolean {
  return isDepartmentProductOfferedForSale(product);
}

export function isDepartmentProductCustomerVisible(product: {
  status: DepartmentProductReleaseStatus;
}): boolean {
  return product.status === "AVAILABLE";
}

/**
 * Commercially recognized products may keep an existing entitlement.
 * DEVELOPMENT is never a customer commercial product.
 */
export function isDepartmentProductCommerciallyRecognized(product: {
  status: DepartmentProductReleaseStatus;
}): boolean {
  return product.status === "AVAILABLE" || product.status === "RETIRED";
}

/**
 * Whether this Department's installed Product offers Menus.
 * Resolves DIETARY → Food and Nutrition. Not a Menu-table hard-code.
 */
export function departmentProductOffersMenus(departmentKey: string | null | undefined): boolean {
  return getDepartmentProduct(departmentKey)?.starters.menus === true;
}
