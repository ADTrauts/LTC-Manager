---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# Can a brief say a staffing problem is resolved?

**No, if the only evidence is a missing handoff.** The [handoffs page](../../src/app/%28protected%29/staffing/handoffs/page.tsx#L43-L63) scopes its board and separately requests an optional summary with provider calls disabled for that render. [Shift transition](../../src/lib/ai/shift-transition/generate-shift-transition.ts#L149-L198) calls [`diffOperationalSnapshots`](../../src/lib/ai/operational-snapshot/diff-operational-snapshots.ts#L80). Its [handoff comparison](../../src/lib/ai/operational-snapshot/diff-operational-snapshots.ts#L239-L260) labels a disappearing handoff resolved. [The test](../../src/lib/ai/operational-snapshot/diff-operational-snapshots.test.ts#L131-L160) covers removal as an improvement. A seventh item can push another out of the first six without anyone filling a gap. Verify [actual Coverage](../objects/coverage.md).

**What went into it?** [`buildOperationalSnapshot`](../../src/lib/ai/operational-snapshot/build-operational-snapshot.ts#L46-L119) loads Facility call-offs, includes names and reasons, caps the list and supplies fixed zeros for some metrics. [Sanitization](../../src/lib/ai/operational-snapshot/sanitize-snapshot.ts#L30-L46) retains summary text. A zero here can mean unmeasured. Viewer-specific filtering of this input remains unverified.

**Before reuse.** [Morning Brief refresh](../../src/app/%28protected%29/dashboard/actions.ts#L45-L67) checks session, Manager role and flag. [`getOrGenerateMorningBrief`](../../src/lib/ai/morning-brief/generate-morning-brief.ts#L135-L207) can reuse a matching snapshot. Check [fallback and cache](../../src/lib/ai/morning-brief/provider-and-cache.test.ts#L167-L233) and [flag defaults](../../src/lib/feature-flags.ts#L15-L28). A cache hit cannot authorize disclosure. Recheck viewer, scope, freshness and completeness before any future use. See [explanation limits](../../CONTRIBUTING.md#what-a-future-assistant-may-explain). No deployment, provider transfer or cross-viewer safety is established by this trace.
