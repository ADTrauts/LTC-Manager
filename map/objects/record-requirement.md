---
status: verified
verified_on: 2026-12-26
revision: 9c148ec58191743d07aa78ad33f3eee4f212969d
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

## If you change this

**Hits.** [`recordExecutionClosed`](../../src/lib/timeline/project-record.ts#L6-L26) closes both exceptions for the employee. [`recordSeverity`](../../src/lib/dashboard/attention-mappers/records.ts#L10-L17) can flag either. Check [the entry](record-entry.md) and [the Dashboard path](../processes/record-attention.md) when the meaning changes.

**Does not hit.** A saved morning check leaves the afternoon slot independent. Pending tablet sync is a different state. [`enqueueEvidenceFailed`](../../src/lib/canonical-logs/evidence-failed-attention.ts#L15-L44) publishes an Update. It cannot decide completion.

**Verify.** [Review flag cases](../../src/lib/logs-architecture/logs-architecture.hermetic.test.ts#L48-L63) and [one key, View, no duplicate Start, one watch](../../src/lib/timeline/records.hermetic.test.ts#L162-L201).
