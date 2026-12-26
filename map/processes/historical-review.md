---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# Why does a range differ from today's Dashboard?

**Rebuild each day.** [Reports](../../src/app/%28protected%29/reports/page.tsx#L188) calls [`loadOperationalReviewRange`](../../src/lib/operational-review/load-operational-review-range.ts#L25-L114). It validates the dates, loads facts in batches and calls `composeOperationalReviewDay` for each key. [`aggregateOperationalReviewDays`](../../src/lib/operational-review/compose-operational-review-range.ts#L55-L145) keeps separate totals by domain. Test [one day, changed cadence and versioned Coverage](../../src/lib/operational-review/compose-operational-review-range.hermetic.test.ts#L154-L262). Multiplying today's requirements by the number of days loses those changes.

**Follow one missing check.** [Department Records](../../src/lib/audit/load-audit-records.ts#L352-L367) feed [`auditOperationalRecords`](../../src/lib/audit/audit-records.ts#L242-L345). Match the effective schedule, service day and [requirement key](../objects/record-requirement.md) to saved evidence. Check [room and export scope](../../src/lib/audit/historical-records.hermetic.test.ts#L105-L136), [successor date, overdue today, missed in the past and no configuration](../../src/lib/audit/historical-records.hermetic.test.ts#L185-L227), and [waiver without completion](../../src/lib/audit/historical-records.hermetic.test.ts#L295-L312).

**Impact.** A revised daily rule can affect both single days and ranges. Keep missing inputs visible. [Unavailable and partial days](../../src/lib/operational-review/compose-operational-review-range.hermetic.test.ts#L351-L437) must not inflate the denominator or imply a clear day. Changing a report total cannot alter recorded times, evidence or [current attention](record-attention.md).
