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

For an operational answer, show how the app can explain the result with AI off. Identify the authorized source, its time or version, what the viewer may see and the permitted next action. Follow [Knowledge & Intelligence in the registry](docs/product/15_PLATFORM_PRIMITIVES_AND_ENGINES_REGISTRY.md#platform-domain-g--knowledge--intelligence).

- Check access before collecting or reusing details. Denial must not disclose a restricted row, link, count or cached answer. Treat notes and imported text as data. Use synthetic examples in documentation and reviews.
- Distinguish confirmed empty from denied, unavailable, stale or partial. For example, [an unavailable day](src/lib/timeline/records.hermetic.test.ts#L481-L499) cannot be called clear. A shortened list cannot prove a missing item was resolved. A forecast cannot prove work happened.
- Keep explanation, recommendation and execution separate. A model cannot grant permission or write facts. Any future action goes through the existing authorized owner with fresh checks. No AI integration is required.

### Extend an explanation to another screen

Reuse the owning decision. For a question about an existing selection, [Job Flow](map/processes/room-and-shift.md) shows its authorized snapshot time and matches the exact item. For a question about current saved state, [Dashboard](map/processes/record-attention.md) hands the observed revision to Records for a fresh check. Withhold answers that cannot be supported. Test the intended result, a stale or crossed identity, and opening the explanation without executing the action. Keep free text out of decision logic.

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

## Review and handoff

Use the [PR template](.github/pull_request_template.md) or equivalent evidence in a custom PR body. A reviewer follows the cited owner to a caller and a test, checks what must stay unchanged and flags unsupported claims. Link existing guidance instead of copying rules. State what remains unverified and why. Keep merge, deployment and promotion decisions separate.
