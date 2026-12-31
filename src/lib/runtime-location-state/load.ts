/**
 * Batch Runtime Location State loader.
 *
 * Projection chooses visible spaces. This loader composes operational truth.
 * It does not grant access or persist state.
 */

import { composeRuntimeLocationStates } from "./compose";
import { prefetchRuntimeLocationInputs } from "./prefetch";
import type {
  LoadRuntimeLocationStatesInput,
  RuntimeLocationPrefetchStats,
  RuntimeLocationState,
} from "./types";

export type LoadedRuntimeLocationStates = {
  states: RuntimeLocationState[];
  stats: RuntimeLocationPrefetchStats;
};

export async function loadRuntimeLocationStates(
  input: LoadRuntimeLocationStatesInput,
): Promise<LoadedRuntimeLocationStates> {
  return loadBatch(input, "required");
}

/** Dashboard and Locations can display service facts even without staffing. */
export async function loadDisplayLocationStates(
  input: LoadRuntimeLocationStatesInput,
): Promise<LoadedRuntimeLocationStates> {
  return loadBatch(input, "display");
}

async function loadBatch(
  input: LoadRuntimeLocationStatesInput,
  staffingPolicy: "required" | "display",
): Promise<LoadedRuntimeLocationStates> {
  const prefetched = await prefetchRuntimeLocationInputs(input, staffingPolicy);
  const states = composeRuntimeLocationStates(prefetched);
  if (prefetched.staffingReadFailed) {
    for (const state of states) {
      state.coverage = { availability: "unavailable", planLifecycle: null, slots: [] };
    }
  }
  return { states, stats: prefetched.stats };
}

export async function loadRuntimeLocationState(
  input: Omit<LoadRuntimeLocationStatesInput, "spaceRefs"> & {
    spaceRef: LoadRuntimeLocationStatesInput["spaceRefs"][number];
  },
): Promise<RuntimeLocationState | null> {
  const loaded = await loadRuntimeLocationStates({
    ...input,
    spaceRefs: [input.spaceRef],
  });
  return loaded.states[0] ?? null;
}
