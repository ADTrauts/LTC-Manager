import {
  buildOperationalTimeContext,
  loadFacilityTimezone,
} from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";
import { loadPresenceCallOffs } from "@/lib/scheduling/load-presence-call-offs";

import { loadPublishedOperationWindow } from "./published-window";
import {
  enforceSnapshotSize,
  sanitizeOperationalSnapshot,
} from "./sanitize-snapshot";
import { staffingPath } from "./source-paths";
import type {
  BuildOperationalSnapshotInput,
  OperationalSnapshot,
} from "./types";

/** Only the authorized Department total crosses into a summary, never a name or reason. */
export function summarizeCallOffs(total: number): OperationalSnapshot["handoffs"] {
  if (total === 0) return [];
  return [{
    type: "call_down",
    location: "Staffing",
    summary: `${total} call-off${total === 1 ? "" : "s"} recorded today. Check current assignments.`,
    sourcePath: staffingPath(),
  }];
}

/** Both callers obtain a fresh server-side scope from resolveBriefScope. */
export async function buildOperationalSnapshot(
  input: BuildOperationalSnapshotInput,
  options?: { maxSnapshotChars?: number },
  readers = { loadFacilityTimezone, loadPresenceCallOffs, loadPublishedOperationWindow },
): Promise<OperationalSnapshot> {
  const { departmentId, departmentContext: department, facilityId } = input;
  if (!departmentId || !department || department === "ALL") {
    throw new Error("An authorized Department is required for an operational snapshot.");
  }
  const now = input.now ?? new Date();
  const facilityTimezone = await readers.loadFacilityTimezone(prisma, facilityId);
  const timeCtx = buildOperationalTimeContext({ now, facilityTimezone });
  const [callOffs, activeOperation] = await Promise.all([
    readers.loadPresenceCallOffs(facilityId, { departmentId, now }),
    input.includeOperation
      ? readers.loadPublishedOperationWindow({
          facilityId,
          departmentKey: department,
          now,
          timezone: facilityTimezone,
          serviceDate: timeCtx.facilityLocalDate,
        })
      : null,
  ]);

  // The old repair totals covered the entire Facility. No comparable Department
  // reader is established here. Other unmeasured signals must also stay unknown.
  const raw: OperationalSnapshot = {
    generatedAt: now.toISOString(),
    facilityLocalTime: `${timeCtx.facilityLocalDate} ${String(timeCtx.facilityLocal.hour).padStart(2, "0")}:${String(timeCtx.facilityLocal.minute).padStart(2, "0")}`,
    timezone: facilityTimezone,
    serviceDate: timeCtx.facilityLocalDate,
    activeDepartment: department,
    departmentId,
    activeOperation,
    readiness: null,
    priorityLocations: [],
    staffing: { gaps: null, thinCoverage: null, openCallDowns: callOffs.summary.total },
    issues: null,
    inspections: null,
    handoffs: summarizeCallOffs(callOffs.summary.total),
    allowedSourcePaths: [staffingPath()],
  };

  const sanitized = sanitizeOperationalSnapshot(raw);
  return enforceSnapshotSize(sanitized, options?.maxSnapshotChars ?? 12_000);
}

export type { OperationalSnapshot, BuildOperationalSnapshotInput };
