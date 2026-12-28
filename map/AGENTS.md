# Vssyl system map

Find **one question**. Open its card, then verify the rule, caller and focused test at the revision you are changing. Each card describes inspected source. Check access, flags and actual data before drawing conclusions about a user or deployment.

## Which change are you considering?

| Question | Open one card | First boundary |
| --- | --- | --- |
| What must a new or changed explanation prove before anyone sees it? | [Six safeguards and focused checks](../CONTRIBUTING.md#six-safeguards-for-explanations) | What can this viewer learn, and what must stay unchanged? |
| A Department can see the neighborhood. Which rooms and Menus apply? | [Place and responsibility](objects/place.md) | Visible parent or assigned room? |
| An available Product is missing from Build. Can a Supervisor use it? | [Product access](processes/product-access.md) | Trial, billing, installation and personal authority. |
| Which rooms and dates does a Key Point delay affect? Why this status on the Timeline? Why does a corrected check still need review? What if deadline history is incomplete or save times tie? Which Cycle, Phase or Key Point applies after midnight? | [Operating day](processes/operating-day.md) | Key Point deadline, actual or correction? Check when Timeline and Locations must withhold a reason. |
| A manager previews shorter hours. What survives reload and who still works? | [Calendar preview](processes/calendar-preview.md) | Comparison, governing decision or Run? |
| Why this coverage count on the Assignment board if a plan changes during load? Who can see names on a vendor shift? | [People, Assignments and Coverage](objects/coverage.md) | Check operator authority and the actual plan. |
| Why is my room at risk in Locations? Why is this next? When must Job Flow withhold a reason for a changed deadline, failed clock, expired answer or conflicting copies? How do Ready and Shift now differ? | [Room and shift](processes/room-and-shift.md) | Pace, employee action or supervisor group? |
| How does a saved temperature exception affect the employee and supervisor? When can Vssyl explain its review flag? Can I reopen a saved Record after an operator change? Can a shorter flag explanation survive a failed recheck? How do we compare two supervisor trial results? | [Record requirement and saved evidence](objects/record-requirement.md) | Status and review originate in Records. A notification only reports an event. |
| Why is a scheduled Record still due, missing from Next or showing View? Which slot did a recheck satisfy? | [Record on the Timeline](objects/record-entry.md) | Follow one dated key. Keep the next window and any separately keyed follow-up independent. |
| Why is this flagged on the Dashboard? Can the Records card show zero if a room or Department read fails? Why is there one alert instead of two? Does history change? | [From a saved check to Dashboard attention](processes/record-attention.md) | Identify the exact surface before editing wording. Keep severity and history separate. |
| Did the tablet save a queued check twice? | [Offline sync](processes/offline-sync.md) | Which command, receipt and saved fact? |
| Why does an Audit or Reports range differ from today? | [Historical Review](processes/historical-review.md) | Reconstruct each day before aggregating. |
| Why can’t I complete this Work Order? What if it was canceled or I edited the description? Does closing it satisfy PM or resolve a Request? | [Repair closeout](processes/repair-closeout.md) | Asset, Request, Issue and preventive occurrence have different owners. |
| A Notification disappeared or changed priority. Did the work close? | [Scheduled Evaluation and attention](processes/attention-lifecycle.md) | Domain event, recipient state or expiry? |
| Which instructions appear beside a Record? | [Knowledge](objects/knowledge.md) | Check publication, viewer and object links. |
| Can AI report a missing handoff as resolved or reuse a cached brief? | [Summary evidence](processes/summary-evidence.md) | Check source scope, freshness and omissions. |
| Has this mistake happened before? What should a new reviewer try? | [Verified corrections](../CONTRIBUTING.md#learn-from-a-verified-correction) | Find the prior check and one independent variation. |

## Names that are easy to mix up

- **Requirement** (`LogRequirement`) is a scheduled slot. **Record** (`OperationalEvidenceRecord`) is saved evidence. **Timeline entry** (`TimelineEntry`) is a view of that slot.
- **Review** is a supervisor flag. **Watch** (`watch`) is an internal priority. The visible words depend on the screen. **Next** is the employee’s next action.
- **Live** here means wired in the inspected source. Check the [engine for the Department and service date](../src/lib/canonical-logs/record-engine-rollout.ts#L35-L64). The [Timeline contract](../docs/timeline/ARCHITECTURE.md#records) covers canonical Records. The older `LEGACY` path is outside those cards. A design, missing connector or test alone cannot prove a feature is enabled.

## Keep the map useful

For change scope, evidence and when to add a card, use the [AI-ready development standard](../CONTRIBUTING.md#maintain-the-route).

The author changing a cited rule, reader or test checks incoming callers and updates the affected card in the same review. Verify links, symbols and both sides of the change boundary. Refresh the date and inspected revision or mark the card stale. External consumers are unverified. For unmapped decisions, use the [owner matrix](../docs/product/15_PLATFORM_PRIMITIVES_AND_ENGINES_REGISTRY.md#source-of-truth-matrix) and [documentation index](../docs/README.md). The [project guide](../AGENTS.md) governs edits.
