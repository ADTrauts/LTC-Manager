import type { OperationalSnapshot } from "@/lib/ai/operational-snapshot/types";
import type { OperationalSnapshotDiff } from "@/lib/ai/operational-snapshot/snapshot-diff-types";
import { isAllowedAppSourcePath } from "@/lib/ai/operational-snapshot/source-paths";

import type { ShiftTransitionResult } from "./types";

function urgencyForState(state: string): "attention" | "in_progress" | "monitor" {
  if (state === "needs_attention") return "attention";
  if (state === "in_progress") return "in_progress";
  return "monitor";
}

/** Deterministic shift transition summary from snapshot + optional diff. */
export function buildFallbackShiftTransition(input: {
  current: OperationalSnapshot;
  diff: OperationalSnapshotDiff;
  contextLabel: string;
}): ShiftTransitionResult {
  const { current, diff, contextLabel } = input;
  const baselineAvailable = diff.baselineAvailable;

  const paths = new Set(current.allowedSourcePaths);
  const carryForward = current.priorityLocations
    .filter((loc) => loc.state !== "ready" && isAllowedAppSourcePath(loc.sourcePath, paths))
    .slice(0, 5)
    .map((loc) => ({
      title: loc.name,
      reason: loc.primaryReason,
      sourcePath: loc.sourcePath,
      urgency: urgencyForState(loc.state),
    }));

  for (const h of current.handoffs) {
    if (carryForward.length >= 5) break;
    if (!isAllowedAppSourcePath(h.sourcePath, paths)) continue;
    carryForward.push({
      title: h.location,
      reason: h.summary,
      sourcePath: h.sourcePath,
      urgency: "monitor",
    });
  }

  // An explicit improvement is a change. Neither sample contains closure events.
  const changed = baselineAvailable
    ? diff.items.slice(0, 5).map(({ text, direction, sourcePath }) => ({ text, direction, sourcePath }))
    : [];
  const title = contextLabel;
  const summary = [
    carryForward.length > 0
      ? "Review the listed items with the next shift."
      : "Check the source records for work that may still be open.",
    baselineAvailable
      ? "A change in this list does not confirm completion."
      : "No comparison baseline was available for this window.",
  ].join(" ");

  return {
    title,
    summary,
    resolved: [],
    carryForward,
    changed,
    generatedAt: current.generatedAt,
    baselineAvailable,
  };
}
