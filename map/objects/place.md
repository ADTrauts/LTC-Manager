---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# A visible place and a missing Menu

**Which rooms belong in the work list?** Facility Builder owns the physical tree and Department responsibility. Its [save actions](../../src/app/%28protected%29/admin/facility/builder/actions.ts#L998-L1037) call [`savePhysicalResponsibility`](../../src/lib/facility-builder/responsibility-service.ts#L6-L28) for a Facility-scoped Unit or Room (`UnitSpace`). [Department Builder](../../src/lib/department-administration/load-department-admin.ts#L52) reads those links through [`collectDepartmentActionableLocations`](../../src/lib/department-administration/department-locations.ts#L181-L255). A floor can appear to reach a room. Assigning the neighborhood alone does not opt in all its rooms. Check [ancestors, sibling rooms and Facility isolation](../../src/lib/locations/physical-responsibility-projection.test.ts#L245-L295).

**Does the room get Lunch?** The [room workspace](../../src/app/%28protected%29/unit/[unitId]/space-workspace-page.tsx#L121) calls [`resolveApplicableMenus`](../../src/lib/menu-runtime-db.ts#L245-L318). [`resolveApplicableMenusFromFacts`](../../src/lib/menu-runtime.ts#L305-L395) matches the explicit place and applicable root period by stable Cycle key and Menu mapping. A Phase can lead to its root. A Key Point cannot substitute. Check [exact rooms, dates, republishing and ambiguity](../../src/lib/menu-runtime.hermetic.test.ts#L188-L313).

**Impact.** Recheck [Review's use of the same resolver](../../src/lib/operational-review/compose-menu-review.ts#L154) if matching changes. Multiple matches must stay distinguishable. Seeing a Menu grants no access, creates no [Coverage](coverage.md) and supplies no proof of service.
