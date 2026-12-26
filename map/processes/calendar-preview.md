---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# Shorter Thursday hours after reload

**A comparison survives in the URL.** [The page](../../src/components/calendar-preview/page.tsx#L11-L24) calls [`loadCalendarPreview`](../../src/lib/calendar-preview/service.ts#L15-L81) in a read-only transaction. Check [future date and operator](../../src/lib/calendar-preview/authority.ts#L336-L365). The [local explanation](../../src/components/calendar-preview/local-explanation.tsx#L49-L76) stays in the URL fragment. Reopening the full link with unchanged access and inputs can reproduce the comparison. A stale [revision](../../src/lib/calendar-preview/service.ts#L23-L31) or [comparison basis](../../src/lib/calendar-preview/comparison.ts#L465-L472) needs review.

**What changes on screen.** [The comparison](../../src/lib/calendar-preview/comparison.ts#L465-L530) follows linked needs. In the [Thursday example](../../src/lib/calendar-preview/comparison.hermetic.test.ts#L125-L169), changing 10 AM–2 PM to 11 AM–1 PM reduces required servers from two to one. Resident lunch, independent coverage and the fixed cooler Key Point continue. A lost linked Record slot can raise a [continuity conflict](../../src/lib/calendar-preview/continuity.ts#L283-L384).

**What keeps running.** [Run](../../src/lib/runtime-location-state/prefetch.ts#L211-L287) reads [published operations](../../src/lib/operational-cycles/load-run-operation-presentation.ts#L40-L75). The preview saves no decision and changes no shift, [Assignment](../objects/coverage.md), waiver, evidence or maintenance. Check [reload, stale revision, GETs and unchanged state](../../tests/facility-administrator-browser/calendar-preview.spec.ts#L67-L98).

**Separate path.** [`loadCalendarDayForManager`](../../src/lib/calendar-preview/load-calendar-day.ts#L97-L176) reads governing decisions. [Withdrawal or absence](../../src/lib/calendar-preview/load-calendar-day.hermetic.test.ts#L541-L581) restores ordinary definitions. [`projectCalendarCoverage`](../../src/lib/scheduling/coverage-expectations/calendar-coverage.ts#L638) produces a [forecast](../../src/lib/scheduling/coverage-expectations/calendar-coverage.hermetic.test.ts#L426-L483). At this revision no application caller was found for either helper. Recheck callers before inferring activation, staffing changes or a deployed forecast.
