# CAL-05 · Approving one day of Food and Nutrition service

The [December 7 decisions](https://github.com/ADTrauts/LTC-Manager/blob/8b433204b6cbdd27ba81ab8a81a9d1dcec9b7e60/docs/calendar/DECISIONS.md#cal-05-authorization--december-7-2026) authorize a separate implementation for review. This change covers one published observance, one future facility service date and one location in an installed Food and Nutrition Department. Only one response can govern a Department on that date.

## Manager walkthrough

1. In Calendar preview, choose a date, a published facility observance and the responsible Unit or Space. Compare two published root Cycles. This step stays read-only. The comparison note remains in the browser.
2. Review the change to hours and staffing and the list of obligations. For example, the retail counter can move from 10 am–2 pm with two cooks to 11 am–1 pm with one. Resident meals stay at noon–1 pm with two staff. Publication of the observance alone has no effect.
3. Supply a separate reason for the Department history and choose **Approve for this date**. A manager with existing authority over both Rhythm and Coverage must make the decision. Facility publication rights alone are insufficient. A contracted Department stays with its governing operator.
4. Reopen that date to see the governing hours, staffing needs, actor, reason, source revision and earlier decisions. **Restore ordinary operation** appends a new decision. Staffing owners continue to manage shifts and named assignments.

## What happens when the facility changes the date

| State when the published source changes | Consequence on the original service date |
| --- | --- |
| No saved assignments or prior board decision | Withdraw the forecast and return to ordinary operation. An approval never follows an observance to another date. A new comparison can use the corrected source. |
| First saved assignment, including a populated draft | Keep the original basis. The manager reviews the existing work before retaining the prepared service, restoring ordinary hours or approving a new comparison. |
| Confirmed or reopened | Record an explicit revision and preserve the prior plan and placements. Reopening a confirmed board requires staffing authority. Review Coverage again before confirming. |
| Closed, active or completed work | Preserve the governing decision and established facts. Calendar cannot rewrite them. |
| Service begins with an unresolved review | Fulfill the original prepared plan. The pending change never takes effect. The review entry remains in history. |

A missing inspection slot, overlapping operating versions, changed location, uncertain operator, incompatible zone or unsupported dependent Phase, milestone or Key Point requires resolution by its owner. Calendar has no override for protected obligations. Independent Records, waivers, inspections and Plant preventive maintenance continue to use their own schedules.

## Evidence and boundaries

- [Approval](../../src/lib/calendar-activation/service.ts) rechecks the live session, operator, comparison, owner dependencies and staffing board under the facility and board locks. The [read-only comparison](../../src/lib/calendar-preview/service.ts) and approval share the same source resolver. The server recomputes hours and counts.
- [Source changes](../../src/lib/calendar-activation/source-change.ts) and [board establishment](../../src/lib/calendar-activation/establishment.ts) preserve immutable revisions, the decision’s original zone, instants, location, operator, requirement versions and board fingerprint. [Concurrency tests](../../src/lib/calendar-activation/service.db.test.ts) · [Placement and lifecycle tests](../../src/lib/calendar-activation/establishment.db.test.ts)
- [Dated Cycles](../../src/lib/operational-cycles/calendar-day.ts) and [Coverage](../../src/lib/scheduling/coverage-expectations/calendar-coverage.ts) apply the scoped replacement. Separate room and Department partitions protect unrelated service. [Planning, suggestions, Run, menus, Coverage and Review](../../src/lib/operational-cycles/calendar-day.db.test.ts) · [Protected obligations](../../src/lib/calendar-activation/obligations.db.test.ts)
- [Unit tablets](../../src/lib/offline/process-sync-command.ts) and [Space replay](../../src/lib/offline/space/service.ts) check the governing revision and service day before effects. Existing receipts stay idempotent. Reconnecting cannot create missing historical work. [Unit tests](../../src/lib/offline/runtime-api.test.ts) · [Space tests](../../src/lib/offline/space/space.db.test.ts)
- [Signed-in browser checks](../../tests/facility-administrator-browser/calendar-preview.spec.ts) cover the private GET comparison, deliberate approval, reload, withdrawal and partner access. The board lifecycle suite uses a persisted closed plan because the existing product has no close-board command.

## Release sequence

One additive [migration](../../prisma/migrations/20261207120000_department_calendar_decisions/migration.sql) creates the Department decision history. Shared readers require this table even on ordinary days. Apply it to staging with approval before exercising the protected Preview. Verify the signed-in workflow there before merge. After merge, apply the migration to production only with separate approval before verifying the staged Production build. Review again before promotion.

This phase introduces no event authoring, recurring automation, external calendar synchronization or changes to production schedules. It does not certify the broader Calendar program.
