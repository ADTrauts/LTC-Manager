# Timeline phase tracker

| Phase | Status | Scope |
| --- | --- | --- |
| TL-01 Shared foundation and first integration | Implemented December 14, 2026 | Key Point identity across Runtime Location State, Dashboard, Calendar preview, and Employee Job Flow. Late-completion and next-action ordering regressions |
| TL-01A Regression closure | Merged December 14, 2026 in pull request #77 (`b212e97b`) | Governing version, upcoming Key Point order, Harbor window instants, forecast/historical read-only mode. Staged at handoff and not promoted |
| TL-02A Records | Merged December 14, 2026 in pull request #78 (`8f818607`). Staged at handoff and not promoted | Record requirements on `TimelineEntry`. Saved exceptions close employee execution and keep supervisor review |
| TL-02B Coverage and Assignments | Merged December 15, 2026 in pull request #79 (`009d6562`). Staged at handoff and not promoted. The public deployment remained on `e29ec1be` | One Coverage need, its filling Assignments, and a linked Shift absence on the shared Timeline. The room and Dashboard use the same filled count |
| TL-02C Work Orders | Implemented December 15, 2026, pending review | One Work Order on the shared Timeline. Dashboard counts that repair once. Employee Next follows deadline, hold, and reassignment |
| TL-02 Remaining consumers | Not started | Preventive Maintenance, Notifications, and Audit reconstruction through the same entry type |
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

Local hermetic suite after the first closure: 3896 tests, 3531 passed, 0 failed, 365 skipped. GitHub Verify on `2876a151` succeeded.

A later read-only diagnostic on that commit failed 7 of 9 Key Point checks, plus an overnight record window. The stored expectation row does not carry occurrence tracking, so Run treated a NONE or OPTIONAL marker as required and overdue. Employee Next then selected that elapsed marker ahead of Second side. A cycle catalog with no Key Point definitions still kept a stored expectation active. A prior date reused today's clock difference, so yesterday at noon read "Overdue 8 min." A local-only 10 PM–1 AM record window ended on the same facility date as its start.

After the correction the same diagnostic passes all 9 checks and the overnight window. The hermetic suite is 3909 tests, 3544 passed, 0 failed, 365 skipped. NONE stays visible as "Due 7:00 AM" with no completion control. OPTIONAL stays recordable and does not become next. Second side at 12:30 stays next, with occurrence `key-point:2026-12-14:exp-side`. A stored expectation with no applicable definition is not active work. Yesterday at noon is "Overdue 1448 min" and read-only. Tomorrow at noon stays "Due 12:00 PM" and read-only. A supplied Harbor instant is kept. The v3/v4 governing case remains.

A later pass stopped treating an empty cycle list as already scoped. An authoritative catalog with no Key Point definitions, including a completely empty catalog and a parent Cycle with none, leaves stored expectations out of active work. Those rows stay as history. A caller that already selected timings passes `catalog: "pre-scoped"`. A retired version still governs the day it was effective.

At 12:08, a 12:15 informational NONE marker stays on the operational Timeline and can be Location Next. It does not become Employee Next and does not receive a Start link. Employee Next is the 12:30 required Second side, ahead of the adjusted 2:30 check. OPTIONAL recording stays available.

Signed-in browser certification used the dietary pilot runner, a disposable database, and a free port. The permanent fixture is `scripts/verify/timeline-lunch-fixture.mjs`, and the regression is `tests/dietary-pilot/timeline-lunch.spec.ts`. Chromium signed in as STAFF on the assigned room, SUPERVISOR at `/staffing/cycles`, and GM at `/dashboard`. The employee recorded Lunch start once through the prepared space control and left the Assignment active. After reload there was one actual for that room, 16 of 17 Lunch starts complete, and the remaining room overdue. Employee Next was Second side. The dated occurrence is `key-point:{serviceDate}:{expectationId}`. The informational marker had no completion control. Replaying the completion did not add another actual. The Employee Next Start link returned to the same assigned space. The recording control on that page is the prepared Key Time action.

Hermetic suite after that pass: 3913 tests, 3548 passed, 0 failed, 365 skipped. The dietary pilot production build typechecked the application before the browser run. ESLint reported no errors on the touched Timeline files.

