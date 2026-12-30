import { spaceHref } from "@/lib/dashboard/runtime/from-runtime-state";
import type { RecordEngineMode } from "@/lib/canonical-logs/record-engine-rollout";
import type { RunLogRequirementView } from "@/lib/canonical-logs/run-presentation";
import type { LogRequirementProductState } from "@/lib/logs-architecture/types";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";
import { projectRecordRequirement } from "@/lib/timeline";

import type { AttentionSeverity, DashboardAttentionItem } from "../attention";

export function recordSeverity(
  productState: LogRequirementProductState,
  needsSupervisorReview: boolean,
): AttentionSeverity | null {
  if (productState === "OVERDUE") return "act_now";
  if (productState === "DUE") return "due_soon";
  if (productState === "COMPLETED_WITH_EXCEPTION" || needsSupervisorReview) return "watch";
  return null;
}

function deadlineIso(value: Date | null | undefined): string | null {
  if (!value || Number.isNaN(value.getTime())) return null;
  return value.toISOString();
}

function rememberDeadline(item: DashboardAttentionItem, dueAt: string | null) {
  if (!item.dueAt && dueAt) item.dueAt = dueAt;
}

/** Location evidence first; the same owner key keeps one row and the known deadline. Legacy Records produce nothing. */
export function attentionFromRecords(input: {
  departmentId: string;
  engine: RecordEngineMode;
  states: readonly RuntimeLocationState[];
  requirements: readonly RunLogRequirementView[];
}): DashboardAttentionItem[] {
  if (input.engine !== "CANONICAL") return [];
  const items: DashboardAttentionItem[] = [];
  const byKey = new Map<string, DashboardAttentionItem>();

  for (const state of input.states) {
    const { spaceId, unitId, departmentId } = state.identity.location;
    if (departmentId !== input.departmentId) continue;
    for (const evidence of state.evidence.items) {
      const entry = projectRecordRequirement({
        requirementKey: evidence.requirementKey,
        productState: evidence.productState,
        needsSupervisorReview: evidence.needsSupervisorReview,
        serviceDate: state.asOf?.operationalDateKey ?? "",
        departmentId,
        placeId: spaceId,
        attachmentId: evidence.attachmentId,
        recordId: evidence.recordId,
        label: evidence.displayName,
        windowStartLocal: evidence.window.start,
        windowEndLocal: evidence.window.end,
        windowStartsAt: evidence.window.startsAt ?? null,
        windowEndsAt: evidence.window.endsAt ?? null,
      });
      const dueAt = deadlineIso(entry.timing.effectiveInstant);
      const existing = byKey.get(entry.identity.occurrenceKey);
      if (existing) {
        rememberDeadline(existing, dueAt);
        continue;
      }
      const severity = recordSeverity(evidence.productState, evidence.needsSupervisorReview);
      if (!severity) continue;
      const item: DashboardAttentionItem = {
        id: `records:${entry.identity.occurrenceKey}`,
        source: "records",
        severity,
        departmentId,
        locationId: spaceId,
        title: evidence.displayName,
        detail: state.identity.displayName,
        dueAt,
        href: evidence.href ?? (unitId ? spaceHref(unitId, spaceId, "evidence") : "/staffing/log-book"),
      };
      byKey.set(entry.identity.occurrenceKey, item);
      items.push(item);
    }
  }

  for (const requirement of input.requirements) {
    if (requirement.departmentId !== input.departmentId) continue;
    const endsAt = requirement.windowEndsAt ? new Date(requirement.windowEndsAt) : null;
    const entry = projectRecordRequirement({
      requirementKey: requirement.requirementKey,
      productState: requirement.productState,
      needsSupervisorReview: requirement.needsSupervisorReview,
      serviceDate: requirement.operationalDateKey ?? "",
      departmentId: requirement.departmentId,
      placeId: null,
      attachmentId: requirement.attachmentId,
      recordId: requirement.recordId,
      label: requirement.displayName,
      windowStartLocal: requirement.windowStartLocal,
      windowEndLocal: requirement.windowEndLocal,
      windowEndsAt: endsAt,
    });
    const dueAt = deadlineIso(entry.timing.effectiveInstant);
    const existing = byKey.get(entry.identity.occurrenceKey);
    if (existing) {
      rememberDeadline(existing, dueAt);
      continue;
    }
    const severity = recordSeverity(requirement.productState, entry.reviewRequired);
    if (!severity) continue;
    const item: DashboardAttentionItem = {
      id: `records:${entry.identity.occurrenceKey}`,
      source: "records",
      severity,
      departmentId: requirement.departmentId,
      locationId: null,
      title: requirement.displayName,
      detail: requirement.targetLabel,
      dueAt,
      href: requirement.openHref ?? requirement.viewRecordHref ?? "/staffing/log-book",
    };
    byKey.set(entry.identity.occurrenceKey, item);
    items.push(item);
  }
  return items;
}
