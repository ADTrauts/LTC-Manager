---
status: verified
verified_on: 2026-12-28
revision: 804f8d637eee2dcd9ef813f817f0e5514bbeb2e3
---

# Record requirement and saved evidence

A scheduled check (`LogRequirement`) can exist before anyone saves evidence (`OperationalEvidenceRecord`). The slot needs its own identity so the employee and supervisor can follow the same obligation before and after submission.

## Who decides what?

1. **Build and scheduling.** One attachment can yield several checks. [`buildLogRequirementKey`](../../src/lib/logs-architecture/requirement-key.ts#L68-L88) includes the attachment, target, schedule and service date. Use the complete key. Two checks with the same cooler label can belong to different windows.
2. **Write.** The [Facility entry](../../src/lib/canonical-logs/submit-canonical-log.ts#L222-L259) checks evidence authority. The [partner entry](../../src/lib/canonical-logs/partner-log-write.ts#L54-L100) checks role and attachment scope separately. Both reach the canonical writer. It [determines status](../../src/lib/canonical-logs/submit-canonical-log.ts#L577-L585) and [persists evidence](../../src/lib/canonical-logs/submit-canonical-log.ts#L619-L659). Never call the internal writer to bypass these checks.
3. **Read.** [`matchRecord` and `applyRecordState`](../../src/lib/canonical-logs/resolve-log-requirements.ts#L127-L171) exclude linked rechecks when matching the scheduled slot. With no match, the time-based state remains. For an accepted, out-of-standard submission, trace [`recordStatusFromException`](../../src/lib/canonical-logs/evidence-rules.ts#L532-L540) and [`mapEvidenceStateToProductState`](../../src/lib/logs-architecture/due-state.ts#L34-L64).

| Saved status | Employee state | Supervisor review flag |
| --- | --- | --- |
| `COMPLETED_WITH_CORRECTIVE_ACTION` | `COMPLETED_WITH_EXCEPTION` | Off |
| `NEEDS_REVIEW` | `COMPLETED_WITH_EXCEPTION` | On |

## When can Vssyl explain the review flag?

The [Dashboard shortcut](../processes/record-attention.md#why-is-this-flagged) passes the version it saw. Only the saved page may answer.

**Who can reopen a Record after an operator change?** The [saved page reader](../../src/lib/canonical-logs/load-run-log-record.ts#L105-L145) and [Log Book list](../../src/lib/operational-evidence/log-book.ts#L111-L125) use the same [operator period for detail](../../src/lib/operational-evidence/log-book.ts#L136-L180) when enforcement is enabled. A Department manager loses the previous vendor’s Records. An authorized Facility Administrator retains compliance history. This alone cannot authorize an explanation. Check the [original session](../../src/lib/department-authority/cda06-handover.db.test.ts#L243-L258), [vendor handover](../../src/lib/department-authority/cda06-handover.db.test.ts#L438-L445) and [return to Facility operation](../../src/lib/department-authority/cda06-handover.db.test.ts#L475-L484).

On [the saved Record](../../src/app/%28protected%29/staffing/logs/records/%5BrecordId%5D/page.tsx#L38-L44), **Why is this flagged?** explains a scheduled exception on the current Facility day. [The panel](../../src/components/records/record-flag.tsx) uses fixed wording. Both statuses above close the employee check. Only one leaves supervisor review pending. Neither proves the underlying problem was resolved.

1. [Check authority](../../src/lib/explanations/record-review.ts#L118-L146) on every request. Require a Facility supervisor or above signed in by password, the matching active Department, full Department access, its Log Book and the canonical Record route. Keep the current operator boundary.
2. [Rebuild the slot](../../src/lib/explanations/record-flag.ts) with the Records resolver. A replacement starting tomorrow can leave today’s attachment inactive but still effective through tonight. The page supplies the Record. The query supplies only the previous display revision. [Read up to two originals](../../src/lib/explanations/record-review.ts#L73-L93) using either stored key to detect duplicates. Both keys and the window must match. A linked recheck cannot replace the original.
3. [Verify](../../src/lib/explanations/record-review.ts#L149-L192) a single synchronized Record against the day, target, status, version and revision. [Only verified evidence](../../src/lib/explanations/evidence.ts) supports an explanation, recording and verification times or a source link. Withhold claims after changes or failures. Hide the control on denial. No model reads the Record.

Check [the panel](../../src/components/records/record-flag.hermetic.test.tsx), [access and expiry](../../src/lib/explanations/record-review.hermetic.test.ts), [all five states that must discard facts and links](../../src/lib/explanations/record-review.hermetic.test.ts#L169-L181), [the scoped database query](../../src/lib/explanations/record-review.db.test.ts) and [the signed-in flow](../../tests/dietary-pilot/timeline-records.spec.ts#L197-L313).

## How do we test an explanation?

Run the [synthetic pilot](../../src/lib/explanations/record-flag-pilot.hermetic.test.tsx) with `node --import tsx --test src/lib/explanations/record-flag-pilot.hermetic.test.tsx`. Follow a saved morning check through the Records resolver, Timeline presentation and flag panel. The afternoon slot stays independent. Stale or unsynchronized data withholds the answer. Changed access removes it. Notes cannot change the result or invoke a model. The browser test also reopens a previously authorized URL as the employee and after sign-out.

For a supervisor trial, show the same invented cases without the answer key. Ask what is finished, what is still due and what they would do next. Record the case version, first choice, corrections and elapsed time without names or notes. Investigate any incorrect fact or unauthorized detail before comparing wording. The current baseline uses no model. Test model failures and altered facts separately if a wording option is ever added.

## If you change this

**Hits.** [`recordExecutionClosed`](../../src/lib/timeline/project-record.ts#L6-L26) closes both exceptions for the employee. [`recordSeverity`](../../src/lib/dashboard/attention-mappers/records.ts#L10-L17) can flag either. Check [the entry](record-entry.md) and [the Dashboard path](../processes/record-attention.md) when the meaning changes.

**Does not hit.** A saved morning check leaves the afternoon slot independent. Pending tablet sync is a different state. [`enqueueEvidenceFailed`](../../src/lib/canonical-logs/evidence-failed-attention.ts#L15-L44) publishes an Update. It cannot decide completion.

**Verify.** [Review flag cases](../../src/lib/logs-architecture/logs-architecture.hermetic.test.ts#L48-L63) and [one key, View, no duplicate Start, one watch](../../src/lib/timeline/records.hermetic.test.ts#L162-L201).
