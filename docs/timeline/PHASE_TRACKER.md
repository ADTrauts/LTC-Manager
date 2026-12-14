# Timeline phase tracker

| Phase | Status | Scope |
| --- | --- | --- |
| TL-01 Shared foundation and first integration | Implemented December 14, 2026 | Key Point identity across Runtime Location State, Dashboard, Calendar preview, and Employee Job Flow. Late-completion and next-action ordering regressions |
| TL-01A Regression closure | Implemented December 14, 2026, pending review | Governing version, upcoming Key Point order, Harbor window instants, forecast/historical read-only mode |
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

Verdict for TL-01: **PASS WITH GAPS**. The first occurrence is shared and both reproduced defects are fixed. The gaps are the consumers listed in TL-02, the unmerged CAL-05 branch, and the lack of a signed-in browser reload in that pass.

## TL-01A record

GitHub Verify run [49344473599](https://github.com/ADTrauts/LTC-Manager/actions/runs/49344473599) failed on three Employee Job Flow presentation assertions. Servery Ready at 07:00 was selected ahead of Food Temperature because the Harbor adapter dropped the record's window instants, so the dated milestone sorted ahead of an undated record. Restoring the window makes the comparison real: 07:00 precedes a record due at 09:00, and a record due at 06:30 precedes Servery Ready. The log link stays on the record.

A superseded v3 expectation no longer remains overdue in Runtime Location State or Employee Job Flow after the governing v4 completion. Dashboard, Run, the employee cycle card, and the supervisor overview use the same governing version and group membership. A retired version still governs a past date when it is the only version effective that day.

An ordinary upcoming Key Point competes with an adjusted one. At 12:08, Second side at 12:30 wins over an adjusted Key Point at 2:30. The dated occurrence key is the next source.

A future Key Point is mode `forecast`, status upcoming, label `Due …`, and does not accept completion. A past missing required Key Point stays overdue and historical, and does not accept completion. The current operational day still accepts completion. Authorized correction remains the separate completion path.

`vercel.json` already registers `/api/internal/scheduled-evaluation` every five minutes. TL-01A does not add a cron.

The onboarding workbook failure in that Verify run (`SQL workbook: repeatedly failed early rows cannot starve unattempted work`) is not a Timeline change. `src/lib/onboarding-workbook` is unchanged from `origin/main`, and the Database integration job on the merge that created that main ([pull request #76](https://github.com/ADTrauts/LTC-Manager/pull/76)) passed. The failure recorded zero injected early rollbacks and a failed row instead of a committed one.

Local hermetic suite after the closure: 3896 tests, 3531 passed, 0 failed, 365 skipped. ESLint reported no errors on the touched source. Signed-in browser verification is still outstanding.

## Next phase

Move Records requirements, Coverage slots, and maintenance deadlines onto `TimelineEntry` without a new store. Rebase and review CAL-05 against current main before any activation depends on this projection. Keep preview read-only until that review accepts a supported date, department, and place.
