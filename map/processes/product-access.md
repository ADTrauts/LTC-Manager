---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# Available in the catalog, missing from Build

**Start with the attempted action.** [Operating Rhythm](../../src/app/%28protected%29/admin/departments/[departmentId]/operating-rhythm-section.tsx#L30-L42) calls [`resolveCycleAuthority`](../../src/lib/operational-cycles/cycle-authority.ts#L138-L190). For a customer using a registered Department Product, follow [`isCustomerDepartmentAccessAllowed`](../../src/lib/department-products/load-facility-catalog.ts#L231-L246) into [operability and commercial entitlement](../../src/lib/department-products/eligibility.ts#L52-L108).

- **Facility.** Check release status, active installation in this Facility and entitlement, including revocation and trial or enforcement exceptions. `AVAILABLE` alone permits selection. [Onboarding](../../src/app/api/onboarding/state/route.ts#L50-L74) separates [trial installation from starting the trial](../../src/lib/onboarding/trial.ts#L41-L100). [Billing](../../src/lib/billing/apply-stripe-event.ts#L12-L102) can grant access commercially while installation still needs recovery. Check [denial and expiry](../../src/lib/department-products/eligibility.hermetic.test.ts#L141-L207) and [grace and delayed installation](../../src/lib/onboarding/onboarding.db.test.ts#L100-L122).
- **Person.** Check [Department authority](../objects/coverage.md), the runtime flag, role and sign-in method. With access and runtime enabled a Supervisor may view Cycles. [Manage and publish](../../src/lib/operational-cycles/cycle-authority.ts#L54-L133) require additional authority. A purchase cannot upgrade a user's role. Test [Supervisor, Manager and Quick PIN](../../src/lib/operational-cycles/cycle-authority.hermetic.test.ts#L87-L185).

Use an actual customer path for verification. [Harbor assistance](../../src/lib/harbor-console/assistance-pilot.ts#L27-L54) has a [separate boundary](../../src/lib/harbor-console/assistance-pilot.hermetic.test.ts#L29) and cannot establish customer access.
