---
status: verified
verified_on: 2026-12-26
revision: 9c148ec58191743d07aa78ad33f3eee4f212969d
---

# Record on the Timeline

A [`TimelineEntry`](../../src/lib/timeline/types.ts#L1-L60) for `RECORD_REQUIREMENT` lets several screens agree on the same check. Records supplies the facts. Timeline projects them without storing a second schedule or granting access.

## What travels with the check?

- **Identity.** [`projectRecordRequirement`](../../src/lib/timeline/project-record.ts#L26-L68) copies the entire [requirement key](record-requirement.md) to `identity.occurrenceKey`. The saved row ID can be absent. A forecast carries no row ID. The supplied window end drives the effective instant. Missing or invalid timing stays unknown.
- **Execution.** [`recordExecutionClosed`](../../src/lib/timeline/project-record.ts#L6-L19) includes normal completion and completion with an exception. [`reviewRequired`](../../src/lib/timeline/project-record.ts#L69-L76) remains independent. Only an open operational entry accepts completion. Forecast and historical entries are read-only even if the owner describes unfinished work.
- **Scope.** [`presentTimelineScope`](../../src/lib/timeline/scope.ts#L3-L13) distinguishes an evaluated empty result from unavailable or unauthorized data. Never present an unreadable room as clear.

## If you change this

**Hits.** For a shared execution change, check [room evidence grouping](../../src/lib/runtime-location-state/evidence.ts#L90-L131), [Employee Job Flow](../../src/lib/employee-runtime-flow/evidence.ts#L20-L84), [the Job Flow item key](../../src/lib/employee-runtime-flow/job-flow-item.ts#L174-L201) and [Run actions](../../src/lib/canonical-logs/run-presentation.ts#L169-L206). A saved exception can show View without becoming Next again. Identity or timing changes also reach [Dashboard attention](../processes/record-attention.md).

**Does not hit.** Changing a projection cannot clear review on stored evidence, fulfill a second key or grant a write. A [linked recheck](../../src/lib/canonical-logs/submit-canonical-log.ts#L473-L482) adds evidence under a new key. It cannot satisfy another scheduled slot. Check [the owner’s matching rule](../../src/lib/canonical-logs/resolve-log-requirements.ts#L127-L139) before changing either.

**Verify.** [Closed exception](../../src/lib/timeline/records.hermetic.test.ts#L162-L201), [morning recheck leaves afternoon open](../../src/lib/canonical-logs/phase-3-1-recheck.hermetic.test.ts#L104-L136) and [read-only modes and unavailable scope](../../src/lib/timeline/records.hermetic.test.ts#L428-L500). The [separate Next example](../../src/lib/timeline/records.hermetic.test.ts#L271-L284) uses template evidence with canonical logs off. It does not prove a canonical recheck creates a task.
