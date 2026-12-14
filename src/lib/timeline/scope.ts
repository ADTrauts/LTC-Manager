import type { TimelineAvailability, TimelineScope } from "./types";

/** Unavailable and unauthorized stay distinct from an evaluated day that has no facts. */
export function presentTimelineScope<T>(input: {
  availability: TimelineAvailability;
  entries: readonly T[];
}): TimelineScope<T> {
  return {
    availability: input.availability,
    entries: input.entries,
    isEmpty: input.availability === "evaluated" && input.entries.length === 0,
  };
}
