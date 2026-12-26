---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# A quiet room, employee Next and supervisor Shift now

**Is the room Ready?** [Locations](../../src/app/%28protected%29/units/page.tsx#L51-L99) loads [Runtime Location State](../../src/lib/runtime-location-state/load.ts#L21-L40). [`composeRuntimeLocationStates`](../../src/lib/runtime-location-state/compose.ts#L734-L884) leaves the [readiness field deferred](../../src/lib/runtime-location-state/types.ts#L333-L338). [`deriveRuntimeLocationAnswers`](../../src/lib/runtime-location-state/answers.ts#L100-L208) computes pace separately. Ready can look [quiet](../../src/lib/locations/exception-first/from-runtime-state.ts#L69-L82). Check active operation, due work and problems including late completions. Idle or unprogrammed alone proves nothing about completion. Test [pace](../../src/lib/runtime-location-state/answers.hermetic.test.ts#L146-L228).

**Who acts next?** The [employee page](../../src/app/%28protected%29/unit/[unitId]/employee-runtime-page.tsx#L63-L87) loads [authorized assigned spaces](../../src/lib/employee-runtime-flow/load-flow.ts#L109-L183). [`resolveEmployeeNextAction` and `resolveRoomNextAction`](../../src/lib/employee-runtime-flow/next-action.ts#L22-L205) rank actionable Records, repairs and Key Points. Check [a quiet sibling room](../../src/lib/employee-runtime-flow/job-flow-scope.hermetic.test.ts#L179-L241) and [late work leaving execution while review persists](../../src/lib/employee-runtime-flow/timeline-execution.hermetic.test.ts#L226-L260).

**Why a different first item?** [Shift now](../../src/lib/dashboard/cards/load.ts#L231-L244) uses [Department or Team facts](../../src/lib/dashboard/facts.ts#L190-L257). [`presentShiftNow`](../../src/lib/dashboard/cards/present.ts#L238-L262) summarizes risk and the first incomplete tracked group for the [clock](../../src/components/dashboard/clock-pair/clock-slots.tsx#L137-L202). Check [unavailable versus quiet](../../src/lib/dashboard/supervisor-shift-now.hermetic.test.ts#L43-L72) and [presentation](../../src/lib/dashboard/cards/present.hermetic.test.ts#L127-L178). Changing supervisor ordering leaves personal actions, saved evidence and [Assignment coverage](../objects/coverage.md) intact.
