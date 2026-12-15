import type { StatusTone } from "@/lib/design-system/status-styles";

import { isDashboardHrefAuthorized } from "./drill-down";
import type { DashboardViewer } from "./viewer/types";

export type AttentionSeverity = "act_now" | "due_soon" | "watch";

export type DashboardAttentionSource =
  | "location"
  | "coverage"
  | "records"
  | "maintenance"
  | "plant_pm"
  | "plant_request"
  | "menus"
  | "setup";

/** The single shape for "something needs a person". */
export type DashboardAttentionItem = {
  /** Stable: `${source}:${sourceId}`. */
  id: string;
  source: DashboardAttentionSource;
  severity: AttentionSeverity;
  departmentId: string;
  /** Unit or space id when location-bound. */
  locationId: string | null;
  title: string;
  detail: string | null;
  /** ISO instant; the facility timezone is applied at render. */
  dueAt: string | null;
  /** Owner page when the viewer may open it. Null keeps the aggregate and grants no navigation. */
  href: string | null;
};

export const ATTENTION_SEVERITY_RANK: Readonly<Record<AttentionSeverity, number>> = {
  act_now: 0,
  due_soon: 1,
  watch: 2,
};

/** Severity → design-system status tone. Cards never invent tones. */
export const ATTENTION_SEVERITY_TONE: Readonly<Record<AttentionSeverity, StatusTone>> = {
  act_now: "blocked",
  due_soon: "warning",
  watch: "neutral",
};

/** Severity, then due time (undated last), then title. */
export function compareAttentionItems(a: DashboardAttentionItem, b: DashboardAttentionItem): number {
  const severity = ATTENTION_SEVERITY_RANK[a.severity] - ATTENTION_SEVERITY_RANK[b.severity];
  if (severity !== 0) return severity;
  if (a.dueAt !== b.dueAt) {
    if (a.dueAt === null) return 1;
    if (b.dueAt === null) return -1;
    return a.dueAt < b.dueAt ? -1 : 1;
  }
  const title = a.title.localeCompare(b.title);
  return title !== 0 ? title : a.id.localeCompare(b.id);
}

/** A location roll-up already stands for the coverage gaps and Records at that location. */
const FOLDED_INTO_LOCATION: ReadonlySet<DashboardAttentionSource> = new Set(["coverage", "records"]);

function placeKey(item: DashboardAttentionItem): string | null {
  if (!item.locationId) return null;
  return `${item.departmentId}:${item.locationId}`;
}

/**
 * Merges mapper outputs. Repeated ids collapse. Coverage and Records at a
 * location fold into that location's row. The earliest known deadline of the
 * same department, location, and urgency stays on that one row.
 */
export function mergeAttentionItems(
  ...lists: readonly (readonly DashboardAttentionItem[])[]
): DashboardAttentionItem[] {
  const byId = new Map<string, DashboardAttentionItem>();
  for (const list of lists) {
    for (const item of list) {
      if (!byId.has(item.id)) byId.set(item.id, { ...item });
    }
  }
  const items = [...byId.values()];
  const locationByPlace = new Map<string, DashboardAttentionItem>();
  for (const item of items) {
    if (item.source !== "location") continue;
    const key = placeKey(item);
    if (key) locationByPlace.set(key, item);
  }
  const kept: DashboardAttentionItem[] = [];
  for (const item of items) {
    const key = placeKey(item);
    const location = key ? locationByPlace.get(key) : undefined;
    if (FOLDED_INTO_LOCATION.has(item.source) && location) {
      if (
        item.severity === location.severity &&
        item.dueAt &&
        (location.dueAt === null || item.dueAt < location.dueAt)
      ) {
        location.dueAt = item.dueAt;
      }
      continue;
    }
    kept.push(item);
  }
  return kept.sort(compareAttentionItems);
}

/** Keeps items for Departments in the viewer's scope whose link the viewer can open. */
export function scopeAttentionToViewer(
  viewer: Pick<DashboardViewer, "scopeDepartmentIds" | "role" | "session" | "routeFlags">,
  items: readonly DashboardAttentionItem[],
): DashboardAttentionItem[] {
  const inScope = new Set(viewer.scopeDepartmentIds);
  return items.filter((item) => {
    if (!inScope.has(item.departmentId)) return false;
    if (!item.href) return true;
    return isDashboardHrefAuthorized(viewer, item.href);
  });
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
