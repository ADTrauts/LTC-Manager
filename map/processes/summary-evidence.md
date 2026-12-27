---
status: verified
verified_on: 2026-12-26
revision: 2900356a42019fec2f301d7adbaffc0e554a5872
---

# Can a brief say a staffing problem is resolved?

**A missing handoff cannot prove completion.** In the [truncation test, a seventh item displaces the sixth](../../src/lib/ai/operational-snapshot/diff-operational-snapshots.test.ts#L185-L208). [`diffOperationalSnapshots`](../../src/lib/ai/operational-snapshot/diff-operational-snapshots.ts#L218-L249) reports newly listed handoffs. Lower counts and explicit changes in readiness are observations. [The summary](../../src/lib/ai/shift-transition/fallback.ts#L42-L66) leaves resolutions empty. Check [actual Coverage](../objects/coverage.md) before saying a gap was filled.

**Whose evidence?** The [handoffs page](../../src/app/%28protected%29/staffing/handoffs/page.tsx#L35-L61) builds its regular board separately. The optional summary, [shift refresh](../../src/app/%28protected%29/today/handoffs/actions.ts#L17-L38) and [Morning Brief refresh](../../src/app/%28protected%29/dashboard/actions.ts#L43-L64) [check the active Department](../../src/lib/ai/operational-snapshot/brief-scope.ts#L13-L46) for management access and a full, reachable call-offs card. [The snapshot](../../src/lib/ai/operational-snapshot/build-operational-snapshot.ts#L31-L77) emits at most one call-off row for the Department total, without employee names or reasons. A measured zero is distinct from unavailable signals. [Morning Brief](../../src/lib/ai/morning-brief/generate-morning-brief.ts#L143-L165) uses a limited summary before cache or generation when measurements are missing. [Check scope and totals](../../src/lib/ai/operational-snapshot/brief-scope.hermetic.test.ts#L17-L73).

**Can a cached claim come back?** [Shift comparison](../../src/lib/ai/shift-transition/generate-shift-transition.ts#L170-L203) requires a recent, unexpired observation for the same Facility, Department, local day and time zone. [Cache reuse](../../src/lib/ai/shift-transition/generate-shift-transition.ts#L242-L284) and [provider output](../../src/lib/ai/shift-transition/validate-response.ts#L6-L29) can only select a current highlight. The server supplies the wording and links. See [rejected claims](../../src/lib/ai/shift-transition/generate-and-cache.test.ts#L396-L465), [flag defaults](../../src/lib/feature-flags.ts#L15-L28) and [explanation limits](../../CONTRIBUTING.md#what-a-future-assistant-may-explain). This trace establishes no live activation.
