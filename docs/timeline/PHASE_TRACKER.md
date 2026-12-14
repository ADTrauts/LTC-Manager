# Timeline phase tracker

| Phase | Status | Scope |
| --- | --- | --- |
| TL-01 Shared foundation and first integration | Implemented December 14, 2026, pending review | Key Point identity across Runtime Location State, Dashboard, Calendar preview, and Employee Job Flow. Late-completion and next-action ordering regressions |
| TL-02 Remaining consumers | Not started | Records, Coverage, Work Orders as full Timeline entries, Preventive Maintenance, Notifications, and Audit reconstruction through the same entry type |
| TL-03 Calendar experience | Not started | The full Calendar interface and employee event authoring. Depends on a reviewed CAL-05 reconciliation |
| Visual Timeline | Not started | No new page and no redesign of Dashboard, Calendar, or Job Flow in TL-01 |

## TL-01 record

Branch `feat/shared-operational-timeline`, cut from `origin/main` at `e254dad5` (the operating-rhythm day column is already on main). CAL-05 remains `origin/feat/cal-05-controlled-activation` at `61586336`, two commits outside that main. This phase does not merge it.

The December 14 probe, after the change:

| Start recorded for 2C | Dashboard | Overdue starts | Employee Next |
| --- | --- | --- | --- |
| No actual | 15 of 17 | 2 | Lunch start |
| 12:00 PM | 16 of 17 | 1 | Second side |
| 12:03 PM | 16 of 17 | 1 | Second side |

Equally urgent assigned work orders now select "Z check" at 12:30 PM ahead of "A check" at 2:30 PM. An Emergency still precedes an earlier Routine. An undated item stays undated and sorts after a dated peer.

Hermetic coverage includes the lunch regression, the follow-up Record, work-order ordering, forecast identity on the retail preview, unpublished Rhythm, historical and future dates, two departments, overlapping locations, overnight civil order, both 2026 daylight-saving boundaries, and the empty-versus-unauthorized distinction. Existing Calendar comparison, Run presentation, Runtime Location State, Job Flow, and offline tests passed with these changes. ESLint passed on the touched source. No schema change, so no database migration ran. Authenticated browser sessions were not exercised in this pass.

Verdict for TL-01: **PASS WITH GAPS**. The first occurrence is shared and both reproduced defects are fixed. The gaps are the consumers listed in TL-02, the unmerged CAL-05 branch, and the lack of a signed-in browser reload in this pass.

## Next phase

Move Records requirements, Coverage slots, and maintenance deadlines onto `TimelineEntry` without a new store. Rebase and review CAL-05 against current main before any activation depends on this projection. Keep preview read-only until that review accepts a supported date, department, and place.
