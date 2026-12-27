---
status: verified
verified_on: 2026-12-27
revision: c28e93f45ec67f2304d08735fdbdfc9915d538ed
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

[The server entry](../../src/lib/explanations/load-record-review.ts) takes a scheduled slot from Records. It has no screen or model caller yet. For this pilot, use a signed-in Facility supervisor or above with password access, the matching active Department, full Department access and permission to view its Log Book. [Check authority and the Record route](../../src/lib/explanations/record-review.ts#L116-L144) before reading evidence.

[The reader](../../src/lib/explanations/record-review.ts#L71-L91) uses the current operator boundary and considers either stored key to detect duplicates. Both keys and the stored time window must agree with the scheduled slot. A linked recheck cannot stand in for the original. [Verify](../../src/lib/explanations/record-review.ts#L147) a single synchronized Record against the current Facility day, target, status and version. On refresh, pass the previous revision to detect changes since display.

[Only a verified result](../../src/lib/explanations/evidence.ts) includes facts, observation time and an authorized source link. Keep recording time distinct from the latest revision. Missing or ambiguous evidence cannot establish an empty day. Test [access, expiry and corrections](../../src/lib/explanations/record-review.hermetic.test.ts) and [the scoped database query](../../src/lib/explanations/record-review.db.test.ts).

## If you change this

**Hits.** [`recordExecutionClosed`](../../src/lib/timeline/project-record.ts#L6-L26) closes both exceptions for the employee. [`recordSeverity`](../../src/lib/dashboard/attention-mappers/records.ts#L10-L17) can flag either. Check [the entry](record-entry.md) and [the Dashboard path](../processes/record-attention.md) when the meaning changes.

**Does not hit.** A saved morning check leaves the afternoon slot independent. Pending tablet sync is a different state. [`enqueueEvidenceFailed`](../../src/lib/canonical-logs/evidence-failed-attention.ts#L15-L44) publishes an Update. It cannot decide completion.

**Verify.** [Review flag cases](../../src/lib/logs-architecture/logs-architecture.hermetic.test.ts#L48-L63) and [one key, View, no duplicate Start, one watch](../../src/lib/timeline/records.hermetic.test.ts#L162-L201).
