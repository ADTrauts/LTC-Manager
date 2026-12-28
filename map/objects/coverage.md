---
status: verified
verified_on: 2026-12-27
revision: 60dbb1469905a0e29b3cf313f146052c444367f9
---

# A vendor shift and a room Coverage gap

**Who can see a name?** [`decideDepartmentAccess`](../../src/lib/department-authority/access.ts#L40-L62) uses [operator, acceptance and membership](../../src/lib/department-authority/resolve.ts#L165-L241). With enforcement on and the vendor head accepted, a Facility Administrator acting solely as administrator gets `SUMMARY`. [Dashboard Coverage](../../src/lib/dashboard/cards/present.ts#L91-L128) shows counts. The [Assignment board](../../src/app/%28protected%29/staffing/assignments/page.tsx#L59-L87) checks [authority](../../src/lib/scheduling/operational-assignments/assignment-authority.ts#L96-L114) before loading names. In `SUMMARY`, [`applyDepartmentChangeCeiling`](../../src/lib/department-authority/changes.ts#L16-L42) denies board access. Read-only compliance Records remain available. Before acceptance, for a head or member, or with enforcement off, this gate returns `MANAGE`. Role and sign-in rules still apply. Test [acceptance](../../src/lib/department-authority/department-authority.hermetic.test.ts#L438-L453) and [summary](../../src/lib/dashboard/cards/present.hermetic.test.ts#L85-L109).

**What counts toward Coverage?**

1. [Employee Builder](../../src/lib/department-administration/people-organization.ts#L49-L81) supplies people, Teams and [role eligibility](../../src/lib/employee-operational-qualifications/assignment-eligibility.ts#L11-L48). A [shift](../../src/lib/scheduling/canonical-shift-service.ts#L106-L148) schedules time. Neither a shift nor Team membership fills the need. [An authorized exception](../../src/lib/scheduling/operational-assignments/canonical-assignment.db.test.ts#L54-L98) does not grant a qualification. Check [qualification and exceptions](../../src/lib/employee-operational-qualifications/eligibility.hermetic.test.ts#L41-L100).
2. Department Builder [publishes needs](../../src/lib/scheduling/coverage-expectations/service.ts#L393-L457). [Run](../../src/lib/runtime-location-state/compose.ts#L291-L346) uses the effective Cycle and [scoped Assignments after call-offs](../../src/lib/runtime-location-state/prefetch.ts#L333-L379).
3. [`evaluateCoverageSlots` and its matchers](../../src/lib/scheduling/coverage-expectations/evaluate-coverage.ts#L103-L230) count distinct people on overlapping [planned or active](../../src/lib/scheduling/coverage-expectations/evaluate-coverage.ts#L23) Assignments for the role and explicit Spaces, otherwise Unit. Missing or draft plan stays pending. With a visible plan, zero matches means uncovered and a short count means at risk. No applicable need creates no gap.

Check [empty Assignments](../../src/lib/scheduling/coverage-expectations/coverage-expectations.hermetic.test.ts#L624-L641) and [sibling rooms, call-off and replacement](../../src/lib/runtime-location-state/coverage-space-prefetch.db.test.ts#L314-L426). A changed count does not rewrite the Assignment.

## Why this coverage count?

From [Coverage by Unit / Duty](../../src/app/%28protected%29/staffing/assignments/page.tsx#L480-L530), follow the [selected service day](../../src/app/%28protected%29/staffing/assignments/page.tsx#L89-L142) to the [winning need](../../src/lib/scheduling/operational-assignments/build-coverage-summary.ts#L185-L225). The [explanation](../../src/lib/scheduling/operational-assignments/explain-board-coverage.ts) uses that row’s count, role, place and Cycle. The date on the plan can differ from the time the board was loaded.

**What if the plan changes during a load?** The [board reader](../../src/lib/scheduling/operational-assignments/load-assignment-board-snapshot.ts#L11-L28) uses one repeatable-read transaction for the Facility day, [Assignments and schedule](../../src/lib/scheduling/operational-assignments/load-daily-assignment-board.ts#L30-L117), plan, published needs, cycles and call-offs. A concurrent commit can change the next load. It cannot mix a new plan or call-off with an old Assignment in this count. The time shown describes the board load. Refresh to see later changes. Forms, history and separate access checks sit outside this snapshot. Check [a completion, plan reopening and call-off committed between reads](../../src/lib/scheduling/operational-assignments/canonical-assignment.db.test.ts#L103-L161).

A shift alone cannot fill a need. A draft with one match is provisional. For a confirmed need of two, one matching person leaves a gap of one. A completed Assignment stops counting here, even though its history remains. Reopening it can restore the count. No count proves attendance or service. A full count with an unexplained risk gets no reason.

The page checks Assignment viewing authority before loading names. The explanation additionally requires Assignment management and a [direct Facility password session](../../src/lib/explanations/department-snapshot.ts) at Supervisor or above with membership or leadership and MANAGE access. Withhold the explanation on a mismatched plan or day. No extra read per row. Check [scope and counts](../../src/lib/scheduling/operational-assignments/explain-board-coverage.hermetic.test.ts) and [a saved Assignment through completion and reopening](../../tests/assignment-browser/ci-gate.spec.ts#L99-L161). Opening a reason leaves the plan and Assignment intact.
