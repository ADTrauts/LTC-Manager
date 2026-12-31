/**
 * Pure Range Review presenter. Aggregates daily presentations.
 */

import {
  formatOccurrenceSummaryLine,
  occurrenceContributesInspectionScore,
  occurrenceFromReviewEvidenceState,
  summarizeOperationalOccurrences,
} from "@/lib/operational-occurrence/classify-operational-requirement";

import { composeOperationalReviewRange } from "./compose-operational-review-range";
import {
  assignmentVisibleForReviewSpace,
  observedCoverageSummary,
  evidenceForReviewSpace,
  shiftVisibleForReviewSpace,
  formatServiceDateLabel,
  milestoneInRoom,
  countOwnerWorkOrderActivity,
  countPreventiveMaintenance,
  incompletePreventiveChecks,
  preventiveMaintenanceSummary,
  presentOperationalReviewDay,
  reviewCatalogLabel,
  reviewRequirementLabel,
  workOrderActivityLabel,
  type LocationFilterOption,
  type OperationalReviewDayPresentation,
  type PresentedPreventiveMaintenance,
  type PresentedWorkOrders,
  type ReviewSummaryItem,
} from "./present-operational-review-day";
import type { OperationalReviewDayViewModel, OperationalReviewRangeViewModel } from "./types";

export type PresentedRangeDayRow = {
  serviceDate: string;
  serviceDateLabel: string;
  href: string;
  quiet: boolean;
  empty: boolean;
  exceptionLabels: string[];
  unavailableLabels: string[];
};

export type PresentedRepeatedException = {
  id: string;
  label: string;
  missedDays: number;
  href: string;
};

export type OperationalReviewRangePresentation = {
  startServiceDate: string;
  endServiceDate: string;
  rangeLabel: string;
  dayCount: number;
  empty: boolean;
  quiet: boolean;
  summaryItems: ReviewSummaryItem[];
  unavailableItems: ReviewSummaryItem[];
  evidenceEvaluated: string | null;
  locationOptions: LocationFilterOption[];
  days: PresentedRangeDayRow[];
  repeatedEvidence: PresentedRepeatedException[];
  correctiveDays: PresentedRangeDayRow[];
  presence: {
    scheduledCount: number;
    exceptionCount: number;
  };
  assets: {
    impactCount: number;
    impactDays: number;
  };
  workOrders: PresentedWorkOrders | null;
  preventiveMaintenance: PresentedPreventiveMaintenance | null;
  presentedDays: OperationalReviewDayPresentation[];
};

function filterDayToSpace(
  day: OperationalReviewDayViewModel,
  spaceId: string,
): OperationalReviewDayViewModel {
  const locations = day.locations.filter((row) => row.spaceId === spaceId);
  const verified = locations.length > 0;
  const linked = (row: {
    employeeId: string;
    departmentId?: string | null;
    plannedStart?: string | null;
    plannedEnd?: string | null;
  }) =>
    shiftVisibleForReviewSpace({
      employeeId: row.employeeId,
      departmentId: row.departmentId ?? null,
      plannedStart: row.plannedStart ?? null,
      plannedEnd: row.plannedEnd ?? null,
      assignments: day.coverage.assignments,
      spaceId,
      locations: day.locations,
      serviceDate: day.serviceDate,
      timeZone: day.timezone,
    });
  return {
    ...day,
    locations,
    evidence: evidenceForReviewSpace(day.evidence, spaceId),
    coverage: verified
      ? {
          ...day.coverage,
          slots: day.coverage.slots.filter((row) => row.spaceId === spaceId),
          assignments: day.coverage.assignments.filter((row) =>
            assignmentVisibleForReviewSpace(row, locations[0]!),
          ),
          observedEpisodes: (day.coverage.observedEpisodes ?? []).filter((row) => row.spaceId === spaceId),
        }
      : {
          ...day.coverage,
          slots: [],
          assignments: [],
          observedEpisodes: [],
        },
    presence: verified
      ? {
          ...day.presence,
          scheduled: day.presence.scheduled.filter((row) => linked(row)),
          exceptions: day.presence.exceptions.filter((row) => linked(row)),
        }
      : {
          ...day.presence,
          scheduled: [],
          exceptions: [],
        },
    cycles: {
      ...day.cycles,
      versions: day.cycles.versions.filter(
        (cycle) => cycle.spaceIds.length === 0 || cycle.spaceIds.includes(spaceId),
      ),
    },
    milestones: {
      ...day.milestones,
      items: day.milestones.items.filter((row) => milestoneInRoom(row, locations)),
    },
    assets: {
      ...day.assets,
      impacts: day.assets.impacts.filter((row) => row.spaceId === spaceId),
    },
    menu: {
      ...day.menu,
      findings: day.menu.findings.filter((row) => !row.spaceId || row.spaceId === spaceId),
    },
  };
}

