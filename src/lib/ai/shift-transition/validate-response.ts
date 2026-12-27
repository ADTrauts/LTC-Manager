import { z } from "zod";

import { AiInvalidResponseError } from "@/lib/ai/errors";
import type { ShiftTransitionResult } from "./types";

const selection = z.object({ focus: z.number().int().nonnegative().nullable() }).strict();

/** The provider can highlight one observation. The server owns every word and link. */
export function shiftFocusOptions(facts: ShiftTransitionResult): string[] {
  return [
    ...facts.carryForward.map((row) => `${row.title} — ${row.reason}`),
    ...facts.changed.map((row) => row.text),
  ];
}

export function validateShiftTransitionResponse(
  payload: unknown,
  facts: ShiftTransitionResult,
): ShiftTransitionResult {
  const parsed = selection.safeParse(payload);
  if (!parsed.success) {
    throw new AiInvalidResponseError("Expected a shift focus selection.");
  }
  const { focus } = parsed.data;
  if (focus == null) return { ...facts, focus };
  const item = shiftFocusOptions(facts)[focus];
  if (!item) throw new AiInvalidResponseError("Unknown shift observation.");
  return { ...facts, focus, summary: `${item} ${facts.summary}` };
}
