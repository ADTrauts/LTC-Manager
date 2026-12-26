# Timeline and Records system map

Start with **one** question below. Open that card, then its source and test. This pilot follows a scheduled canonical Record through Timeline. The [project guide](../AGENTS.md) governs edits. The [Timeline contract](../docs/timeline/ARCHITECTURE.md#records) and code own behavior.

## Which change are you considering?

| Question | Open one card | First boundary |
| --- | --- | --- |
| How does a saved temperature exception affect the employee and supervisor? Which rule decides the status? | [Record requirement and saved evidence](objects/record-requirement.md) | Status and review originate in Records. A notification only reports an event. |
| Why is a check still due, missing from Next or showing View? Which slot did a recheck satisfy? | [Record on the Timeline](objects/record-entry.md) | Follow one dated key. Keep the next window and any separately keyed follow-up independent. |
| Should a Dashboard row say something different? Why is there one alert instead of two? Does history change? | [From a saved check to Dashboard attention](processes/record-attention.md) | Identify the exact surface before editing wording. Keep severity and history separate. |

## Names that are easy to mix up

- **Requirement** (`LogRequirement`) is a scheduled slot. **Record** (`OperationalEvidenceRecord`) is saved evidence. **Timeline entry** (`TimelineEntry`) is a view of that slot.
- **Review** is a supervisor flag. **Watch** (`watch`) is an internal priority. The visible words depend on the screen. **Next** is the employee’s next action.
- **Live** here means wired in the inspected source. Check the [engine for the Department and service date](../src/lib/canonical-logs/record-engine-rollout.ts#L35-L64). The older `LEGACY` path is outside this pilot. A design, missing connector or test alone cannot prove a feature is enabled.

## Keep the map useful

For change scope, evidence and when to add a card, use the [AI-ready development standard](../CONTRIBUTING.md#maintain-the-route).

The author changing a cited rule, reader or test checks incoming callers and updates the affected card in the same review. Verify links, symbols and both sides of the change boundary. Refresh the date and inspected revision or mark the card stale. External consumers are unverified. If the question falls outside this slice, return to the [documentation index](../docs/README.md).
