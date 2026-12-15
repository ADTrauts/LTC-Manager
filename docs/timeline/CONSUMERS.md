# Timeline consumers

Each surface keeps its audience and its level of detail. They share Operational Time, the service date, and the occurrence identity from [the architecture](ARCHITECTURE.md).

| Surface | What it shows | What it reads | What it does not own |
| --- | --- | --- | --- |
| BUILD | The recurring Operating Rhythm: Cycles, Phases, and Key Points, including the day column | Draft and published Rhythm configuration | The live occurrence, the actual, or another person's assignment |
| CALENDAR | Operational facts across dates, weeks, and months. Preview compares two published ways of operating a future date | Facility Date Context, published Rhythm, and the forecast identity | Live expectations, shifts, and completion. Activation stays in CAL-05 |
| DASHBOARD | The current operational day, progress, and exceptions. Today's timeline stays beside Needs attention | Department run presentation, including the dated group key, the completion count, the Coverage need key, and the open Work Order queue | A private overdue rule. A late actual counts as complete once. A Coverage gap does not grant work. The same repair is not counted twice. A failed Work Order read is not an empty queue |
| SUPERVISOR | Authorized responsibilities and issues, including a late completion that still needs review | Owner status and `reviewRequired`. Shift now stays the supervisor rhythm card | The employee's execution queue. Closing execution does not erase the late variance |
| LOCATION | The operation at one place | Runtime Location State for that space, including the Key Point occurrence and the Coverage need, filling assignments, and linked absence | Another place's facts, and a second location tree |
| EMPLOYEE JOB FLOW | Assigned responsibilities, current work, the next action, instructions, and required evidence | Confirmed Assignment, the dated Key Point, the dated Record requirement, and Work Orders assigned to this employee. The employee's own call-off stays an exception on that shift | Unassigned Key Points. A Coverage need is not an employee task. A completed Key Point, including a late one, leaves the next action. A saved Record, including an exception that still needs review, leaves the next action and opens as View. A separate follow-up requirement keeps its own key and can still be next. A held or vendor-waiting repair is not Employee Next. The next Work Order opens the owner page. Offline submission stays off |
| AUDIT AND REPORTS | Historically effective expectations and actuals for a requested service date | Owner history and the historical Timeline mode. A past missing required Key Point stays overdue | A report-owned snapshot, and a rewrite of an earlier actual |

Unauthorized and unavailable results stay distinct from a day that was evaluated and has no facts. Offline Key Point completion stays display-only. A shift that crosses midnight does not move a Key Point onto another service date.
