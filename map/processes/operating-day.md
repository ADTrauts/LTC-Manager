---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# What is running at midnight?

1. **Pick the day and window.** [`getFacilityServiceDate`](../../src/lib/operational-time/service-date.ts#L8-L31) derives a Facility day. [`resolveFacilityWindowInstants`](../../src/lib/operational-time/local-window.ts#L50-L76) resolves local boundaries including overnight spans. An overnight end can fall on the next day. [Run defaults to today](../../src/lib/runtime-location-state/prefetch.ts#L105-L117). Verify the caller supplies the intended day. The [overnight projection test](../../src/lib/operational-cycles/calendar-day.hermetic.test.ts#L654-L689) does not establish automatic carryover in Run. Check [time zones and daylight saving](../../src/lib/operational-time/operational-time.test.ts#L21-L78).
2. **Find the effective operation.** [Run prefetch](../../src/lib/runtime-location-state/prefetch.ts#L211-L287) loads [published versions](../../src/lib/operational-cycles/load-published-cycles.ts#L105-L188). [Room composition](../../src/lib/runtime-location-state/compose.ts#L182-L221) uses [`resolveOperationalCycle`](../../src/lib/operational-cycles/resolve-operational-cycle.ts#L203-L282) for weekday, place and time. The start counts and the end is excluded. Check [draft versus published and inherited Phase scope](../../src/lib/operational-cycles/cycle-applicability.hermetic.test.ts#L51-L132). Moving a draft in [Build](../../src/lib/operational-cycles/operating-rhythm-day-editor.hermetic.test.ts#L445-L501) leaves current Run unchanged.
3. **Check the Key Point.** A [forecast](../../src/lib/timeline/project-key-point.ts#L111-L155) cannot be completed. For an established expectation the [action](../../src/app/%28protected%29/staffing/cycles/actions.ts#L108-L118) calls [`completeKeyTimeDayExpectation`](../../src/lib/operational-cycles/key-time-day-actions.ts#L173-L268). Check [configured time, adjustment and actual](../../src/lib/operational-cycles/key-time-runtime.hermetic.test.ts#L163-L214) and [correction authority](../../src/lib/operational-cycles/key-time-runtime.hermetic.test.ts#L239-L278).

Trace [alternative hours](calendar-preview.md) separately. For a time-triggered change follow the [domain evaluator](attention-lifecycle.md). The clock alone records no completion.
