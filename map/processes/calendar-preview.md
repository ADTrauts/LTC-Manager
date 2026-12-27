---
status: verified
verified_on: 2026-12-26
revision: 48b27b8e808c611de2b6bc5910a4b0dfb003704e
---

# Shorter Thursday hours after reload

**A comparison survives in the URL.** [The page](../../src/components/calendar-preview/page.tsx#L11-L24) calls [`loadCalendarPreview`](../../src/lib/calendar-preview/service.ts#L15-L81) in a read-only transaction. Check [future date and operator](../../src/lib/calendar-preview/authority.ts#L336-L365). The [local explanation](../../src/components/calendar-preview/local-explanation.tsx#L49-L76) stays in the URL fragment. Reopening the full link with unchanged access and inputs can reproduce the comparison. A stale [revision](../../src/lib/calendar-preview/service.ts#L23-L31) or [comparison basis](../../src/lib/calendar-preview/comparison.ts#L465-L472) needs review.

**What changes on screen.** [The comparison](../../src/lib/calendar-preview/comparison.ts#L465-L530) follows linked needs. In the [Thursday example](../../src/lib/calendar-preview/comparison.hermetic.test.ts#L125-L169), changing 10 AM–2 PM to 11 AM–1 PM reduces required servers from two to one. Resident lunch, independent coverage and the fixed cooler Key Point continue. A lost linked Record slot can raise a [continuity conflict](../../src/lib/calendar-preview/continuity.ts#L283-L384).

**What keeps running.** [Run](../../src/lib/runtime-location-state/prefetch.ts#L211-L287) reads [published operations](../../src/lib/operational-cycles/load-run-operation-presentation.ts#L40-L75). The preview saves no decision and changes no shift, [Assignment](../objects/coverage.md), waiver, evidence or maintenance. Check [reload, stale revision, GETs and unchanged state](../../tests/facility-administrator-browser/calendar-preview.spec.ts#L67-L98).

**How an approved day is read.** [Both internal readers](../../src/lib/calendar-preview/load-calendar-day.ts#L97-L172) check the manager’s access and the governing decision for one future facility date. [The day reader](../../src/lib/calendar-preview/load-calendar-day.ts#L179-L188) skips Coverage. [Withdrawal or absence](../../src/lib/calendar-preview/load-calendar-day.hermetic.test.ts#L541-L581) restores the ordinary day.

**What staffing would this require?** [The manager forecast](../../src/lib/calendar-preview/load-calendar-day.ts#L191-L210) checks [Coverage history and scoped items](../../src/lib/calendar-preview/data.ts#L150-L292) before calling [`projectCalendarCoverage`](../../src/lib/scheduling/coverage-expectations/calendar-coverage.ts#L638-L649). A [gap in the current operator’s publication history](../../src/lib/calendar-preview/load-calendar-coverage.hermetic.test.ts#L999-L1015) can make the whole forecast unavailable. [The forecast example](../../src/lib/calendar-preview/load-calendar-coverage.hermetic.test.ts#L850-L871) shows staffing needs. Neither reader assigns employees. Only tests call these readers at this revision. The Calendar screen still uses the comparison above.
