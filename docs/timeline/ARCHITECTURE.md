# Timeline architecture

Accepted December 14, 2026. This implements the unified temporal projection in [Amendment G](../product/01B_PHASE_1_ARCHITECTURE_CONTRACTS_AMENDMENT_2026-11-08.md#amendment-g--temporal-foundation). CAL-05 controlled activation stays on `feat/cal-05-controlled-activation` until that branch is reviewed against current main.

## What is retained

| Existing piece | Role on the Timeline |
| --- | --- |
| `src/lib/operational-time` | Facility timezone, civil service date, and local wall time converted to an instant, including daylight-saving transitions |
| `src/lib/scheduled-evaluation` | Unattended evaluation. `vercel.json` already registers `/api/internal/scheduled-evaluation` every five minutes. The Timeline does not add another cron |
| Operating Rhythm | Cycle, Phase, and Key Point, including overlap, scope, version, configured time, adjusted time, and actual |
| Facility Date Context and Calendar preview | A published observance names a date. A future comparison stays read-only |
| Runtime Location State, Dashboard facts, Employee Job Flow | Existing viewers and card ids. They now share Key Point identity and next-action ordering |
| TemporalStrip | Renders supplied facts. A different visual format does not change the operational result |

Day part remains Cycle. Sub-day part remains Phase. Key time remains Key Point.

## Contract

A request names the already-authorized facility, department, and places, a service date or bounded range, the facility timezone, the evaluation instant, and one mode: `forecast`, `operational`, or `historical`. Authorization stays on the server. The projection does not load a department's full timeline and filter it on a staff device.

Each entry carries:

- Owner kind and the owner's occurrence or expectation id
- Service date, source revision, department, place, and parent reference
- Planned, adjusted, effective, and actual local times, the recorded instant, and the effective instant
- The owner's status
- Whether execution is still open
- Whether supervisor review is still required
- Whether this entry can accept completion

A forecast has its own identity and no occurrence id. It cannot accept completion. A revised Key Point time keeps the expectation id. A label, an employee id, or a wall time alone is not an occurrence key.

An evaluated scope with no facts is empty. An unauthorized or unavailable scope is not empty.

Within one attention band, explicit domain priority comes first. Work Order priority uses Emergency, Urgent, High, then Routine. LOW and MEDIUM are Routine. An owner that does not carry a priority shares the routine rank. Inside that rank, the earliest effective instant wins. A missing instant sorts after dated peers. The last key is owner kind plus owner id. The label is not a sort key.

A late Key Point completion closes execution and keeps `completed_late` for review. It does not create a follow-up. A follow-up is a separate owner record.

## First integration

One published Key Point expectation is `key-point:{serviceDate}:{expectationId}`.

| Surface | Identity it now uses |
| --- | --- |
| Runtime Location State | `occurrence` on the canonical Key Point milestone, including the effective version and place |
| Employee Job Flow | That same key on the composed item, plus the effective instant |
| Dashboard | `key-point-group:{serviceDate}:{cycleId}:{keyTimeGroupId}` on the progress line. The visible title stays the label |
| Calendar preview | `forecast:key-point:{serviceDate}:{cycleId}:v{version}:{place}:{dueLocal}` with `acceptsCompletion: false` |

The employee key `space + cycle stable key + kind` remains only when the milestone has no expectation id, and it then includes the service date when the runtime state has one. That fallback is not reused as the cross-day key for a materialized expectation.

## Records

One Record requirement is the dated key from `logs-architecture/requirement-key.ts`, copied whole. Runtime Location State, Run, Dashboard, and Employee Job Flow use that key. The evidence record id stays the link to the saved row. A submission does not create a second slot.

The projection reads the owner's product state, review flag, and window instants. It does not calculate a second deadline. `COMPLETED` and `COMPLETED_WITH_EXCEPTION` close employee execution. `NEEDS_REVIEW` keeps the supervisor flag and still closes the slot. A different requirement key remains its own follow-up. Forecast and historical modes do not accept completion. A missing instant stays missing.

Dashboard attention merges the location fact and the Run requirement by that key. The known window end stays on the one location row, and the row is counted once inside the authorized department. A team view reads the selected rooms. An empty room set reads none. The department view still includes a target that is not a room. A future Record stays read-only when the location fact is the only event.

## Coverage and Assignments

A Coverage need is derived at read time. The projection does not store it and does not open a Coverage episode. When the need has a room and a cycle, its occurrence key is `coverageGrainKey`: facility, service date, department, room, role, and cycle. Several source items for that grain become one need. The more severe state wins. When the states match, the larger required count wins, then the lexicographically smaller source id. The counts are not added together. Every source id and filling reference stays on the winner. The room, the assignment board, and the owner snapshot use that decision. A Unit with no child rooms keeps one need per operational period. That key includes the cycle and does not open an episode. A need without a cycle uses `coverage-need:{serviceDate}:{departmentId}:{place}:{roleKey}:no-cycle` and keeps its times unknown. The snapshot evaluates a cycle only for the rooms Planning already applies, including an explicit room list. An assignment is `assignment:{serviceDate}:{assignmentId}` and keeps the assignment's own status. A recorded absence is `shift:{shiftServiceDate}:{shiftId}`, and only when one called-off shift establishes that link. The need keeps its own service date.

The need does not accept completion and is not an employee task. Filling assignments and the absence keep their own identities. The assignment row stays when the person calls off. The call-off removes that person from the filled count for the overlapping shift window. Planning, the owner snapshot, and Runtime read the previous, current, and next service dates for that overlap. A replacement fills the same need. A null-department shift can appear on the presence list and does not exclude another department's Coverage.

The effective local time and the effective instant are the same window boundary. The planned local time remains the window start. An untimed need stays untimed.

The room, the Dashboard gap count, and the owner snapshot use that same exclusion. A team view shows a call-off only when that shift is linked to a visible assignment in an authorized room. A draft plan does not authorize the detail. An empty room set is quiet and does not say coverage is in place. If the team cannot verify those rooms, the call-off card and Shift handoff return unavailable and omit the shift ids, names, reasons, and links. The department view still includes the recorded absences in its scope. Shift handoff uses that same linked shift. A legacy unit on another shift does not place it on the team. A recorded absence is not itself an uncovered need. It becomes an alert only while a linked evaluated need is uncovered or at risk. Filling one room does not clear a second open need on the same shift.

A failed Coverage or call-off read is unavailable when it would otherwise look all clear. A successful empty result stays quiet. When one source fails and another has a verified row, the verified row stays and the card says the result is incomplete. A small card keeps that warning and the known issue. A summary view still omits the detail lines.

The daily presence list uses the facility service date. A `calledOffAt` value identifies the absence, including a plain "Call-off". A missing unit stays unknown.

## Boundaries

Build edits the recurring plan, including the day column. Calendar displays facts across dates and compares published alternatives without creating live expectations. Dashboard shows the current operational day. Job Flow shows the assigned person's open work. Audit continues to reconstruct expected versus actual from owner history.

CAL-05 controlled activation is not merged here. `origin/feat/cal-05-controlled-activation` at `61586336` is two commits ahead of the main this branch started from. Preview and activation stay separate. An unsupported dependent Key Point still surfaces as a comparison conflict.

## Work Orders

A Work Order is one repair. The occurrence key is `work-order:{Repair.id}`. A deadline edit, hold, reassignment, midnight, or local clock change keeps that key. A replacement repair has its own id. The raw repair id stays on the entry for `/repairs/{id}` and the owner closeout. Forecast mode keeps the key and clears the writable id.

The deadline is the repair's `dueAt`, read through `projectWorkOrder` at the shared instant. Dashboard lateness, Employee attention, and the offline bundle all use that projection. A missing deadline stays missing. The projection does not substitute `requestedAt`, `targetDate`, a preventive date, midnight, or priority. The local clock of that instant stays with the entry, including when the viewing day is different. Attention text names the local date and whether the repair is overdue or due, so two 12:08 deadlines on different days stay distinct without relying on color.

Employee execution is open only for OPEN, ASSIGNED, and IN_PROGRESS. ON_HOLD and WAITING_ON_VENDOR stay visible context and are not Employee Next. COMPLETED leaves the next action. CANCELLED uses the same owner `completedAt` stamp, with the status as the discriminator, and is not completion. A later edit does not move that stamp. A missing stamp stays unknown. Completion does not resolve an Issue, restore an Asset, close intake, or generate another repair. The projection does not accept completion. Closeout stays on the owner page. Offline submission stays disabled. The cached bundle receives the same evaluation instant and the full local-day interval. Immediate response stays an owner fact and does not reorder the bands.

Within a band, Emergency, Urgent, and High precede Routine. LOW and MEDIUM are Routine. Then the earliest deadline, then the stable repair id. An overdue routine repair precedes an upcoming urgent one. A room's Next is one selection from the items in that room at the same evaluation instant. The label, kind, and destination come from that one item. A repair in another room does not name the action or supply the link. A held, vendor-waiting, completed, or cancelled repair in the room leaves Next empty. Before the assignment starts, only work already due outranks the upcoming assignment transition. An unassigned room and a device mismatch do not offer the rest of the personal queue. The cached mismatch names the other location and does not repeat the repair title. A neighborhood without a daily Assignment still shows repairs assigned to that person. The projected local date and clock use the facility timezone on the online flow and the offline bundle. The responsible department, the authorized assignee, and an Immediate response travel with that projection. Immediate does not change the band.

Plant owns the Work Order. A requesting department keeps the intake context and does not receive Plant execution rights. The responsible department is read from the repair, so the department that answers first cannot take the count or the deadline. The open count is the responsible department's open repairs, counted before the page of detail rows. A requesting department can still list a repair it asked for. A verified repair replaces an exception for the same id, and a verified missing deadline replaces an exception that would say due soon. An execution alert appears only when the responsible department's contribution is detail. A summary contribution adds the count and no repair row. When the owner is outside the viewer's contribution, the requester keeps a read-only status and does not receive the execution alert. A selected requester does not add another department's repair to the open count. An authorization denial cannot be filled back in as a repair link. A standalone equipment exception counts once. After a failed owner read, the surviving exception stays with that owner, and a summary contribution still omits it. Repair assignment is `Repair.assignedEmployeeId`. It is not a daily Assignment. A room's asset count does not create a technician action. The preventive occurrence stays a link. It is not the repair id.

Dashboard counts merge the same repair when it also arrives as an asset exception. A verified repair replaces an exception for that id. An Issue linked to that repair keeps its own id. Location-only work reaches attention. An overdue repair carries its deadline. Urgency is not lateness. A failed read is unavailable. A partial failure keeps the verified rows and says the result is incomplete, including on a small card, a summary, and Needs attention. A truncated issue page carries the same incomplete warning. A healthy empty result stays quiet. Open counts come from the open queue, so newer closed repairs cannot hide an older open one. Manage and View may read the queue. Summary contributes the aggregate only. None contributes nothing. An authorization denial is not a failed source and does not widen the exception list.

## Preventive Maintenance

A Preventive Maintenance obligation is one scheduled civil day. The occurrence key is `pm:{PreventiveMaintenanceOccurrence.id}`. A forecast is `forecast:pm:{planId}:{planVersionId}:{scheduledDate}` and has no writable occurrence id. A stored row for that plan and date takes precedence. The pinned plan version id is `sourceRevision`. A cancellation, replacement, move, repair-deadline edit, or midnight keeps the stored key.

`scheduledDate` is the service date. Planned and effective clocks, and the effective instant, stay empty. Completion and skip keep their own timestamps. The date band comes from the facility civil day and the stored status stays separate. Forecast and historical modes do not accept completion. A stored future obligation inside its lead window is established.

The generated Work Order remains `work-order:{Repair.id}`. Its deadline is the next facility-local midnight after the scheduled day, including both 2026 New York clock changes. The preventive occurrence id is the link. It is not the repair id. The schedule entry does not open employee execution and does not accept completion. Employee Next and closeout stay on the Work Order. The live and offline loaders pass an empty standalone Preventive Maintenance list.

An active repair snapshot supplies the room for established work. After the Asset moves, that snapshot stays on the obligation and a forecast may show the current room as a preview. An empty room set returns no rows and does not report that the department has no plans. A room id that cannot be verified is left out of a room filter. One occurrence may be overdue and unassigned. Those groups stay separate. A distinct total uses the occurrence key once.

Dashboard shows a nonzero Due soon count at small and medium sizes and names a configuration blocker. Open work on a retired plan stays visible. "No plans" is a successful read with no published plans and no actionable obligation. A failed read is unavailable. A partial failure keeps the verified rows and an incomplete warning, including on a small card. Summary attention is the aggregate and has no run-board link. None does not query. A denied detail returns no row, plan, version, cadence, or room, and does not read the occurrence.

Hold and vendor wait still block skip and another generated repair, and they are not Employee Next. An optional Procedure may be absent. Retirement stops future generation and keeps history. Skip requires a reason and is not a completion. Late completion does not move the next scheduled date. Generation and the existing cron stay with the Preventive Maintenance owner.

## Notifications

Notifications still owns the thread, the recipients, the policy, and delivery. The Timeline does not store attention and does not send it.

Key Point overdue intake and the later outbox decision both re-read the governing Key Point. The occurrence key is `key-point:{serviceDate}:{expectationId}`. The thread key stays the department, service date, stable key, and room. A same-department actual, including one stored on an earlier version, resolves that thread. Another department's actual does not. A deadline that moves out of the past ends the thread without completion. A later miss of the revised time can reopen it. An older queued event cannot undo the newer owner fact.

Work Order overdue intake confirms the current repair through `projectWorkOrder` before it publishes. The occurrence key stays `work-order:{Repair.id}`. Completion resolves the overdue thread. Cancellation, postponement, and a cleared deadline end it. The current assignee is the recipient. The Preventive Maintenance obligation remains `pm:{occurrenceId}` and is not a second technician action.

Coverage, assignment publication, evidence, intervention, and asset outage notices still follow their owner transitions. The Notification Center order and the staff assignment destination remain a later review. Audit still reconstructs expected versus actual from owner history.
