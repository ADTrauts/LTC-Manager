---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# A vendor shift and a room Coverage gap

**Who can see a name?** [`decideDepartmentAccess`](../../src/lib/department-authority/access.ts#L40-L62) uses [operator, acceptance and membership](../../src/lib/department-authority/resolve.ts#L165-L241). With enforcement on and the vendor head accepted, a Facility Administrator acting solely as administrator gets `SUMMARY`. [Dashboard Coverage](../../src/lib/dashboard/cards/present.ts#L91-L128) shows counts. The [Assignment board](../../src/app/%28protected%29/staffing/assignments/page.tsx#L63-L91) checks [authority](../../src/lib/scheduling/operational-assignments/assignment-authority.ts#L96-L114) before loading names. In `SUMMARY`, [`applyDepartmentChangeCeiling`](../../src/lib/department-authority/changes.ts#L16-L42) denies board access. Read-only compliance Records remain available. Before acceptance, for a head or member, or with enforcement off, this gate returns `MANAGE`. Role and sign-in rules still apply. Test [acceptance](../../src/lib/department-authority/department-authority.hermetic.test.ts#L438-L453) and [summary](../../src/lib/dashboard/cards/present.hermetic.test.ts#L85-L109).

**What counts toward Coverage?**

1. [Employee Builder](../../src/lib/department-administration/people-organization.ts#L49-L81) supplies people, Teams and [role eligibility](../../src/lib/employee-operational-qualifications/assignment-eligibility.ts#L11-L48). A [shift](../../src/lib/scheduling/canonical-shift-service.ts#L106-L148) schedules time. Neither a shift nor Team membership fills the need. [An authorized exception](../../src/lib/scheduling/operational-assignments/canonical-assignment.db.test.ts#L53-L97) does not grant a qualification. Check [qualification and exceptions](../../src/lib/employee-operational-qualifications/eligibility.hermetic.test.ts#L41-L100).
2. Department Builder [publishes needs](../../src/lib/scheduling/coverage-expectations/service.ts#L393-L457). [Run](../../src/lib/runtime-location-state/compose.ts#L289-L344) uses the effective Cycle and [scoped Assignments after call-offs](../../src/lib/runtime-location-state/prefetch.ts#L333-L379).
3. [`evaluateCoverageSlots` and its matchers](../../src/lib/scheduling/coverage-expectations/evaluate-coverage.ts#L103-L230) count distinct people on overlapping [planned or active](../../src/lib/scheduling/coverage-expectations/evaluate-coverage.ts#L23) Assignments for the role and explicit Spaces, otherwise Unit. Missing or draft plan stays pending. With a visible plan, zero matches means uncovered and a short count means at risk. No applicable need creates no gap.

Check [empty Assignments](../../src/lib/scheduling/coverage-expectations/coverage-expectations.hermetic.test.ts#L624-L641) and [sibling rooms, call-off and replacement](../../src/lib/runtime-location-state/coverage-space-prefetch.db.test.ts#L314-L426). A changed count does not rewrite the Assignment.
