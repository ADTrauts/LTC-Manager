---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# A notice disappeared while the work stayed open

**When did priority change?** The [scheduled route](../../src/app/api/internal/scheduled-evaluation/route.ts#L8) enters [`handleScheduledEvaluationCron`](../../src/lib/scheduled-evaluation/cron.ts#L28-L66). It can skip an overlapping run or report incomplete work. [`runScheduledEvaluations`](../../src/lib/scheduled-evaluation/run.ts#L34-L80) dispatches [registered domain evaluators](../../src/lib/scheduled-evaluation/registry.ts#L17-L42). For a staffing gap follow [`evaluateCoverageTimeBoundaries`](../../src/lib/scheduling/coverage-episodes/time-evaluation.ts#L33-L100). Check [service end, removed need and Facility clocks](../../src/lib/scheduling/coverage-episodes/coverage-time-evaluation.db.test.ts#L220-L387). Expiring attention supplies no replacement employee.

**Who saw it?** Follow the [outbox consumer](../../src/lib/notifications/processing.ts#L159) and the recipient's [active count and Notification Center](../../src/lib/notifications/queries.ts#L105-L208). Check Facility, recipient, scope, expiry and list limits. The [read action](../../src/app/%28protected%29/notifications/actions.ts#L17-L19) calls [`markNotificationRead`](../../src/lib/notifications/lifecycle.ts#L27-L103). Reading and acknowledging are distinct recipient actions. Neither completes the underlying work.

**Counterexample.** [Extending a deadline](../../src/lib/asset-operations/work-order-overdue-attention.db.test.ts#L196-L255) can end overdue attention while the Work Order remains assigned. Verify [closeout](repair-closeout.md) separately. A [Dashboard row](record-attention.md) can also combine signals. Its absence cannot confirm delivery, reading or resolution.