A lone informational NONE marker, with no competing required Key Point, stays Location Next and does not become an employee action. The Next card can show "Location next: Service marker" without a Start link. Required work, voluntary OPTIONAL recording, and a location event that is not that marker still keep Start. The selector uses the dated source identity. When Second side is also present, the hermetic case still asserts `flow.next.sourceId` is `key-point:2026-12-14:exp-side`. The lone-marker case asserts `flow.next.kind` is `none` and the employee view has no next action.

The disposable dietary pilot chooses its facility clock once, after the database guard. During the day it stays on America/New_York. When that local clock is outside 03:00–22:00 it uses Pacific/Honolulu for the synthetic facility only. `DIETARY_PILOT_CLOCK` supplies the instant for that choice and is unset in ordinary runs. Production time, the scheduler, and real facility data stay unchanged. A permanent test samples 5,760 minutes across a winter day, a summer day, and both 2026 US daylight-saving days.

Signed-in dietary pilot, CI gate, disposable databases, and a free port:

- America/New_York (`ltc_verify_tl01a_fallback`): production build typechecked, 11 passed, and the tablet Lunch case skipped. Chromium clicked Start and remained on the assigned space (`sameScreen=true`). The Lunch start group had 17 rooms and exactly one overdue room. The Service marker group was present and had no completion control. Replay and the assigned-room actual count stayed at one. The queued command target was the assigned expectation id. The formatted occurrence comparison in the spec uses two fixture fields. The dated Employee Next key is the hermetic `flow.next.sourceId` assertion, not a value read from the page.
- Pacific/Honolulu (`ltc_verify_tl01a_honolulu`, clock `2026-01-15T04:30:00.000Z`): the same 11 passed and one skip. Start again stayed on the assigned space. Each database was dropped after the run.

Hermetic suite after this pass: 3916 tests, 3551 passed, 0 failed, 365 skipped. ESLint reported no errors on the touched files.

