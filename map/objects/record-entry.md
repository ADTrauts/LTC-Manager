---
status: stale
verified_on: 2026-12-27
revision: dcee67b403f9fdf7945b5315c02ed6f439bbd088
---

# Record on the Timeline

A [`TimelineEntry`](../../src/lib/timeline/types.ts#L1-L60) for `RECORD_REQUIREMENT` lets several screens agree on the same check. Records supplies the facts. Timeline projects them without storing a second schedule or granting access.

## What travels with the check?

- **Identity.** [`projectRecordRequirement`](../../src/lib/timeline/project-record.ts#L26-L68) copies the entire [requirement key](record-requirement.md) to `identity.occurrenceKey`. The saved row ID can be absent. A forecast carries no row ID. The supplied window end drives the effective instant. Missing or invalid timing stays unknown.
- **Execution.** [`recordExecutionClosed`](../../src/lib/timeline/project-record.ts#L6-L19) includes normal completion and completion with an exception. [`reviewRequired`](../../src/lib/timeline/project-record.ts#L69-L76) remains independent. Only an open operational entry accepts completion. Forecast and historical entries are read-only even if the owner describes unfinished work.
- **Scope.** [`presentTimelineScope`](../../src/lib/timeline/scope.ts#L3-L13) distinguishes an evaluated empty result from unavailable or unauthorized data. Never present an unreadable room as clear.

## If you change this

**Hits.** For a shared execution change, check [room evidence grouping](../../src/lib/runtime-location-state/evidence.ts#L94-L135), [Employee Job Flow](../../src/lib/employee-runtime-flow/evidence.ts#L20-L86), [the Job Flow item key](../../src/lib/employee-runtime-flow/job-flow-item.ts#L174-L201) and [Run actions](../../src/lib/canonical-logs/run-presentation.ts#L173-L217). A saved exception can show View without becoming Next again. Identity or timing changes also reach [Dashboard attention](../processes/record-attention.md).

**Does not hit.** Changing a projection cannot clear review on stored evidence, fulfill a second key or grant a write. A [linked recheck](../../src/lib/canonical-logs/submit-canonical-log.ts#L544-L560) adds evidence under a new key. It cannot satisfy another scheduled slot. Check [the owner’s matching rule](../../src/lib/canonical-logs/resolve-log-requirements.ts#L127-L139) before changing either.

**Verify.** [Closed exception](../../src/lib/timeline/records.hermetic.test.ts#L162-L201), [morning recheck leaves afternoon open](../../src/lib/canonical-logs/phase-3-1-recheck.hermetic.test.ts#L104-L136) and [read-only modes and unavailable scope](../../src/lib/timeline/records.hermetic.test.ts#L428-L500). The [separate Next example](../../src/lib/timeline/records.hermetic.test.ts#L271-L284) uses template evidence with canonical logs off. It does not prove a canonical recheck creates a task.

**Dated closures.** Follow the [room matcher](../../src/lib/canonical-logs/log-operational-type-applicability.ts) and its [last-day test](../../src/lib/canonical-logs/log-operational-type-applicability.hermetic.test.ts). A change in Build status cannot end an in-range requirement early or move a check to another room.

Pending verification on the integrated Records revision. The last verified revision above predates the assignment lifecycle change.

**As-needed history.** [Log Book](../../src/lib/operational-evidence/log-book.ts) and the [event CSV](../../src/app/%28protected%29/staffing/log-book/events.csv/route.ts) use the same authorized filters. A saved room can describe an equipment reading. It does not create a direct room requirement. Follow-up records stay outside event totals.

**Universal entry.** The [entry form](../../src/components/canonical-logs/canonical-log-entry-form.tsx) and [writer](../../src/lib/canonical-logs/submit-canonical-log.ts) check typed rows and required actions. A retry must match the original command. A [scalar correction](../../src/lib/operational-evidence/correct-evidence.ts) preserves saved rows and their findings.

**Records UI.** The [entry form](../../src/components/canonical-logs/canonical-log-entry-form.tsx) puts the subject, service date, operator when available and connectivity beside the answers. For scheduled, event and recheck links, test department scope and submit access before looking up the form.

**Integration checks.** The [canonical writer](../../src/lib/canonical-logs/submit-canonical-log.ts) stamps the effective operator for a new entry and limits retries and linked originals by operator. The [staffing action](../../src/app/%28protected%29/staffing/logs/actions.ts) offers an existing-record link only after the Log Book detail check. Verify signed supervisor and staff sessions separately.

**Corrections with saved evidence.** A correction can change a reading and retain its photo, signature or file. The [writer](../../src/lib/operational-evidence/correct-evidence.ts) checks the saved attachment against the record, facility, field and kind. A typed filename cannot satisfy a required photo. See the [partner correction cases](../../src/lib/canonical-logs/partner-log-write.hermetic.test.ts).

**Completed links.** The [Run loader](../../src/lib/canonical-logs/load-run-requirements.ts) keeps a shared check complete while scoping its saved link and revision to Log Book access. The [target loader](../../src/lib/canonical-logs/load-target-run-logs.ts) applies the same visibility to the history grid and related observations. Verify both sides with the [Run tests](../../src/lib/canonical-logs/phase-4b-run-ux.hermetic.test.ts).
