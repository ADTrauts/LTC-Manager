import { formatClock12 } from "@/lib/operational-cycles/day-expectation";
import { parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";
import { deriveRuntimeExceptions } from "@/lib/runtime-location-state/exceptions";
import type { RuntimeLocationState, RuntimeMilestoneItem } from "@/lib/runtime-location-state";

import type { DashboardAttentionItem } from "./attention";
import type { ClockIconName } from "./clock-overview";
import type { CardResult, DashboardCardLine, DashboardReadyModel } from "./cards/types";

export type ClockAttentionTone = "org" | "sand" | "cool";

export type ClockAttentionItem = {
  id: string;
  title: string;
  detail: string | null;
  note: string | null;
  tone: ClockAttentionTone;
  icon: ClockIconName;
  href: string | null;
};

export type ClockAttentionView = {
  state: "ready" | "quiet" | "unavailable" | "not_configured";
  message: string | null;
  total: number;
  items: ClockAttentionItem[];
  warnings: ClockAttentionItem[];
};

function appearance(item: DashboardAttentionItem): { tone: ClockAttentionTone; icon: ClockIconName } {
  if (item.source === "menus") return { tone: "cool", icon: "food" };
  if (item.severity === "act_now") return { tone: "org", icon: "alert" };
  if (item.source === "records") return { tone: "cool", icon: "clipboard" };
  if (item.source === "coverage") return { tone: "sand", icon: "users" };
  if (item.source === "maintenance" || item.source === "plant_pm" || item.source === "plant_request") {
    return { tone: "sand", icon: "maintenance" };
  }
  if (item.source === "setup") return { tone: "cool", icon: "layers" };
  return { tone: "sand", icon: "help" };
}

function warningLine(line: DashboardCardLine): boolean {
  return line.id.includes("incomplete");
}

function lengthLabel(minutes: number): string {
  const n = Math.max(0, Math.round(minutes));
  const hours = Math.floor(n / 60);
  const rest = n % 60;
  return [hours ? `${hours}h` : "", rest ? `${rest}m` : ""].filter(Boolean).join(" ") || "<1m";
}

type TimingContext = { now: Date; timeZone: string; states?: readonly RuntimeLocationState[] };

/**
 * A note only from the deadline that belongs to the displayed issue.
 * A same-room milestone is not that issue. An unmatched or ambiguous time stays blank.
 */
function timingNote(item: DashboardAttentionItem, context: TimingContext | undefined): string | null {
  // The window end still orders this row. A watch flag is not an overdue employee task.
  if (!context || (item.source === "records" && item.severity === "watch")) return null;
  if (item.detail && /Overdue|Due ·|past plan|Revised to/.test(item.detail)) return null;
  const deadline = verifiedDeadline(item, context);
  if (!deadline) return null;
  if (deadline.kind === "revised") {
    const clock = formatClock12(deadline.local);
    return clock ? `Revised to ${clock}` : null;
  }
  const minutes = Math.round((context.now.getTime() - deadline.at.getTime()) / 60_000);
  if (minutes > 0) return `${lengthLabel(minutes)} past plan`;
  return null;
}

function verifiedDeadline(
  item: DashboardAttentionItem,
  context: TimingContext,
): { kind: "instant"; at: Date } | { kind: "revised"; local: string } | null {
  if (item.source === "location" && item.locationId) {
    const state = context.states?.find(
      (row) => row.identity.location.spaceId === item.locationId && row.identity.location.departmentId === item.departmentId,
    );
    if (state) return deadlineForDisplayedIssue(state, context.timeZone);
  }
  return asInstant(item.dueAt);
}

function deadlineForDisplayedIssue(
  state: RuntimeLocationState,
  timeZone: string,
): { kind: "instant"; at: Date } | { kind: "revised"; local: string } | null {
  const displayed = deriveRuntimeExceptions(state)[0];
  if (!displayed) return null;
  if (displayed.source === "evidence") {
    const overdue = state.evidence.items.filter((row) => row.productState === "OVERDUE");
    if (overdue.length !== 1) return null;
    return asInstant(overdue[0]?.window.endsAt);
  }
  if (displayed.source === "milestone" && displayed.state === "overdue") {
    const overdue = state.milestones.items.filter((row) => row.canonical && row.statusKey === "overdue");
    if (overdue.length !== 1) return null;
    return milestoneDeadline(overdue[0]!, state, timeZone);
  }
  return null;
}

function milestoneDeadline(
  milestone: RuntimeMilestoneItem,
  state: RuntimeLocationState,
  timeZone: string,
): { kind: "instant"; at: Date } | { kind: "revised"; local: string } | null {
  const occurrence = milestone.occurrence;
  const serviceDate = state.asOf?.operationalDateKey;
  if (occurrence) {
    if (occurrence.departmentId !== state.identity.location.departmentId) return null;
    if (serviceDate && occurrence.serviceDate !== serviceDate) return null;
  }
  if (milestone.timing.adjusted && milestone.timing.adjusted !== milestone.timing.configured && !milestone.timing.actual) {
    return { kind: "revised", local: milestone.timing.adjusted };
  }
  const match = /^(\d{1,2}):(\d{2})/.exec(milestone.timing.expectedToday?.trim() ?? "");
  if (!match || !serviceDate) return null;
  const due = parseFacilityLocalScheduledStartOnDate(
    `${match[1]!.padStart(2, "0")}:${match[2]}`,
    serviceDate,
    timeZone,
  );
  return due ? { kind: "instant", at: due } : null;
}

function asInstant(value: Date | string | null | undefined): { kind: "instant"; at: Date } | null {
  if (!value) return null;
  const at = value instanceof Date ? value : new Date(value);
  return Number.isNaN(at.getTime()) ? null : { kind: "instant", at };
}

export function presentClockAttention(
  result: CardResult<DashboardReadyModel> | { state: "unavailable"; reason?: "error" | "timeout" },
  context?: { now: Date; timeZone: string; states?: readonly RuntimeLocationState[] },
): ClockAttentionView {
  if (result.state === "unavailable") {
    return { state: "unavailable", message: "This card could not be loaded.", total: 0, items: [], warnings: [] };
  }
  if (result.state === "not_configured") {
    return { state: "not_configured", message: result.reason.message, total: 0, items: [], warnings: [] };
  }
  if (result.state === "quiet") {
    return { state: "quiet", message: result.message, total: 0, items: [], warnings: [] };
  }
  const warnings = result.model.lines.filter(warningLine).map((line) => ({
    id: line.id,
    title: line.title,
    detail: line.detail,
    note: null,
    tone: "sand" as const,
    icon: "info" as const,
    href: null,
  }));
  const items = result.attention.map((item) => {
    const look = appearance(item);
    return {
      id: item.id,
      title: item.title,
      detail: item.detail,
      note: timingNote(item, context),
      tone: look.tone,
      icon: look.icon,
      href: item.href,
    };
  });
  return { state: "ready", message: null, total: items.length, items, warnings };
}
