---
status: verified
verified_on: 2026-12-26
revision: 9c148ec58191743d07aa78ad33f3eee4f212969d
---

# From a saved check to Dashboard attention

**Input.** An authorized Department view of [Record requirements](../objects/record-requirement.md) and room evidence. **Output.** A scoped attention row or a room summary. The [Timeline entry](../objects/record-entry.md) supplies identity and timing.

## Trace the row

1. [The card loader](../../src/lib/dashboard/cards/load.ts#L470-L485) selects the engine. [`attentionFromRecords`](../../src/lib/dashboard/attention-mappers/records.ts#L29-L106) skips legacy input, reads room evidence first and merges matching Run keys while keeping a known deadline. A Run-only row passes `false` for review, so that path alone cannot establish the supervisor flag.
2. [`recordSeverity`](../../src/lib/dashboard/attention-mappers/records.ts#L10-L17) checks overdue and due first. Either completed exception can yield `watch`. A saved check can still attract attention without reopening employee work.
3. [`mergeAttentionItems`](../../src/lib/dashboard/attention.ts#L61-L108) can fold a Record into a matching Department and location row. [The loader](../../src/lib/dashboard/cards/load.ts#L604-L612) then [checks viewer scope and routes](../../src/lib/dashboard/attention.ts#L110-L120). A missing standalone row does not establish resolution.

## If you change this

**Hits.** For a wording request, identify the rendered surface first. `watch` is a severity value. A request to rename “Watch” needs an actual row or heading to identify the text.

| Surface | Follow the displayed words | Check |
| --- | --- | --- |
| Records card | [`presentRecords`](../../src/lib/dashboard/cards/present.ts#L301-L338) | [Summary and full states](../../src/lib/dashboard/cards/present.hermetic.test.ts#L193-L201) |
| Needs attention | [`presentAttention`](../../src/lib/dashboard/cards/present.ts#L433-L449) and [row title](../../src/components/dashboard/dashboard-screen.tsx#L183-L220) | [Severity](../../src/lib/dashboard/attention.hermetic.test.ts#L205-L257) and [location folding](../../src/lib/dashboard/attention.hermetic.test.ts#L379-L410) |
| Clock pair | [`presentClockAttention`](../../src/lib/dashboard/clock-attention.ts#L135-L170) and [heading and rows](../../src/components/dashboard/clock-pair/clock-pair.tsx#L509-L580) | [Clock attention](../../src/lib/dashboard/clock-attention.hermetic.test.ts#L71-L84) |

Add a focused assertion for any new wording. Existing behavior tests do not certify new copy.

**Does not hit.** A local text edit leaves ranking, employee closure, [the next window](../../src/lib/canonical-logs/phase-1-cooler-e2e.hermetic.test.ts#L240-L263) and [historical matching by day and key](../../src/lib/audit/audit-records.ts#L334-L345) intact. If the request would change those, stop and trace the owning rule. Check [saved exception behavior](../../src/lib/timeline/records.hermetic.test.ts#L162-L201) and [historical expectations](../../src/lib/audit/audit-records.hermetic.test.ts#L186-L216).
