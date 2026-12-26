# Timeline

Timeline is the shared, permission-aware view of operational time. Calendar, Dashboard, a location, and Employee Job Flow read the same occurrence. Each domain keeps its own facts, configuration, permissions, lifecycle, and persistence.

The module is `src/lib/timeline`. It is a projection. Operational Time remains the facility clock. Scheduled Evaluation remains the unattended clock. A screen may refresh facts. It does not calculate a private overdue rule.

| Document | Role |
| --- | --- |
| [Timeline and Records system map](../../map/AGENTS.md) | Trace a saved check to employee completion, supervisor review and Dashboard attention. Find the owning code and focused tests. |
| [Architecture](ARCHITECTURE.md) | The shared contract, Key Points, Record requirements, Coverage, Work Orders, and the notification decisions that read them |
| [Consumers](CONSUMERS.md) | How each surface reads the projection |
| [Phase tracker](PHASE_TRACKER.md) | Status, evidence, and the next phase |

This phase does not add a Timeline page and does not redesign Dashboard, Calendar, or Job Flow.