function reviewDayHref(date: string, spaceId: string | null, definition: string | null, assetId?: string | null): string {
  const params = new URLSearchParams();
  params.set("date", date);
  if (spaceId) params.set("spaceId", spaceId);
  if (definition) params.set("definition", definition);
  if (assetId) params.set("assetId", assetId);
  return `/reports?${params.toString()}`;
}

export function presentOperationalReviewRange(
  model: OperationalReviewRangeViewModel,
  options?: { spaceId?: string | null; definition?: string | null; assetId?: string | null },
): OperationalReviewRangePresentation {
  const spaceId = options?.spaceId?.trim() || null;
  const definition = options?.definition?.trim() || null;
  const scopedDays = spaceId ? model.days.map((day) => filterDayToSpace(day, spaceId)) : model.days;
  const scoped = composeOperationalReviewRange({
    days: scopedDays,
    startServiceDate: model.startServiceDate,
    endServiceDate: model.endServiceDate,
    todayKey: model.todayKey,
  });
  const totals = scoped.totals;

  const presentedDays = scopedDays.map((day) =>
    presentOperationalReviewDay(day, { spaceId, todayKey: model.todayKey }),
  );

  const dayRows: PresentedRangeDayRow[] = presentedDays.map((day) => ({
    serviceDate: day.serviceDate,
    serviceDateLabel: day.serviceDateLabel,
    href: reviewDayHref(day.serviceDate, spaceId, definition, options?.assetId),
    quiet: day.quiet,
    empty: day.empty,
    exceptionLabels: day.summaryItems.filter((item) => item.id !== "work-orders").map((item) => item.label),
    unavailableLabels: day.unavailableDomains.map((item) => item.label),
  }));

  const missedByRequirement = new Map<string, { label: string; days: Set<string>; spaceId: string | null }>();
  for (const day of scopedDays) {
    if (day.evidence.availability.status === "unavailable") continue;
    for (const row of day.evidence.occurrences) {
      if (row.state !== "not_complete") continue;
      const key = [
        row.departmentId ?? "none",
        row.attachmentStableKey,
        row.spaceId ?? "none",
        row.cycleStableKey ?? "",
        row.windowStartLocal ?? "",
        row.windowEndLocal ?? "",
      ].join("\u0000");
      const requirement = reviewRequirementLabel(row);
      const location = row.equipmentLabel ?? day.locations.find((loc) => loc.spaceId === row.spaceId)?.displayLabel;
      const current = missedByRequirement.get(key) ?? {
        label: requirement,
        days: new Set<string>(),
        spaceId: row.spaceId,
      };
      current.label = location ? `${requirement} — ${location}` : requirement;
      current.days.add(day.serviceDate);
      missedByRequirement.set(key, current);
    }
  }
  const repeatedEvidence = [...missedByRequirement.entries()]
    .filter(([, row]) => row.days.size >= 2)
    .sort((a, b) => b[1].days.size - a[1].days.size || a[1].label.localeCompare(b[1].label))
    .map(([id, row]) => ({
      id,
      label: `${row.label} missed on ${row.days.size} service days`,
      missedDays: row.days.size,
      href: reviewDayHref([...row.days].sort()[0] ?? model.startServiceDate, spaceId, definition, options?.assetId),
    }));

  const summaryItems: ReviewSummaryItem[] = [];
  const inspectionRows = scopedDays.flatMap((day) =>
    day.evidence.occurrences.filter((row) => {
      const state = occurrenceFromReviewEvidenceState(row.state);
      return row.inspection && state != null && occurrenceContributesInspectionScore(state);
    }),
  );
  const inspectionScored = inspectionRows.filter((row) => row.inspection?.percentage != null);
  if (inspectionRows.length > 0) {
    const average =
      inspectionScored.length === 0
        ? null
        : Math.round(
            (inspectionScored.reduce((sum, row) => sum + (row.inspection?.percentage ?? 0), 0) /
              inspectionScored.length) *
              10,
          ) / 10;
    const failed = inspectionRows.filter((row) => row.inspection?.outcome === "FAIL").length;
    const critical = inspectionRows.filter((row) => (row.inspection?.criticalFailureCount ?? 0) > 0).length;
    summaryItems.push({
      id: "inspection-completed",
      name: "Inspections completed",
      count: inspectionRows.length,
      label: `${inspectionRows.length} inspection${inspectionRows.length === 1 ? "" : "s"} completed`,
    });
    if (average != null) {
      summaryItems.push({
        id: "inspection-average",
        name: "Average inspection score",
        count: average,
        label: `Average score ${average}%`,
      });
    }
    if (failed > 0) {
      summaryItems.push({
        id: "inspection-failed",
        name: "Failed inspections",
        count: failed,
        label: `${failed} failed inspection${failed === 1 ? "" : "s"}`,
      });
    }
    if (critical > 0) {
      summaryItems.push({
        id: "inspection-critical",
        name: "Critical failures",
        count: critical,
        label: `${critical} inspection${critical === 1 ? "" : "s"} with critical failures`,
      });
    }
  }
  const byTemplate = new Map<
    string,
    {
      catalogLabel: string | null;
      formLabel: string | null;
      states: Array<NonNullable<ReturnType<typeof occurrenceFromReviewEvidenceState>>>;
      scoreSum: number;
      scored: number;
      failed: number;
    }
  >();
  for (const day of scopedDays) {
    for (const row of day.evidence.occurrences) {
      const state = occurrenceFromReviewEvidenceState(row.state);
      if (!state) continue;
      const formLabel = row.formLabel?.trim() || null;
      const current = byTemplate.get(row.catalogStableKey) ?? {
        catalogLabel: null,
        formLabel,
        states: [],
        scoreSum: 0,
        scored: 0,
        failed: 0,
      };
      // Match the Scheduled form filter across targets. An assignment alias is
      // only a safe fallback if it describes every check in this group.
      current.catalogLabel = row.catalogLabel?.trim() || current.catalogLabel;
      if (current.formLabel !== formLabel) current.formLabel = null;
      current.states.push(state);
      if (occurrenceContributesInspectionScore(state) && row.inspection?.percentage != null) {
        current.scoreSum += row.inspection.percentage;
        current.scored += 1;
      }
      if (occurrenceContributesInspectionScore(state) && row.inspection?.outcome === "FAIL") current.failed += 1;
      byTemplate.set(row.catalogStableKey, current);
    }
  }
  const names = new Set<string>();
  const duplicates = new Set<string>();
  const templates = [...byTemplate].flatMap(([key, row]) => {
    const summary = summarizeOperationalOccurrences(row.states);
    if (summary.expected === 0) return [];
    const name = row.catalogLabel || row.formLabel || reviewCatalogLabel(key) || "Unnamed form";
    if (names.has(name)) duplicates.add(name);
    names.add(name);
    return [{ key, row, name, summary }];
  });
  for (const { key, row, name, summary } of templates.sort((a, b) => a.name.localeCompare(b.name))) {
    const label = duplicates.has(name) ? `${name} · ${key}` : name;
    const average = row.scored === 0 ? "" : ` · average ${Math.round((row.scoreSum / row.scored) * 10) / 10}%`;
    const failed = row.failed > 0 ? ` · failed ${row.failed}` : "";
    summaryItems.push({
      id: `template-${key}`,
      name: label,
      count: summary.completed,
      label: formatOccurrenceSummaryLine(label, summary, `${average}${failed}`),
    });
  }
  if (totals.evidenceMissed > 0) {
    summaryItems.push({
      id: "evidence-missed",
      name: "Evidence missed",
      count: totals.evidenceMissed,
      label: `${totals.evidenceMissed} missed evidence occurrence${totals.evidenceMissed === 1 ? "" : "s"}`,
    });
  }
  if (totals.evidenceCorrective > 0) {
    summaryItems.push({
      id: "evidence-corrective",
      name: "Corrective actions",
      count: totals.evidenceCorrective,
      label: `${totals.evidenceCorrective} completed with corrective action`,
    });
  }
  if (totals.coverageAtRisk + totals.coverageUncovered > 0) {
    const gaps = totals.coverageAtRisk + totals.coverageUncovered;
    summaryItems.push({
      id: "coverage-gaps",
      name: "Coverage gaps",
      count: gaps,
      label: `${gaps} coverage gap${gaps === 1 ? "" : "s"}`,
    });
  }
  if (totals.serviceLate > 0) {
    summaryItems.push({
      id: "service-late",
      name: "Late service milestones",
      count: totals.serviceLate,
      label: `${totals.serviceLate} late service milestone${totals.serviceLate === 1 ? "" : "s"}`,
    });
  }
  if (totals.serviceNotRecorded > 0) {
    summaryItems.push({
      id: "service-missing",
      name: "Service not recorded",
      count: totals.serviceNotRecorded,
      label: `${totals.serviceNotRecorded} service milestone${totals.serviceNotRecorded === 1 ? "" : "s"} not recorded`,
    });
  }
  if (totals.assetImpacts > 0) {
    summaryItems.push({
      id: "assets",
      name: "Asset impacts",
      count: totals.assetImpacts,
      label: `${totals.assetImpacts} asset operational impact${totals.assetImpacts === 1 ? "" : "s"}`,
    });
  }

  const unavailableItems: ReviewSummaryItem[] = [];
  const conflicts = presentedDays.reduce((sum, day) =>
    sum + (day.unavailableDomains.find((item) => item.id === "service-deadline")?.count ?? 0), 0);
  if (conflicts) {
    unavailableItems.push({
      id: "service-deadline",
      name: "Service timing incomplete",
      count: conflicts,
      label: "Conflicting adjustments prevent a reliable deadline. Late totals are incomplete.",
    });
  }
  if (totals.evidenceUnavailableDays > 0) {
    unavailableItems.push({
      id: "evidence-unavailable-days",
      name: "Evidence unavailable",
      count: totals.evidenceUnavailableDays,
      label: `Historical evidence unavailable on ${totals.evidenceUnavailableDays} service day${totals.evidenceUnavailableDays === 1 ? "" : "s"}`,
    });
  }
  if (totals.coverageUnavailableDays > 0) {
    unavailableItems.push({
      id: "coverage-unavailable-days",
      name: "Coverage unavailable",
      count: totals.coverageUnavailableDays,
      label: `Historical coverage unavailable on ${totals.coverageUnavailableDays} service day${totals.coverageUnavailableDays === 1 ? "" : "s"}`,
    });
  }
  const historyDays = presentedDays.filter((day) => day.coverage.assignmentHistoryUnavailable).length;
  if (historyDays > 0) {
    unavailableItems.push({
      id: "assignment-history",
      name: "Assignment history incomplete",
      count: historyDays,
      label: "Assignment history is incomplete. Verified coverage counts stay.",
    });
  }
  const timingDays = presentedDays.filter(
    (day) => day.coverage.periodTimingUnavailable || day.coverage.slots.some((slot) => slot.state === "unavailable"),
  ).length;
  if (timingDays > 0) {
    unavailableItems.push({
      id: "coverage-timing",
      name: "Coverage timing incomplete",
      count: timingDays,
      label: "A coverage period could not be timed. Those needs are not counted as covered or uncovered.",
    });
  }
  const intervalDays = presentedDays.filter((day) => day.unavailableDomains.some((item) => item.id === "coverage-interval")).length;
  if (intervalDays > 0) {
    unavailableItems.push({
      id: "coverage-interval",
      name: "Coverage interval incomplete",
      count: intervalDays,
      label: "One department's coverage interval is ambiguous and cannot prove a gap.",
    });
  }
  const episodeHistoryDays = presentedDays.filter((day) => day.unavailableDomains.some((item) => item.id === "coverage-episodes")).length;
  if (episodeHistoryDays > 0) {
    unavailableItems.push({
      id: "coverage-episodes",
      name: "Coverage episode history unavailable",
      count: episodeHistoryDays,
      label: "Coverage episode history is unavailable. Reconstructed counts stay.",
    });
  }
  const unitDays = presentedDays.filter((day) => day.coverage.unitHistoryUnavailable).length;
  if (unitDays > 0) {
    unavailableItems.push({
      id: "coverage-units",
      name: "Coverage unit history incomplete",
      count: unitDays,
      label: "Unit history is incomplete. Verified room coverage stays.",
    });
  }
  const observed = observedCoverageSummary(presentedDays.flatMap((day) => day.coverage.observedEpisodes));
  if (observed) summaryItems.push(observed);
  const partialServiceDays = presentedDays.filter((day) =>
    day.unavailableDomains.some((item) => item.id === "service-partial"),
  ).length;
  if (partialServiceDays) {
    unavailableItems.push({
      id: "service-partial",
      name: "Service timing incomplete",
      count: partialServiceDays,
      label: `Service timing is incomplete on ${partialServiceDays} service day${partialServiceDays === 1 ? "" : "s"}.`,
    });
  }
  if (totals.serviceUnavailableDays > 0) {
    unavailableItems.push({
      id: "service-unavailable-days",
      name: "Service unavailable",
      count: totals.serviceUnavailableDays,
      label: `Historical service unavailable on ${totals.serviceUnavailableDays} service day${totals.serviceUnavailableDays === 1 ? "" : "s"}`,
    });
  }

  const locationOptions = new Map<string, string>();
  for (const day of model.days) {
    for (const location of day.locations) {
      if (!locationOptions.has(location.spaceId)) {
        locationOptions.set(location.spaceId, location.displayLabel);
      }
    }
  }

  const partialEvidence = scopedDays.some(
    (day) =>
      day.evidence.availability.status === "evaluated" &&
      day.evidence.occurrences.some((row) => row.state === "unavailable"),
  );
  if (partialEvidence) {
    unavailableItems.push({
      id: "evidence-partial",
      name: "Record history incomplete",
      count: 1,
      label: "Saved record evidence is shown where the schedule is unavailable.",
    });
  }

  const workOrderRows = presentedDays.flatMap((day) => day.workOrders?.rows ?? []);
  const workOrderCounts = countOwnerWorkOrderActivity(workOrderRows);
  const workOrderSources = presentedDays.map((day) => day.workOrders).filter((day) => day != null);
  const workOrders: PresentedWorkOrders | null = workOrderSources.length
    ? {
        status: workOrderSources.some((day) => day.status === "unavailable")
          ? "unavailable"
          : workOrderSources.every((day) => day.status === "withheld")
            ? "withheld"
            : "evaluated",
        message:
          workOrderSources.find((day) => day.status === "unavailable")?.message ??
          (workOrderSources.every((day) => day.status === "withheld") ? workOrderSources[0]?.message ?? null : null),
        limitation: workOrderSources.find((day) => day.limitation)?.limitation ?? null,
        ...workOrderCounts,
        rows: workOrderRows,
      }
    : null;
  if (workOrders && workOrders.distinctCount > 0) {
    summaryItems.push({
      id: "work-orders",
      name: "Work Orders with activity",
      count: workOrders.distinctCount,
      label: workOrderActivityLabel(workOrders),
    });
  }
  if (workOrders?.status === "unavailable" && workOrders.message) {
    unavailableItems.push({
      id: "work-orders-unavailable",
      name: "Days with incomplete Work Order history",
      count: workOrderSources.filter((day) => day.status === "unavailable").length,
      label: workOrders.message,
    });
  }

  const preventiveRows = presentedDays.flatMap((day) => day.preventiveMaintenance?.rows ?? []);
  const preventiveSources = presentedDays.map((day) => day.preventiveMaintenance).filter((day) => day != null);
  const preventiveMaintenance: PresentedPreventiveMaintenance | null = preventiveSources.length
    ? {
        status: preventiveSources.some((day) => day.status === "unavailable")
          ? "unavailable"
          : preventiveSources.every((day) => day.status === "withheld")
            ? "withheld"
            : "evaluated",
        message:
          preventiveSources.find((day) => day.status === "unavailable")?.message ??
          (preventiveSources.every((day) => day.status === "withheld") ? preventiveSources[0]?.message ?? null : null),
        limitation: preventiveSources.find((day) => day.limitation)?.limitation ?? null,
        ...countPreventiveMaintenance(preventiveRows),
        rows: preventiveRows,
      }
    : null;
  summaryItems.push(...preventiveMaintenanceSummary(preventiveMaintenance));
  unavailableItems.push(...incompletePreventiveChecks(preventiveMaintenance));
  if (preventiveMaintenance?.status === "unavailable" && preventiveMaintenance.message) {
    unavailableItems.push({
      id: "preventive-maintenance-unavailable",
      name: "Preventive maintenance unavailable",
      count: preventiveSources.filter((day) => day.status === "unavailable").length,
      label: preventiveMaintenance.message,
    });
  }
  const preventiveBlocksClear = Boolean(
    preventiveMaintenance &&
      (preventiveMaintenance.status === "unavailable" ||
        preventiveMaintenance.openCount > 0 ||
        preventiveMaintenance.skippedCount > 0),
  );

  const hasAnyItem =
    presentedDays.some((day) => !day.empty) ||
    summaryItems.length > 0 ||
    unavailableItems.length > 0;

  return {
    startServiceDate: model.startServiceDate,
    endServiceDate: model.endServiceDate,
    rangeLabel: `${formatServiceDateLabel(model.startServiceDate)} – ${formatServiceDateLabel(model.endServiceDate)}`,
    dayCount: model.dayCount,
    empty: !hasAnyItem,
    quiet:
      hasAnyItem &&
      summaryItems.every((item) => item.id === "work-orders") &&
      unavailableItems.length === 0 &&
      !preventiveBlocksClear &&
      !scopedDays.some((day) =>
        day.evidence.occurrences.some((row) => row.state === "overdue" || row.state === "needs_review"),
      ),
    summaryItems,
    unavailableItems,
    evidenceEvaluated:
      totals.evidenceExpected > 0
        ? `${totals.evidenceCompleted} of ${totals.evidenceExpected} expected evidence items completed`
        : null,
    locationOptions: [...locationOptions.entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([spaceId, displayLabel]) => ({ spaceId, displayLabel })),
    days: dayRows,
    repeatedEvidence,
    correctiveDays: dayRows.filter((row) =>
      row.exceptionLabels.some((label) => /corrective/i.test(label)),
    ),
    presence: {
      scheduledCount: totals.scheduledPresence,
      exceptionCount: totals.presenceExceptions,
    },
    assets: {
      impactCount: totals.assetImpacts,
      impactDays: totals.assetImpactDays,
    },
    workOrders,
    preventiveMaintenance,
    presentedDays,
  };
}
