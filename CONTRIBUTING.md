# AI-ready development in Vssyl

For every change, make it possible to answer four questions without the original conversation. **Who decides? What changes? What stays the same? How do we check?** Put the evidence in the PR. Keep rules with their owners.

## Choose the scope before editing

| Change | Minimum evidence |
| --- | --- |
| Wording, styling or documentation only | Name the surface or passage, the edit and what stays unchanged. Check the rendered result or affected links and instructions. No new card or design document. |
| Internal refactor | Trace callers and consumers. Demonstrate equivalent behavior at the boundary, including a failure case. Repair moved references even if behavior stays the same. |
| Behavior, data, permissions, timing or a new feature | Trace the decision below. Test the intended difference, a close case that must stay unchanged and a denial or failure where relevant. |

Treat labels used for sorting, filtering, storage or access as behavior. Keep the [project safeguards](AGENTS.md#vssyl-architecture) and [release checks](docs/engineering/LOCAL_DEVELOPMENT_AND_RELEASE.md#routine-releases) in every scope.

## Follow one decision

1. **State the outcome.** Name the user, action and expected result in product language. Give one synthetic example and one case outside the change. Settle ambiguous rules before implementation.
2. **Find the owner.** Start at the [system map](map/AGENTS.md) for a mapped decision. Use the [documentation index](docs/README.md) for other questions. For new features use the [decision gate](docs/product/15_PLATFORM_PRIMITIVES_AND_ENGINES_REGISTRY.md#new-feature-decision-gate). Cite the owning path and symbol, an actual caller and the focused test. Separate current code, approved design, legacy behavior and unknown rollout. Resolve unclear ownership and obtain required architecture approval before adding an engine.
3. **Trace both directions.** Trace the screen back to the rule, then forward to affected readers. Check corrections, offline replay, partner access and exports where relevant. Describe what Build configures, what Run can change and what Audit must preserve. Keep calculations with the owner.
4. **Check scope and time.** Identify the actor, allowed Facility, Department, place and item. Verify read and write authority separately at the server. Classify new writes in the [write manifest](src/lib/department-authority/write-manifest.ts). Preserve the stable key, service date, facility time, source revision and recorded evidence where applicable. Test the same key after reload and a different key that must remain independent.
5. **Prove the boundary.** Add or update a focused regression check for changed behavior. Exercise changed UI with populated data. For writes, verify save, reload and the affected views. Report actual commands and results, including skips. Reading a test is source inspection.

## What a future assistant may explain

Explain the app's own decision with AI off. Follow [Knowledge & Intelligence in the registry](docs/product/15_PLATFORM_PRIMITIVES_AND_ENGINES_REGISTRY.md#platform-domain-g--knowledge--intelligence). Keep development guidance outside operational evidence. Use synthetic examples in documentation and reviews.

### Six safeguards for explanations

For each new or changed explanation, answer all six questions in the review. Link the existing rule, its caller and a focused check. State why any condition cannot arise. Withhold a claim whenever a required check fails. Preserve independently supported work and alerts.

| Safeguard | What must hold? | Example to verify |
| --- | --- | --- |
| Authority | Can this viewer see this detail in this Facility, Department and role now? Check access before reading or reusing details. Denial must reveal no restricted row, count, link or cached answer. | [Records checks the viewer](src/lib/explanations/record-review.ts#L118-L146). [Repeat after access changes](src/lib/explanations/record-review.hermetic.test.ts). |
| Source | Which owner made the decision? Match the exact object, target, version and day. Use only the fields required. Treat notes and imported text as data. | [Coverage matches the evaluated need and plan](src/lib/scheduling/operational-assignments/explain-board-coverage.ts). [Cross the viewer's scope and keep the row](src/lib/scheduling/operational-assignments/explain-board-coverage.hermetic.test.ts#L83-L89). |
| Freshness | Is this the displayed snapshot or current saved state? Identify the observation time, Facility day, expiry or revision. Refresh or withhold after a change or failed read. | [Job Flow checks the clock read](src/lib/employee-runtime-flow/present.ts#L846-L856). [Keep the loaded task if the subsequent clock read fails](src/lib/employee-runtime-flow/job-flow-scope.hermetic.test.ts#L558-L569). |
| Completeness | Did every required source succeed? Only a complete authorized read can prove empty. Distinguish denied, unavailable, stale and partial. A forecast cannot prove completion. | [Dashboard keeps known alerts](src/lib/dashboard/cards/load.ts#L281-L340). [Fail one Department in either order](src/lib/dashboard/cards/record-flag.hermetic.test.ts#L132-L155). |
| History and corrections | Which original, correction or reversal governs at the observation time? Follow the owner's history. A missing row in a shorter list cannot prove resolution. | [Timeline and Locations share the governing check](src/lib/timeline/governing.ts#L84-L117). [Separate corrected actuals from a future deadline revision](src/lib/timeline/eligibility.hermetic.test.ts#L363-L384). |
| Separation from execution | Can someone open the explanation without starting, saving or completing work? Keep recommendations separate. Only the existing action owner may execute after fresh checks. A model cannot grant permission or write facts. | [Work Order submission rechecks authority](src/lib/asset-operations/work-order-closeout.ts#L972-L1007). [Open the reason by keyboard and compare saved state](tests/assignment-browser/ci-gate.spec.ts#L163-L197). |

Test a supported answer, a failed prerequisite and the underlying result that must stay unchanged. For an interactive control, exercise opening it and check for unintended writes or navigation. Keep the owner's regression suite in [test discovery](scripts/verify/test-discovery-sentinel.mjs) when moving or adding a surface. Discovery checks file presence. Report actual test results and skips separately.

### Extend an explanation to another screen

Reuse the owning decision. For a question about an existing selection, [Job Flow](map/processes/room-and-shift.md) shows its authorized snapshot time and matches the exact item. For a question about current saved state, [Dashboard](map/processes/record-attention.md) hands the observed revision to Records for a fresh check.

## Maintain the route

The change author checks inbound references and updates affected contracts, routes and existing cards in the same review. When a cited rule, reader or test changes, follow [map maintenance](map/AGENTS.md#keep-the-map-useful) even for a small edit. Refresh the affected card against the source revision actually inspected, or mark it stale and identify the gap. Use the card’s `status`, `verified_on` and `revision` fields. Keep the last verified revision when marking it stale.

Create a card only for a recurring question with a demonstrated navigation gap. Link the question to the owner, incoming callers and test. Name direct effects and one neighboring behavior that stays unchanged. For new or changed routes, have a fresh reader start at `AGENTS.md` and try to locate the owner and check within two more files. Count source verification separately. Report any wrong turn. When the map stays unchanged, give the reason in the PR.

### Cold walk for explanation recertification

Use the [ICM System Map walk test](https://github.com/RinDig/icm-architect/blob/main/references/system-map.md#walk-test-this-form) for each affected question. At Phase 6A recertification cover Dashboard, Job Flow, Timeline, Locations, Coverage and Work Orders. A focused walk during a fix covers only the questions it checks.

1. Give a fresh reader the candidate revision and one product question, without chat history, file hints or a proposed answer. Start at [AGENTS.md](AGENTS.md). Within two more files, locate the rule and a focused check. Record the route and any wrong turn before following source links.
2. Verify the rule, caller and test against that revision. Explain who can see the answer, which time or revision applies, what happens on missing or conflicting evidence, which other screens change and one result that must stay independent.
3. Report the revision, route, citations, verdict and gaps per question. Record executed tests separately. If the route or a cited claim fails, repair the map and repeat with a fresh reader. Passing navigation alone cannot certify behavior.

## Two examples

- **Supervisor review rule.** Define which accepted exceptions need review and whether corrections follow the same rule. Trace the [save path](src/lib/canonical-logs/submit-canonical-log.ts#L577-L585). Compare [submission](src/lib/canonical-logs/evidence-rules.ts#L532-L540) and [correction](src/lib/operational-evidence/correct-evidence.ts#L110-L117). Check [rejected input](src/lib/canonical-logs/phase-3-exceptions.hermetic.test.ts#L164-L196) separately. Verify the supervisor flag and [employee View without a second Start](src/lib/timeline/records.hermetic.test.ts#L162-L201). A Dashboard priority alone cannot prove review is required.
- **Clock heading only.** Name the [card heading and accessible name](src/components/dashboard/clock-pair/clock-pair.tsx#L527-L538) and decide whether the [dialog](src/components/dashboard/clock-pair/clock-pair.tsx#L495-L510) changes too. Assert the intended element. A [substring check](src/components/dashboard/clock-pair/clock-pair.hermetic.test.tsx#L62-L66) can pass on another label. Leave priority, completion and history unchanged. Recheck the [existing reader citation](map/processes/record-attention.md) without creating a new card.

## Visual review

Use the signed-in **Run Calendar** as the visual reference when redesigning a Vssyl workspace. The product owner approved the presentation in [#128](https://github.com/ADTrauts/LTC-Manager/pull/128) on January 2, 2027. These captures show the same synthetic Harborview week at the [approved revision](https://github.com/ADTrauts/LTC-Manager/blob/b41de72a52b96323d2ca4441de2761475a58e2e5/src/components/operational-calendar/run-theme.ts). The small black N is a local developer tool. The sample dates, rooms and events belong only to the fixture.

| Open the reference | What to compare |
| --- | --- |
| [Desktop · 1440 × 900](docs/design/run-calendar/desktop.jpg) | Active navigation, one heading, grouped controls, a calm overview and useful detail beside it |
| [Tablet · 768 × 1024](docs/design/run-calendar/tablet.jpg) | Collapsed navigation, reachable filters, compact markers with a legend and the decision above the timeline |
| [Phone · 390 × 844](docs/design/run-calendar/phone.jpg) | Clear primary action, wrapped controls, stacked content and readable status text |

### Apply the design to another screen

- Start in the actual signed-in route. Keep the existing facility, department, role, mode, navigation and access checks. Build keeps its configuration tools and mode cues. Run keeps its operational controls. An approved reference governs presentation only.
- Put the work near the top. Use a single page title, nearby filters and one clear primary action where authorized. Follow Calendar’s light canvas, white surfaces, fine dividers, dark headings and restrained accents. Preserve accessible contrast, focus, mode colors and the meaning of each status.
- Keep the overview easy to scan. Show detail on selection. Give the main work the full width when there is no useful comparison. For example, a room list can show a selected room’s responsibilities without repeating the whole list in every row.
- Use [shared components](src/components/design-system/) and [tokens](src/lib/design-system/design-tokens.ts). Keep new styling scoped to the approved surface. Promote a repeated pattern through the shared system after checking its other consumers. Leave Calendar’s selectors, fixtures, feature flags and event logic with Calendar.
- Preserve verified data and permission boundaries. Keep empty, unavailable and restricted states distinct. Use labels or accessible descriptions alongside color. Check keyboard focus, touch targets, long names and duplicate room names. In the [Calendar implementation](https://github.com/ADTrauts/LTC-Manager/blob/b41de72a52b96323d2ca4441de2761475a58e2e5/src/components/operational-calendar/operational-calendar.tsx), two breakfasts can stay in the timeline without crowding the week.

### Show the result

For a redesign, open the supplied reference and the signed-in candidate at matching widths. Use synthetic data and the same role, mode, route, filters and selection for the before and after views. Compare a populated case, a quiet or empty case and the most demanding relevant case. Check that controls work, labels remain readable and content fits without unintended horizontal scrolling. Test reload after any approved save on an isolated database.

In the PR link the reference and candidate captures, name the revision and environment, and describe intentional differences or missing evidence. Keep real facility data and credentials out of captures. If a reference is missing or a screen could not be checked, say which one. Record automated results and the owner’s visual decision separately. Visual acceptance applies to the reviewed version. A merge, database change or release needs its own authorization.

## Review and handoff

Use the [PR template](.github/pull_request_template.md) or equivalent evidence in a custom PR body. A reviewer follows the cited owner to a caller and a test, checks what must stay unchanged and flags unsupported claims. Link existing guidance instead of copying rules. State what remains unverified and why. Keep merge, deployment and promotion decisions separate.

## Learn from a verified correction

Before fixing a defect, look for a prior example under the same decision. Start with the [system map](map/AGENTS.md), the owning test and its PR history. Use the same short description when it recurs. A different room, screen or wording can expose the same mistake.

1. **Reproduce it.** Record the expected result, the observed result and the exact condition that distinguished them. Use synthetic inputs. Keep a passing example alongside the failure. Label an unconfirmed report or preventive test as such.
2. **Keep one durable check.** Put a behavior fix and its regression in the owning code and suite. For a wrong turn, repair the existing route and repeat the [cold walk](#cold-walk-for-explanation-recertification). Check the required evidence and side effects even when the answer looks right. Leave safe implementation choices open.
3. **Try an unseen case.** For a repeat or a change to authority, timing or history, have an independent reviewer reserve a nearby variation before seeing the fix. Have them predict the outcome from the source, then run it. Record the first result, any repair, the rerun and what stayed unchanged in the PR. A skipped check remains unverified.
4. **On a repeat**, link the previous review and identify why its check missed this variant. Strengthen that check or its route. When the rule changes, replace the obsolete example with the approved one and preserve the decision in Git.

Keep these examples in development. A chat correction can prompt investigation. It cannot publish policy, change a schedule, establish authority or become saved operational evidence. Never copy transcripts, facility records or credentials into a lesson.

| Mistake to recognize | Where to start | What must survive |
| --- | --- | --- |
| A later save appears to explain an earlier status | [`keyPointReason`](src/lib/explanations/room-status.ts#L23-L45), [room caller](src/lib/dashboard/clock-detail.ts#L212-L222) and [three screens](src/lib/timeline/eligibility.hermetic.test.ts#L330-L361) | A supported answer at the observation and the employee’s action when only the reason is withheld. |
| A saved link outlives the viewer’s access | [`loadEvidenceRecordDetail`](src/lib/operational-evidence/log-book.ts#L136-L187), [saved page reader](src/lib/canonical-logs/load-run-log-record.ts#L105-L145) and [operator handover](src/lib/department-authority/cda06-handover.db.test.ts#L438-L484) | The authorized compliance reader keeps history without gaining correction rights. |
| The reader follows a scheduled Record instead of a Key Point | [Map routes](map/AGENTS.md#which-change-are-you-considering) and [cold walk](#cold-walk-for-explanation-recertification) | A new reader can distinguish both questions before opening source. |

The [independent explanation review](https://github.com/ADTrauts/LTC-Manager/pull/113) documents these examples. Trace the caller before generalizing from a helper. An expectation ID in a form does not establish the scope of the write. Add a row only if a recurring question cannot find its existing check.
