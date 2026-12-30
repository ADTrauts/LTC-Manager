---
status: stale
verified_on: 2026-12-28
revision: 804f8d637eee2dcd9ef813f817f0e5514bbeb2e3
---

# From a saved check to Dashboard attention

**Input.** An authorized Department view of [Record requirements](../objects/record-requirement.md) and room evidence. **Output.** A scoped attention row or a room summary. The [Timeline entry](../objects/record-entry.md) supplies identity and timing.

## Trace the row

1. [The card loader](../../src/lib/dashboard/cards/load.ts#L505-L530) selects the engine. [`attentionFromRecords`](../../src/lib/dashboard/attention-mappers/records.ts#L29-L123) skips legacy input, reads room evidence first and merges matching Run keys while keeping a known deadline. A Run-only row passes `false` for review, so that path alone cannot establish the supervisor flag.
2. [`recordSeverity`](../../src/lib/dashboard/attention-mappers/records.ts#L10-L17) checks overdue and due first. Either completed exception can yield `watch`. A saved check can still attract attention without reopening employee work.
3. [`mergeAttentionItems`](../../src/lib/dashboard/attention.ts#L61-L108) can fold a Record into a matching Department and location row. [The loader](../../src/lib/dashboard/cards/load.ts#L651-L659) then [checks viewer scope and routes](../../src/lib/dashboard/attention.ts#L110-L120). A missing standalone row does not establish resolution.

## Why is this flagged?

A manager can ask from a visible saved exception on the full Records card. The [scoped Run read](../../src/lib/dashboard/facts.ts#L307-L318) requests the [original revision](../../src/lib/canonical-logs/load-run-requirements.ts#L268-L299) for eligible password sessions. [Match the exact key, day and saved destination](../../src/lib/dashboard/cards/load.ts#L281-L340). The [Dashboard button](../../src/components/dashboard/dashboard-screen.tsx#L191-L235) sends that revision to the [saved Record verifier](../objects/record-requirement.md#when-can-vssyl-explain-the-review-flag). That page [checks the operator period](../../src/lib/operational-evidence/log-book.ts#L148-L182) before returning details and [rechecks authority](../../src/lib/explanations/record-review.ts#L118-L146) for the explanation. Never derive a review decision from the card.

“Completed” counts closed checks, including exceptions. It says nothing about punctuality. A [flagged row keeps its deadline for sorting](../../src/lib/dashboard/clock-attention.ts#L59-L63) without a late label. A successful empty read can be quiet.

**What if one Department fails?** A successful empty Run and a failed Run have different meanings. If another Department has a known alert, keep its saved destination. A failed Run removes totals and explanation shortcuts and makes the summary unavailable. [Compare both orders](../../src/lib/dashboard/cards/record-flag.hermetic.test.ts#L132-L155) against [the card and summary](../../src/lib/dashboard/cards/load.ts#L281-L340).

**What if rooms cannot be checked?** [The Dashboard room reader](../../src/lib/dashboard/facts.ts#L220-L245) treats an unavailable view, a returned error or an error diagnostic as a failed source even with zero rooms. A warning alone does not invalidate the view. The [Records card](../../src/lib/dashboard/cards/load.ts#L281-L340) keeps independently known alerts with a warning and omits totals and explanation shortcuts. [Small cards](../../src/components/dashboard/dashboard-screen.tsx#L174-L198) hide ordinary rows. The [warning still signals known attention](../../src/components/dashboard/dashboard-screen.hermetic.test.ts#L252-L285) without naming the Record. Without known alerts the card is unavailable. The summary is unavailable in either case. Other cards sharing the room read use their existing failure handling. This does not change saved review status. Check [returned and thrown failures with and without alerts](../../src/lib/dashboard/cards/record-flag.hermetic.test.ts#L89-L130) and [the signed-in handoff](../../tests/dietary-pilot/timeline-records.spec.ts#L297-L314).

## If you change this

**Hits.** For a wording request, identify the rendered surface first. `watch` is a severity value. A request to rename “Watch” needs an actual row or heading to identify the text.

| Surface | Follow the displayed words | Check |
| --- | --- | --- |
| Records card | [`presentRecords`](../../src/lib/dashboard/cards/present.ts#L301-L338) | [Summary and full states](../../src/lib/dashboard/cards/present.hermetic.test.ts#L193-L201) |
| Needs attention | [`presentAttention`](../../src/lib/dashboard/cards/present.ts#L433-L449) and [row title](../../src/components/dashboard/dashboard-screen.tsx#L184-L219) | [Severity](../../src/lib/dashboard/attention.hermetic.test.ts#L205-L257) and [location folding](../../src/lib/dashboard/attention.hermetic.test.ts#L379-L410) |
| Clock pair | [`presentClockAttention`](../../src/lib/dashboard/clock-attention.ts#L136-L171) and [heading and rows](../../src/components/dashboard/clock-pair/clock-pair.tsx#L509-L580) | [Clock attention](../../src/lib/dashboard/clock-attention.hermetic.test.ts#L134-L150) |

Add a focused assertion for any new wording. Existing behavior tests do not certify new copy.

**Does not hit.** A local text edit leaves ranking, employee closure, [the next window](../../src/lib/canonical-logs/phase-1-cooler-e2e.hermetic.test.ts#L240-L263) and [historical matching by day and key](../../src/lib/audit/audit-records.ts#L351-L368) intact. If the request would change those, stop and trace the owning rule. Check [saved exception behavior](../../src/lib/timeline/records.hermetic.test.ts#L162-L201) and [historical expectations](../../src/lib/audit/audit-records.hermetic.test.ts#L186-L216).

**Current list.** The [dated Run query](../../src/lib/canonical-logs/load-run-requirements.ts) and [flag verification](../../src/lib/explanations/record-flag.ts) apply the same inclusive end. The change grants no new review rights. See the [date checks](../../src/lib/canonical-logs/attachment-update-policy.hermetic.test.ts).

Pending verification on the integrated Records revision. The last verified revision above predates the assignment lifecycle change.

**Review and attention.** [Run grouping](../../src/lib/canonical-logs/run-presentation.ts) follows the projected review flag. A completed corrective action may still remain on [Dashboard watch](../../src/lib/dashboard/attention-mappers/records.ts). Check the [two-status fixture](../../src/lib/canonical-logs/phase-4b-run-ux.hermetic.test.ts).

**Universal entry.** Use [draft inspection progress](../../src/lib/canonical-logs/inspection-score.ts) while entering answers. A blank required item is pending. A scored failure must follow the saved standard. Repeated measurements and decisions use [column rules](../../src/lib/canonical-logs/template-structure.ts) for required actions.

**Records UI.** [Run filters](../../src/components/canonical-logs/run-log-requirement-list.tsx) narrow the visible requirements without changing their states. Review flagged answers and their actions at the recorded row in Reports.

**Integration checks.** Verify a retry with the original timing context creates no new alert. A changed round with the same command ID must be rejected. The [database test](../../src/lib/canonical-logs/evidence-failed-attention.db.test.ts) exercises the outbox, rollback and recheck paths.
