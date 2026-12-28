import type { RuntimeLocationState } from "@/lib/runtime-location-state";

/**
 * Run on assigned rooms only, before the Record, Key Point and clock readers
 * discard repeated keys. Agreement on the source matters even if one copy
 * would have been filtered out of the action list (for example NEEDS_SETUP).
 */
export function checkJobFlowCopies(
  states: readonly RuntimeLocationState[],
  day: string | null,
  includeRecords: boolean,
) {
  const first = new Map<string, { spaceId: string; facts: readonly unknown[] }>();
  const disputed = new Set<string>();
  const rooms = new Set<string>();
  function check(key: string, state: RuntimeLocationState, fields: readonly unknown[]) {
    const { spaceId, departmentId } = state.identity.location;
    const facts = [departmentId, state.asOf?.operationalDateKey, state.asOf?.timezone, ...fields];
    const prior = first.get(key);
    if (!prior) first.set(key, { spaceId, facts });
    else if (prior.spaceId !== spaceId || facts.some((value, i) => value !== prior.facts[i])) {
      rooms.add(prior.spaceId);
      rooms.add(spaceId);
      disputed.add(key);
    }
  }

  for (const state of states) {
    const date = state.asOf?.operationalDateKey;
    if (day && date && date !== day) continue;
    if (includeRecords) {
      for (const row of state.evidence.items) {
        check(`record:${row.requirementKey}`, state, [
          row.attachmentId, row.catalogStableKey, row.cycleStableKey, row.displayName, row.productState,
          row.recordId, row.href, row.needsSupervisorReview, row.window.start, row.window.end,
          row.window.startsAt?.getTime(), row.window.endsAt?.getTime(),
        ]);
      }
    }
    for (const row of state.milestones.items) {
      const occurrence = row.occurrence;
      if (!occurrence || occurrence.departmentId !== state.identity.location.departmentId ||
          (day && occurrence.serviceDate !== day) || (date && occurrence.serviceDate !== date)) continue;
      const timing = row.timing;
      // The clock uses occurrenceKey and the action derives its key from day and expectation.
      check(`expectation:${occurrence.serviceDate}:${occurrence.expectationId}`, state, [occurrence.occurrenceKey]);
      check(`point:${occurrence.occurrenceKey}`, state, [
        occurrence.serviceDate, occurrence.expectationId, occurrence.cycleId, occurrence.cycleVersion,
        occurrence.keyTimeGroupId, row.kind, row.label, row.cycleStableKey, row.statusKey, row.canonical,
        row.acceptsCompletion, timing.configured, timing.expectedToday, timing.adjusted,
        timing.adjustedAt?.getTime(), timing.actual, timing.recordedAt?.getTime(),
      ]);
    }
  }

  // A disputed owner cannot return through the room's next-event fallback.
  const verified = !rooms.size ? states : states.map(state => {
    if (!rooms.has(state.identity.location.spaceId)) return state;
    return {
      ...state,
      next: null,
      evidence: includeRecords ? {
        ...state.evidence,
        items: state.evidence.items.filter(row => !disputed.has(`record:${row.requirementKey}`)),
      } : state.evidence,
      milestones: {
        ...state.milestones,
        items: state.milestones.items.filter(({ occurrence }) => !occurrence ||
          (!disputed.has(`point:${occurrence.occurrenceKey}`) &&
           !disputed.has(`expectation:${occurrence.serviceDate}:${occurrence.expectationId}`))),
      },
    };
  });
  return { states: verified, rooms };
}