GitHub Verify on `40c7f718` succeeded: pull request run [49407742614](https://github.com/ADTrauts/LTC-Manager/actions/runs/49407742614) and push run [49407731841](https://github.com/ADTrauts/LTC-Manager/actions/runs/49407731841). Pull request #77 merged at `b212e97b`. The staged deployment from that handoff was not promoted. CAL-05 and the visual redesign stay outside this pass.

## TL-02A record

Branch `feat/tl-02a-records-timeline`, cut from merged `origin/main` at `b212e97b`. The walkthrough checkout stayed on `main`. No schema change.

Before the change, the read-only diagnostic exited 1 with seven failures. A missing Food Temperature kept its noon deadline from Run alone and dropped it when the location fact was included. `COMPLETED_WITH_CORRECTIVE_ACTION` and `NEEDS_REVIEW` still offered Start and an offline submission, ahead of Second side.

After the change the same diagnostic exits 0. Both exception variants close execution, keep View on `/staffing/logs/records/{id}`, and leave Employee Next on `key-point:2026-12-14:exp-side`. `NEEDS_REVIEW` still sets the owner review flag and one Dashboard watch row. A missing requirement stays one act-now row due at `2026-12-14T17:00:00.000Z` from the requirement, the location instant, or both.

Hermetic suite: 3924 tests, 3559 passed, 0 failed, 365 skipped. `tsc --noEmit` passed. ESLint reported no errors on the touched Timeline, Job Flow, Dashboard, Run, and Runtime Location State files. No schema change.

Signed-in dietary pilot, disposable database `ltc_verify_tl02a`, free port, and `CANONICAL_LOGS_ENABLED=true` for that run only. Production build typechecked, then the suite reran against that build: 12 passed and 2 skipped. The tablet Lunch and Records cases skipped, matching the existing Lunch skip. Chromium kept the 17-room Lunch regression: one actual, Next is Second side.

The Records case then attached Food Temperature to the assigned room with a window that had already ended. The employee saved it through the form: Food item, temperature, Needs attention, and corrective text. The database had one record, status `COMPLETED_WITH_CORRECTIVE_ACTION`. Opening the Start URL again landed on that record. That navigation check does not prove a second command is rejected. The existing cooler submission test does: the same command returns the same record, and a second command is rejected with "already been completed" (`src/lib/canonical-logs/phase-1-cooler-e2e.test.ts`). Reload showed View for that row and Employee Next Second side. The form cannot submit `NEEDS_REVIEW` because corrective text is required, so that status was written on the same saved row afterward and named as an owner seed. Staff reload still showed View, Completed with exception, and Second side, with no Start on that row. The supervisor Logs page showed Food Temperature as View record. The manager Records card listed Food Temperature with Overdue 0. The database was dropped after the run.

## TL-02A review

The independent review of `a2742753` reproduced four more failures. A team limited to room 2C still counted 2D. An empty room set still counted both rooms. Needs attention dropped both deadlines. A future Food Temperature became Employee Next with a Start link.

The team filter now goes through `loadFacilityRunLogRequirements` on the owner space id. No filter is the whole department, including a target that is not a room. An empty set matches no space. Needs attention keeps the earliest deadline of the same department, location, and urgency on the one location row. A future Record keeps its location context and does not accept completion or an offline submission. Today's open Record still starts.

The Records pilot refuses to write until `VERIFY_DATABASE_URL`, `DATABASE_URL`, and `DIRECT_URL` name the same disposable database, and both clients use that URL. Window clocks subtract elapsed minutes from the instant before formatting, so a 03:05 spring-forward clock stays overdue. The assigned room's Lunch start is recorded by the Records fixture when the Lunch spec has not already saved it.

The pull-request database job [152141411537](https://github.com/ADTrauts/LTC-Manager/actions/runs/49426870760/job/152141411537) failed `src/lib/onboarding-workbook/workbook.db.test.ts` at the recovery assertion: expected `committed`, got `failed`, with `earlyRollbacks` 0. The push job [152141321845](https://github.com/ADTrauts/LTC-Manager/actions/runs/49426844562/job/152141321845) passed that same case on the same head. The Records diff does not change onboarding. The assertion stays as written.

The same diagnostic after the fix exits 0. One room returns one overdue Record. An empty room set returns none. The department view keeps both, with 2D at `2026-12-14T16:30:00.000Z` ahead of 2C at noon. A future Record has no Employee Next link. Hermetic suite: 3930 tests, 3565 passed, 0 failed, 365 skipped. `tsc --noEmit` passed. ESLint reported no errors on the touched files.

The signed-in pilot was rebuilt into `.next-dietary-pilot` on disposable `ltc_verify_tl02a_review` and then dropped. 12 passed and 2 skipped. The tablet Lunch and Records cases skipped. Chromium kept the 17-room Lunch regression and the Food Temperature save: one form save, View, Second side, the owner-seeded review state, and Overdue 0.

Pull request #78 merged at `8f818607`. The staged deployment from that handoff was not promoted. CAL-05 and the visual redesign stay outside this pass.

## TL-02B record

Branch `feat/tl-02b-coverage-timeline`, cut from merged `origin/main` at `8f818607`. The walkthrough checkout stayed on `main`. No schema change.

Before the change, Diagnostic A failed the called-off room and the replacement count. The owner snapshot was already uncovered after the call-off, and the room still counted the absent assignment. Diagnostic B returned tomorrow's call-offs, a quiet "Coverage is in place." card, and a quiet "No call-offs today." card. After the change both diagnostics exit 0. The same need stays one key. A assigned is 1 of 1. A called off is 0 of 1 with one room gap. B assigned while A remains called off is 1 of 1, filled by B. A's assignment row stays.

A plain "Call-off" on the facility service date is today's absence. A missing unit stays unknown. A team limited to one room does not take a call-off from a shift unit. An empty room set does not say coverage is in place. A thrown call-off read is unavailable.

Hermetic suite: 3939 tests, 3574 passed, 0 failed, 365 skipped. `tsc --noEmit` passed. ESLint reported no errors on the touched files. The disposable database `ltc_verify_tl02b` ran the Coverage call-off test, the runtime prefetch test, and the Dashboard foundation test: 23 passed, 0 failed. No schema change.

Signed-in check on that database, free port, live evening of December 14, 2026. The seeded cycle is an all-day Service window so the room is active at that clock. The 12:08 Lunch case stays in the diagnostics and the hermetic tests. Seeded: the facility, the need, A's assignment, A's 07:00–15:00 shift, and D covering 2D. The supervisor signed in through the page. Department and team Dashboards said coverage was in place while both rooms were 1 of 1. The supervisor logged A's call-off in the schedule form. Reload showed 2C at 0 of 1 and 2D still covered. The team view named 2C and the call-off. The supervisor then created B's assignment on 2C. Reload showed 2C at 1 of 1, filled by B's new assignment, with A's original assignment still active and the same need key. The Dashboard room gap was gone and the call-off remained. One Coverage episode existed after the reads. Server A still saw the original assignment and the call-off notice, with no coverage task. Server B saw the 2C assignment and did not see A's call-off as their work.

Review of `81de34c8` reproduced 12 failing assertions and 3 passing controls. The corrections keep one result per need, the shift's own service date, and the next service date in the same exclusion query Planning uses. A team call-off detail requires the linked shift on a visible assignment in an authorized room. A planned assignment stays planned. A filled need no longer counts as an uncovered call-off, and a second open need on that shift still does. A failed attention read is unavailable. A verified floor stays visible when another source fails, and the card says the result is incomplete. The effective instant matches its local time. Both original diagnostics and the review diagnostic exit 0 after the change. Reads still do not write episodes.

Hermetic suite after the corrections: 3947 tests, 3582 passed, 0 failed, 365 skipped. `tsc --noEmit` passed. ESLint reported 0 errors and 2 pre-existing unused-variable warnings on the touched files. The same disposable database ran the Coverage call-off test, the runtime prefetch test, and the Dashboard foundation test: 23 passed, 0 failed.

Signed-in check on December 15, 2026, after the fixture service date moved to that day. Department and team Dashboards said coverage is in place, Needs attention was quiet, and the call-off card counted the absence as recorded. The assignment board showed 2C and 2D at 1 of 1 covered, with A's call-off still on the original assignment. Server A still saw that assignment and the call-off notice, with no coverage task. Server B still saw the 2C assignment. One Coverage episode remained after those reads.

A later review of `ef09a1b0` found 13 failing assertions and 5 passing controls. Before the change, a team whose rooms could not be read still showed both recorded absences, including the unrelated reason and staffing link. Shift handoff kept the unrelated unit-tagged reason and called a failed call-off read a clear handoff. The assignment board counted each overlapping source, and the required count followed input order. Two untimed sources stayed two rows. An explicit Lunch cycle still marked the sibling room uncovered. Size S kept only the first metric and no lines, so a known floor gap and the incomplete warning disappeared. After the change the same diagnostic, both original diagnostics, and the previous 15-check review all exit 0. Team detail stays unavailable until the rooms are verified, and Shift handoff uses the linked shift. Overlapping requirements share one required count on the room, the assignment board, and the snapshot. An explicit cycle stays on its rooms. A small Dashboard card keeps the known issue and the incomplete warning. `markShiftsCalledOff` still opens episodes only for the shift's own service date. A next-day call-off can change the prior night's need without an episode for that date. That owner follow-up stays outside Timeline reads. Scheduled Evaluation continues to revisit open episodes.

Hermetic suite after this review: 3954 tests, 3588 passed, 0 failed, 366 skipped. The extra skip is the database grain test, which passed on `ltc_verify_tl02b` when `VERIFY_DATABASE_URL` was set: one snapshot on the explicit Lunch room, at risk, three source ids, and the episode count unchanged. `tsc --noEmit` passed. ESLint reported no errors on the touched files.

Signed-in check on December 15, 2026, on that disposable database. Department and team Dashboards, at the default small size, said coverage is in place and recorded 1 call-off, with the employee name off the call-off card. Shift handoff, a medium card, named Server A's call-off. Needs attention stayed quiet. The assignment board showed 2C and 2D at 1 of 1 covered, and A's call-off remained on the original assignment. One Coverage episode remained after those reads. The unverified-room leak, the source-order required count, the sibling-room cycle, and the incomplete small card were proven by the diagnostics, the hermetic tests, and that database grain test. The live fixture is the healthy post-replacement day, so those failure cases were not injected into the signed-in session.

A review of `e144c19b` reproduced one regression: Breakfast and Lunch on a Unit with no child rooms collapsed into one Coverage need. The shared occurrence key now keeps one need per period for that Unit and does not open an episode. A room with a cycle still uses the room grain. A need without a cycle still uses the no-cycle key. Dashboard warning lines are kept by the ids `coverage-incomplete` and `call-offs-incomplete`, so a reason such as "Childcare unavailable" stays an ordinary call-off line. The small card still shows the incomplete warning and omits the employee name and reason. The medium card still shows the reason. The follow-up diagnostic, the previous 15-check review, and both original diagnostics exit 0. Hermetic suite: 3955 tests, 3589 passed, 0 failed, 366 skipped. The grain database test passed again on `ltc_verify_tl02b`. `tsc --noEmit` passed. ESLint reported no errors on the touched files. The next-day call-off episode follow-up stays outside Timeline reads.

## TL-02C record

Branch `feat/tl-02c-work-orders-timeline`, cut from merged `origin/main` at `009d6562`. The walkthrough checkout stayed on `main`. No schema change.

Before the change, Diagnostic A passed 5 and failed 8. The same repair was Open 2 with two links. An exact 12:08 deadline was overdue for the owner and “due soon” on Needs attention, with no clock. A location-only overdue repair stayed quiet. An urgent repair due an hour later was marked late. Both maintenance reads failing used the same quiet copy as a healthy empty result. Diagnostic B passed 10 and failed 5. Assigned repairs due at 12:08, at 1:08, and with no deadline all landed in “Due now.” The completed-work window included only the lower bound on both 2026 US clock changes.

After the change both diagnostics exit 0: A passed 13, B passed 15. One repair is Open 1, with one act-now row at `2026-12-15T17:08:00.000Z` and the local clock. A location-only overdue repair reaches attention. A future urgent repair stays due soon and is not late. A thrown maintenance read is unavailable. Employee Next is the overdue repair. The undated assigned repair stays assigned and does not claim due now. A held repair stays visible to a supervisor and is not Employee Next. Completed history uses `[local midnight, next local midnight)` on both 2026 clock changes, including the start and excluding the next midnight. A replacement repair keeps its own id. The cooler’s operating condition stays a separate decision.

Hermetic suite: 3973 tests, 3606 passed, 0 failed, 367 skipped. The extra skip is `src/lib/timeline/work-order.db.test.ts`, which passed once on disposable `ltc_verify_tl02c`: one open repair stayed visible behind 80 newer closed rows, Dietary could list its request and could not execute it, and the reads wrote nothing. `tsc --noEmit` passed. ESLint reported 0 errors and 2 pre-existing unused-variable warnings on the touched files.

Signed-in check in Google Chrome on that disposable database, free port, December 15, 2026. The live clock was before 12:08 PM, so the seeded cooler deadline was one minute before the run. The 12:08 boundary stays in the diagnostics and the hermetic tests. The Plant supervisor saw Open 1 and one Needs attention row for “Repair cooler,” with the deadline and a link to `/repairs/{id}`. The assigned technician saw that repair as Overdue, with Open on the item and on Next. Offline left the Open link and showed no Complete Work Order control. Hold removed Next; resume restored it. Dietary staff could open the repair and saw no hold or complete control. Reassignment to the second technician removed the first technician’s item. The second technician completed the existing closeout form: 15 minutes of labor, the work performed, and no change to the asset. Reload showed one Completed row with View, no Open link, and no Next. The supervisor Dashboard then said nothing is waiting on a repair. The database had one repair, status COMPLETED, the asset still OPERATIONAL, no Issue, and one labor row. The database was dropped after the run.

## Next phase

Preventive Maintenance, Notifications, and Audit reconstruction stay open. Rebase and review CAL-05 against current main before any activation depends on this projection. Keep preview read-only until that review accepts a supported date, department, and place. TL-02C does not start that work.
