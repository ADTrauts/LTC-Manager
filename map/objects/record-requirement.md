---
status: stale
verified_on: 2026-12-28
revision: 636c5604c9071c80ca70e1c3efd544bd30d71f5d
---

# Record requirement and saved evidence

A scheduled check (`LogRequirement`) can exist before anyone saves evidence (`OperationalEvidenceRecord`). The slot needs its own identity so the employee and supervisor can follow the same obligation before and after submission.

## Who decides what?

1. **Build and scheduling.** One attachment can yield several checks. [`buildLogRequirementKey`](../../src/lib/logs-architecture/requirement-key.ts#L68-L88) includes the attachment, target, schedule and service date. Use the complete key. Two checks with the same cooler label can belong to different windows.
2. **Write.** The [Facility entry](../../src/lib/canonical-logs/submit-canonical-log.ts#L225-L312) checks evidence authority. The [partner entry](../../src/lib/canonical-logs/partner-log-write.ts#L54-L100) checks role and attachment scope separately. Both reach the canonical writer. It [determines status](../../src/lib/canonical-logs/submit-canonical-log.ts) and [persists evidence](../../src/lib/canonical-logs/submit-canonical-log.ts). Never call the internal writer to bypass these checks.
3. **Read.** [`matchRecord` and `applyRecordState`](../../src/lib/canonical-logs/resolve-log-requirements.ts#L127-L171) exclude linked rechecks when matching the scheduled slot. With no match, the time-based state remains. For an accepted, out-of-standard submission, trace [`recordStatusFromException`](../../src/lib/canonical-logs/evidence-rules.ts#L537-L545) and [`mapEvidenceStateToProductState`](../../src/lib/logs-architecture/due-state.ts#L34-L64).

| Saved status | Employee state | Supervisor review flag |
| --- | --- | --- |
| `COMPLETED_WITH_CORRECTIVE_ACTION` | `COMPLETED_WITH_EXCEPTION` | Off |
| `NEEDS_REVIEW` | `COMPLETED_WITH_EXCEPTION` | On |

## When can Vssyl explain the review flag?

The [Dashboard shortcut](../processes/record-attention.md#why-is-this-flagged) passes the version it saw. Only the saved page may answer.

**Who can reopen a Record after an operator change?** The [saved page reader](../../src/lib/canonical-logs/load-run-log-record.ts#L192-L239) and [Log Book list](../../src/lib/operational-evidence/log-book.ts#L122-L137) use the same [operator period for detail](../../src/lib/operational-evidence/log-book.ts#L148-L192) when enforcement is enabled. A Department manager loses the previous vendor’s Records. An authorized Facility Administrator retains compliance history. This alone cannot authorize an explanation. Check the [original session](../../src/lib/department-authority/cda06-handover.db.test.ts#L243-L258), [vendor handover](../../src/lib/department-authority/cda06-handover.db.test.ts#L438-L445) and [return to Facility operation](../../src/lib/department-authority/cda06-handover.db.test.ts#L475-L484).

On [the saved Record](../../src/app/%28protected%29/staffing/logs/records/%5BrecordId%5D/page.tsx#L38-L44), **Why is this flagged?** explains a scheduled exception on the current Facility day. [The panel](../../src/components/records/record-flag.tsx) uses fixed wording. Both statuses above close the employee check. Only one leaves supervisor review pending. Neither proves the underlying problem was resolved.

1. [Check authority](../../src/lib/explanations/record-review.ts#L118-L146) on every request. Require a Facility supervisor or above signed in by password, the matching active Department, full Department access, its Log Book and the canonical Record route. Keep the current operator boundary.
2. [Rebuild the slot](../../src/lib/explanations/record-flag.ts) with the Records resolver. A replacement starting tomorrow can leave today’s attachment inactive but still effective through tonight. The page supplies the Record. The query supplies only the previous display revision. [Read up to two originals](../../src/lib/explanations/record-review.ts#L73-L93) using either stored key to detect duplicates. Both keys and the window must match. A linked recheck cannot replace the original.
3. [Verify](../../src/lib/explanations/record-review.ts#L149-L192) a single synchronized Record against the day, target, status, version and revision. [Only verified evidence](../../src/lib/explanations/evidence.ts) supports an explanation, recording and verification times or a source link. Withhold claims after changes or failures. Hide the control on denial. No model reads the Record.

Check [the panel](../../src/components/records/record-flag.hermetic.test.tsx), [access and expiry](../../src/lib/explanations/record-review.hermetic.test.ts), [all five states that must discard facts and links](../../src/lib/explanations/record-review.hermetic.test.ts#L169-L181), [the scoped database query](../../src/lib/explanations/record-review.db.test.ts) and [the signed-in flow](../../tests/dietary-pilot/timeline-records.spec.ts#L197-L313).

## How do we test an explanation?

Run the [synthetic pilot](../../src/lib/explanations/record-flag-pilot.hermetic.test.tsx) with `node --import tsx --test src/lib/explanations/record-flag-pilot.hermetic.test.tsx`. Follow a saved morning check through the Records resolver, Timeline presentation and flag panel. The afternoon slot stays independent. Stale or unsynchronized data withholds the answer. Changed access removes it. Notes cannot change the result or invoke a model. The browser test also reopens a previously authorized URL as the employee and after sign-out.

**Could a shorter explanation change what needs review?** Only [the offline pilot](../../src/lib/explanations/record-flag-pilot.hermetic.test.tsx#L178-L212) compares wording. The signed-in [panel](../../src/components/records/record-flag.tsx) still shows the plain answer. The test supplies no Record to the simulated chooser. It accepts only the exact label for the verified state. The test owns both shorter messages. A choice cannot supply facts, a link, free text or an action.

After a choice, rejection or wrong reply, call [the Record reader](../../src/lib/explanations/record-flag.ts) again. Use only the latest authorized result, including its source and time. A changed revision requires a fresh check. Denial removes the answer. Even with the same revision, [a second original](../../src/lib/explanations/record-flag-pilot.hermetic.test.tsx#L296-L318) makes the slot ambiguous. Withhold both versions. [Access loss and failed reads](../../src/lib/explanations/record-flag-pilot.hermetic.test.tsx#L248-L294) must work even when the reply is malformed.

For a supervisor trial, use invented cases without an answer key. Show each case once per reader. Swap wording assignments for another reader. Keep unverified and signed-out cases identical and score them separately. Record the case version, first choice, corrections and elapsed time without names or notes. Investigate any incorrect fact or unauthorized detail. Automated checks alone cannot establish comprehension, speed or the value of a model. No provider is connected to this comparison.

### How do we compare two supervisor trial results?

Use the **7A.1** exercise with one fresh reader on set A and another on set B. Keep the key and both reviews out of sight until they finish. Each reader opens “View anonymous results for this session” and copies all nine lines before reloading. Use only invented cases. Do not put session exports in Git, a PR, or operational data.

Open the [offline reviewer](../../docs/engineering/record-wording-review.html) locally in a browser. Paste one export per set and select **Compare results**. [The reader](../../docs/engineering/record-wording-review.html#L91-L131) checks the version, assignments, key, options, changes and time fields. Missing or inconsistent rows withhold the report. Editing either export clears the previous comparison.

Review first choices before time. Compare the same case across readers for 1, 2, 3 and 7. Score 4, 5 and 6 separately because both readers saw identical messages. A correction can hide a first-choice miss. Equal first and final answers can hide changes. [The browser check](../../tests/dietary-pilot/record-wording-review.spec.ts) covers both and uses fixed examples. Neither the file nor the export can verify independent participation. Reader differences can affect the result. No scores change the signed-in explanation, grant permission or select a model.

## If you change this

**Hits.** [`recordExecutionClosed`](../../src/lib/timeline/project-record.ts#L6-L26) closes both exceptions for the employee. [`recordSeverity`](../../src/lib/dashboard/attention-mappers/records.ts#L10-L17) can flag either. Check [the entry](record-entry.md) and [the Dashboard path](../processes/record-attention.md) when the meaning changes.

**Does not hit.** A saved morning check leaves the afternoon slot independent. Pending tablet sync is a different state. [`enqueueEvidenceFailed`](../../src/lib/canonical-logs/evidence-failed-attention.ts#L15-L44) publishes an Update. It cannot decide completion.

**Verify.** [Review flag cases](../../src/lib/logs-architecture/logs-architecture.hermetic.test.ts#L48-L63) and [one key, View, no duplicate Start, one watch](../../src/lib/timeline/records.hermetic.test.ts#L162-L201).

**Pause or removal.** [Attachment policy](../../src/lib/canonical-logs/attachment-update-policy.ts) ends the assignment after the last service day. [Eligibility](../../src/lib/canonical-logs/effective-from.ts) keeps checks open on that day, including eligible rechecks. A future cancellation produces no upcoming work. Resume opens a successor no earlier than the original start or the next day. See the [date checks](../../src/lib/canonical-logs/attachment-update-policy.hermetic.test.ts) and [closure test](../../src/lib/canonical-logs/attachment-dates.hermetic.test.ts).

Pending verification on the integrated Records revision. The last verified revision above predates the assignment lifecycle change.

**Historical assignments.** [Target history](../../src/lib/canonical-logs/load-target-run-logs.ts) reads the dated assignment and scoped waiver. The [table](../../src/lib/canonical-logs/history-presentation.ts) preserves same-name windows and separates rechecks. A waiver read failure leaves an unconfirmed past miss unknown.

**Universal entry.** An assignment that allows extra [as-needed entries](../../src/lib/canonical-logs/load-run-requirements.ts) retains its scheduled checks. An event cannot claim a scheduled key. [Rechecks](../../src/lib/canonical-logs/load-canonical-recheck.ts) take fields, rows, calculations and units from the submitted version.

**Records UI.** The [assignment picker](../../src/components/canonical-logs/catalog-add-to-target.tsx) previews the additions and removals for one reusable form. [Assignment validation](../../src/lib/canonical-logs/catalog-assign.ts) compares the reviewed changes with a new server preview. Review again if the selection, timing or revision changed.

**Integration checks.** A second submit for the same scheduled check has one completion. Returning a saved record link requires visibility of that record. Rechecks remain linked observations. See the [database test](../../src/lib/canonical-logs/evidence-failed-attention.db.test.ts).

**Concurrent writes.** The [assignment picker](../../src/lib/canonical-logs/catalog-assign.ts) rechecks its review under the same transaction lock as [individual changes](../../src/lib/canonical-logs/attachment-service.ts). A separate [lock](../../src/lib/canonical-logs/log-write-lock.ts) protects one facility and scheduled requirement. The [writer](../../src/lib/canonical-logs/submit-canonical-log.ts) checks again before it creates evidence or queues a notification. Rechecks and as-needed entries remain independent. The [database test](../../src/lib/canonical-logs/evidence-failed-attention.db.test.ts) submits overlapping assignment requests, an identical retry and two different commands for one check.
