---
status: stale
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# Why does a range differ from today's Dashboard?

**Rebuild each day.** [Reports](../../src/app/%28protected%29/reports/page.tsx#L196) calls [`loadOperationalReviewRange`](../../src/lib/operational-review/load-operational-review-range.ts#L25-L114). It validates the dates, loads facts in batches and calls `composeOperationalReviewDay` for each key. [`aggregateOperationalReviewDays`](../../src/lib/operational-review/compose-operational-review-range.ts#L55-L145) keeps separate totals by domain. Test [one day, changed cadence and versioned Coverage](../../src/lib/operational-review/compose-operational-review-range.hermetic.test.ts#L134-L242). Multiplying today's requirements by the number of days loses those changes.

**Follow one missing check.** [Department Records](../../src/lib/audit/load-audit-records.ts#L373-L388) feed [`auditOperationalRecords`](../../src/lib/audit/audit-records.ts#L259-L368). Match the effective schedule, service day and [requirement key](../objects/record-requirement.md) to saved evidence. Check [room and export scope](../../src/lib/audit/historical-records.hermetic.test.ts#L107-L138), [successor date, overdue today, missed in the past and no configuration](../../src/lib/audit/historical-records.hermetic.test.ts#L187-L229), and [waiver without completion](../../src/lib/audit/historical-records.hermetic.test.ts#L297-L314).

**Impact.** A revised daily rule can affect both single days and ranges. Keep missing inputs visible. [Unavailable and partial days](../../src/lib/operational-review/compose-operational-review-range.hermetic.test.ts#L263-L349) must not inflate the denominator or imply a clear day. Changing a report total cannot alter recorded times, evidence or [current attention](record-attention.md).

**Schedule history.** A [boundary-only closure](../../src/lib/canonical-logs/attachment-service.ts) retains the previous schedule revision. A gap, cancelled successor or unrelated department cannot establish [reliable history](../../src/lib/operational-review/historical-attachment.ts). See the [history controls](../../src/lib/operational-review/historical-attachment.hermetic.test.ts).

Pending verification on the integrated Records revision. The last verified revision above predates the assignment lifecycle change.

**Scheduled and event history.** [Selected checks](../../src/app/%28protected%29/reports/audit-records-panel.tsx) and [formal exports](../../src/lib/compliance-report/compose-compliance-report.ts) use the same completion and exception sets. The overview keeps all scheduled forms in the selected location. Use the [Log Book](../../src/lib/operational-evidence/log-book.ts) to see a saved room or export as-needed events. [Waiver writes](../../src/lib/audit/create-waiver.ts) re-read an eligible missed requirement. Recheck linked answers, version and unit history with the [report cases](../../src/lib/compliance-report/phase-6-compliance-report.hermetic.test.ts).

**Operator changes.** The [history scope](../../src/lib/audit/record-history-scope.ts) checks the service date and saved operator period. A former operator's day creates no missed checks or waiver choices for its replacement. Facility Administrators retain read-only compliance history. Check both directions in the [handover fixture](../../src/lib/department-authority/cda06-handover.db.test.ts).

**Universal entry.** The [audit projection](../../src/lib/audit/load-audit-records.ts) orders repeated answers by group, row and column. Export selections and calculated values from the saved answers. Verify the [mixed response tests](../../src/lib/audit/historical-records.hermetic.test.ts).

**Records UI.** Use the [history grid](../../src/components/canonical-logs/run-target-logs-section.tsx) to distinguish unscheduled days and unavailable expectations from missed checks. Follow a saved record into Log Book or inspect [day and range answers](../../src/app/%28protected%29/reports/audit-records-panel.tsx). Count the parent check once even when a recheck is linked.

**Integration checks.** The [audit projection](../../src/lib/audit/audit-records.ts) keeps recheck answers, row order and saved units together. The [report](../../src/lib/compliance-report/compose-compliance-report.ts) preserves repeated response keys. Follow each recheck through its immediate parent on the same assignment. Check a failed recheck and its passing follow-up in CSV, workbook and PDF. Only the original fills a scheduled slot.

**Applying dates.** A room, equipment or scheduled form outside the current options stays selected until explicitly cleared. The [historical filter tests](../../src/lib/operational-review/review-date-form.hermetic.test.ts) check each named select and its selected option.

**Same room name in several neighborhoods.** The [room choices](../../src/lib/operational-review/room-choice-labels.ts) use an authorized parent name for navigation. A choice such as `1B Lighthouse / Servery` still submits `spaceId`. The [Log Book](../../src/lib/operational-evidence/log-book.ts) matches the room saved on the entry, including equipment at capture. The [scheduled export](../../src/app/%28protected%29/reports/export/route.ts) matches the assignment target. Its current filter and [download name](../../src/lib/compliance-report/report-filename.ts) can change after a rename. Keep the historical location on each row.
