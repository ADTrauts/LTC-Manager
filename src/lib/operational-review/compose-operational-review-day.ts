/**
 * Pure historical Review composer.
 * historical expectations + historical actuals → OperationalReviewDayViewModel
 * No Prisma. No RLS. No dashboard / readiness / Work scoring.
 */

import {
  projectLogExpectationHistory,
  type LogExpectationHistorySlot,
} from "@/lib/canonical-logs/expectation-history";
import type { AuditRecordResult, AuditRecordSlot } from "@/lib/audit/audit-records";
import { canonicalTimingOwnsMoment } from "@/lib/dietary/meal-timing";
import type { LogAttachmentForResolve } from "@/lib/canonical-logs/resolve-log-requirements";
import {
  evaluateCoverageSlots,
  flattenCoverageTemplateItems,
  planLifecycleFromStatus,
  resolveCoverageExpectationsForLocation,
  selectHistoricalCoverageTemplates,
  type CanonicalCoverageState,
  type CoverageCycleRef,
} from "@/lib/scheduling/coverage-expectations";

import {
  attachmentHistoryReliability,
  catalogDefinitionForHistory,
  groupAttachmentLineages,
} from "./historical-attachment";
import { composeReviewMenuDomain } from "./compose-menu-review";
import { reviewEvidenceStateFromOccurrence } from "@/lib/operational-occurrence/classify-operational-requirement";

import type {
  OperationalReviewDayFacts,
  OperationalReviewDayViewModel,
  ReviewAssignmentActual,
  ReviewCoverageSlot,
  ReviewCoverageState,
  ReviewDomainAvailability,
  ReviewEvidenceOccurrence,
  ReviewEvidenceState,
  ReviewLocationEntry,
  ReviewMilestoneItem,
  ReviewPresenceException,
  ReviewUnavailableReason,
} from "./types";

function evaluated(): ReviewDomainAvailability {
  return { status: "evaluated", reason: null };
}

function unavailable(reason: ReviewUnavailableReason): ReviewDomainAvailability {
  return { status: "unavailable", reason };
}

function mapEvidenceState(state: LogExpectationHistorySlot["state"]): ReviewEvidenceState {
  return reviewEvidenceStateFromOccurrence(state);
}

function mapCoverageState(state: CanonicalCoverageState): ReviewCoverageState {
  switch (state) {
    case "COVERED":
      return "covered";
    case "AT_RISK":
    case "NOT_CONFIRMED":
      return "at_risk";
    case "UNCOVERED":
    case "NOT_YET_ASSIGNED":
      return "uncovered";
    default:
      return "uncovered";
  }
}

function overrideKind(reason: string, oldUnitId: string | null, newUnitId: string): ReviewPresenceException["kind"] {
  if (/call(?:ed)?[\s-]*off/i.test(reason)) return "called_off";
  if (oldUnitId && oldUnitId !== newUnitId) return "reassigned";
  return "presence_exception";
}

function spaceIdsForAttachment(segment: LogAttachmentForResolve): string[] {
  if (segment.targetKind === "SPACE" && segment.spaceId) return [segment.spaceId];
  return [];
}

/** A saved reading whose schedule is uncertain is evidence, never a missed slot. */
function reviewOccurrence(slot: AuditRecordSlot): ReviewEvidenceOccurrence {
  const score = slot.inspection;
  const outcome = score?.outcome;
  return {
    spaceId: slot.spaceId,
    parentUnitId: slot.unitId,
    departmentId: slot.departmentId,
    requirementKey: slot.requirementKey,
    attachmentId: slot.requirementSegmentId,
    attachmentStableKey: slot.attachmentStableKey,
    catalogStableKey: slot.catalogStableKey,
    catalogVersion: slot.record?.templateVersion ?? slot.catalogVersion,
    slotLabel: slot.slotLabel ?? slot.definitionLabel,
    cycleStableKey: slot.cycleStableKey,
    windowStartLocal: slot.windowStartLocal,
    windowEndLocal: slot.windowEndLocal,
    expected: true,
    state: slot.slotState === "UNAVAILABLE" ? "unavailable" : mapEvidenceState(slot.slotState),
    recordId: slot.record?.id ?? null,
    occurredAt: slot.record?.occurredAt ?? null,
    recordedAt: slot.record?.recordedAt ?? null,
    operationalDateKey: slot.serviceDate,
    inspection: score ? {
      percentage: score.percentage,
      outcome: outcome === "PASS" || outcome === "PASS_WITH_EXCEPTIONS" || outcome === "FAIL" ? outcome : null,
      criticalFailureCount: score.criticalFailureCount,
      exceptionCount: score.exceptionCount ?? 0,
    } : null,
  };
}

export function composeOperationalReviewDay(
  facts: OperationalReviewDayFacts,
  audit?: AuditRecordResult | null,
): OperationalReviewDayViewModel {
  const locations: ReviewLocationEntry[] = facts.spaces.map((space) => {
    return {
      spaceId: space.spaceId,
      parentUnitId: space.parentUnitId,
      parentUnitLabel: space.parentUnitLabel,
      displayLabel: space.displayLabel,
      displayLabelIsHistorical: false,
    };
  });

  const lineages = groupAttachmentLineages(audit === undefined ? facts.attachmentSegments : []);
  const occurrences = audit?.slots.map(reviewOccurrence) ?? [];
  let anyReliableEvidence = occurrences.some((row) => row.state !== "unavailable");
  let anyUnreliableEvidence = occurrences.some((row) => row.state === "unavailable");
  const anyHarborSegment = audit ? audit.slots.length > 0 : facts.attachmentSegments.length > 0;

  const seenRequirementKeys = new Set<string>();
  for (const lineageSegments of lineages.values()) {
    if (facts.recordsSourceUnavailable) break;
    const reliability = attachmentHistoryReliability({
      segments: lineageSegments,
      lineageSegments,
      serviceDateKey: facts.serviceDate,
      timezone: facts.timezone,
    });
    if (reliability.status === "none") continue;
    if (reliability.status === "unavailable") {
      anyUnreliableEvidence = true;
      const covering = lineageSegments[0]!;
      occurrences.push({
        spaceId: covering.spaceId,
        parentUnitId: covering.unitId,
        departmentId: covering.departmentId,
        requirementKey: `${covering.stableKey}:unavailable`,
        attachmentId: covering.id,
        attachmentStableKey: covering.stableKey,
        catalogStableKey: covering.catalogStableKey,
        catalogVersion: covering.catalogVersion,
        slotLabel: covering.localDisplayLabel ?? covering.catalogDefinition.name,
        cycleStableKey: null,
        windowStartLocal: null,
        windowEndLocal: null,
        expected: true,
        state: "unavailable",
        recordId: null,
        occurredAt: null,
        recordedAt: null,
        operationalDateKey: facts.serviceDate,
      });
      continue;
    }

    anyReliableEvidence = true;
    const historical = catalogDefinitionForHistory(reliability.covering);
    const targetSpaceIds = spaceIdsForAttachment(historical);
    const spacesToProject = targetSpaceIds.length > 0 ? targetSpaceIds : [null];

    for (const spaceId of spacesToProject) {
      const segment: LogAttachmentForResolve = {
        ...historical,
        status: "ACTIVE",
      };
      const submissions = facts.evidenceRecords.filter((row) => {
        if (row.departmentId && row.departmentId !== historical.departmentId) return false;
        return (
          row.logAttachmentId === historical.id ||
          row.attachmentStableKey === historical.stableKey ||
          (spaceId && row.spaceId === spaceId && row.catalogStableKey === historical.catalogStableKey)
        );
      });
      const publishedCycles = facts.publishedCyclesForLogs.filter(
        (cycle) => !cycle.departmentId || cycle.departmentId === historical.departmentId,
      );
      const [day] = projectLogExpectationHistory({
        segments: [segment],
        fromDateKey: facts.serviceDate,
        toDateKey: facts.serviceDate,
        todayKey: facts.todayKey,
        now: facts.now,
        facilityTimezone: facts.timezone,
        publishedCycles,
        submissions,
        waivers: (facts.waivers ?? [])
          .filter((waiver) => waiver.operationalDateKey === facts.serviceDate)
          .map((waiver) => ({
            requirementKey: waiver.requirementKey,
            operationalDateKey: waiver.operationalDateKey,
          })),
      });
      if (!day) continue;
      for (const slot of day.slots) {
        if (seenRequirementKeys.has(slot.requirementKey)) continue;
        seenRequirementKeys.add(slot.requirementKey);
        const record = facts.evidenceRecords.find((row) => row.id === slot.recordId) ?? null;
        occurrences.push({
          spaceId,
          parentUnitId: historical.unitId,
          departmentId: historical.departmentId,
          requirementKey: slot.requirementKey,
          attachmentId: slot.attachmentId,
          attachmentStableKey: slot.attachmentStableKey,
          catalogStableKey: slot.catalogStableKey,
          catalogVersion: slot.catalogVersion,
          slotLabel: slot.slotLabel,
          cycleStableKey: slot.cycleStableKey,
          windowStartLocal: slot.windowStartLocal,
          windowEndLocal: slot.windowEndLocal,
          expected: true,
          state: mapEvidenceState(slot.state),
          recordId: slot.recordId,
          occurredAt: record?.occurredAt.toISOString() ?? null,
          recordedAt: record?.recordedAt.toISOString() ?? null,
          operationalDateKey: slot.operationalDateKey,
          inspection: record?.inspection ?? null,
        });
      }
    }
  }

  let evidenceAvailability: ReviewDomainAvailability = evaluated();
  if (audit === null || facts.recordsSourceUnavailable) {
    evidenceAvailability = unavailable("records_source_unavailable");
  } else if (!anyHarborSegment && facts.legacySubmissionPresent) {
    evidenceAvailability = unavailable("legacy_only_date");
  } else if (!anyReliableEvidence && anyUnreliableEvidence) {
    evidenceAvailability = unavailable("attachment_history_not_reliable");
  }

  const cycleVersions = facts.cycles.map((cycle) => ({
    id: cycle.id,
    stableKey: cycle.stableKey,
    version: cycle.version,
    label: cycle.label,
    startLocal: cycle.startLocal,
    endLocal: cycle.endLocal,
    expectedMilestones: [...cycle.expectedMilestones],
    spaceIds: [...cycle.spaceIds],
  }));
  const cyclesAvailability =
    facts.cycles.length === 0 && facts.departmentIds.length > 0
      ? evaluated()
      : evaluated();

  const coverageSelection = selectHistoricalCoverageTemplates(
    facts.coverageTemplates,
    facts.serviceDate,
  );
  let coverageAvailability: ReviewDomainAvailability = evaluated();
  const coverageSlots: ReviewCoverageSlot[] = [];
  if (coverageSelection.status === "unavailable") {
    coverageAvailability = unavailable("coverage_interval_ambiguous");
  } else {
    const items = flattenCoverageTemplateItems(coverageSelection.templates);
    const cycleRefs: CoverageCycleRef[] = facts.cycles
      .filter((cycle) => cycle.nodeKind === "PERIOD")
      .map((cycle) => ({ stableKey: cycle.stableKey, label: cycle.label }));
    const cycleWindows = new Map(
      facts.publishedCyclesForLogs.map((cycle) => [
        cycle.stableKey,
        { startsAt: cycle.startsAt, endsAt: cycle.endsAt },
      ]),
    );
    const assignments = facts.assignments.map((row) => ({
      id: row.id,
      employeeId: row.employeeId,
      roleKey: row.roleKey,
      status: row.status,
      unitId: row.unitId,
      coveredSpaceIds: row.coveredSpaceIds,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      hasCallDown: row.hasCallDown,
    }));

    for (const location of locations) {
      const contextDepartmentId = facts.departmentId ?? facts.departmentIds[0] ?? "";
      const plan = facts.plans.find((row) => row.departmentId === contextDepartmentId);
      const evaluatedSlots = evaluateCoverageSlots({
        expectations: resolveCoverageExpectationsForLocation({
          items,
          context: {
            departmentId: contextDepartmentId,
            spaceId: location.spaceId,
            unitId: location.parentUnitId,
          },
          cycles: cycleRefs,
        }),
        assignments,
        spaceId: location.spaceId,
        unitId: location.parentUnitId,
        plan: planLifecycleFromStatus(plan?.status),
        cycleWindows,
      });
      for (const slot of evaluatedSlots) {
        coverageSlots.push({
          spaceId: location.spaceId,
          roleKey: slot.expectation.roleKey,
          roleLabel: slot.expectation.roleLabel,
          requiredCount: slot.expectation.requiredCount,
          filledCount: slot.filledCount,
          state: mapCoverageState(slot.state),
          templateId: slot.expectation.templateId,
          templateStableKey: slot.expectation.templateStableKey,
          templateVersion: slot.expectation.templateVersion,
          cycleStableKey: slot.expectation.cycleStableKey,
          cycleLabel: slot.expectation.cycleLabel,
          fillingAssignmentIds: slot.fillingAssignmentIds,
        });
      }
    }
  }

  const assignments: ReviewAssignmentActual[] = facts.assignments.map((row) => ({
    id: row.id,
    roleKey: row.roleKey,
    status: row.status,
    employeeId: row.employeeId ?? null,
    employeeDisplayName: row.employeeDisplayName ?? null,
    unitId: row.unitId,
    coveredSpaceIds: [...row.coveredSpaceIds],
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    hasCallDown: row.hasCallDown === true,
    locationChangedDuringEdits: row.locationChangedDuringEdits,
  }));

  const milestoneItems: ReviewMilestoneItem[] = [];
  for (const cycle of facts.cycles) {
    if (facts.keyPointHistory === "unavailable") break;
    if (cycle.nodeKind === "PERIOD") {
      for (const milestone of cycle.expectedMilestones) {
        const mealType = cycle.mealType ?? (cycle.parentStableKey ?? cycle.stableKey).toUpperCase();
        if (
          facts.keyPointHistory === "reconstructed" &&
          (milestone === "READY" || milestone === "SERVICE_STARTED") &&
          canonicalTimingOwnsMoment({
            cycles: facts.cycles.filter((candidate) => candidate.departmentId === cycle.departmentId),
            mealType,
            milestone,
          })
        ) continue;
        const kind = milestone === "SERVICE_STARTED" ? "MEAL_SERVICE_STARTED" : "SERVERY_READY";
        const configured = cycle.milestoneTimes.find((row) => row.milestone === milestone);
        const actual = facts.serveryMilestoneActuals.find(
          (row) =>
            row.milestone === milestone &&
            (configured ? row.unitId === configured.unitId : true) &&
            (!cycle.mealType || row.mealType === cycle.mealType),
        );
        milestoneItems.push({
          kind,
          cycleId: cycle.id,
          cycleStableKey: cycle.stableKey,
          cycleVersion: cycle.version,
          cycleLabel: cycle.label,
          expectedTimeLocal: configured?.configuredTime ?? cycle.startLocal,
          spaceId: null,
          unitId: configured?.unitId ?? cycle.unitIds[0] ?? null,
          actualOccurredAt: actual?.occurredAt.toISOString() ?? null,
          actualRecordedAt: actual?.recordedAt?.toISOString() ?? null,
        });
      }
    }
    if (cycle.nodeKind === "KEY_TIME") {
      if (facts.keyPointHistory === "reconstructed") {
        for (const actual of facts.keyTimeActuals) {
          if (actual.cycleId !== cycle.id) continue;
          const recordedAt = actual.recordedAt ?? actual.completedAt;
          milestoneItems.push({
            kind: "KEY_TIME",
            cycleId: cycle.id,
            cycleStableKey: cycle.stableKey,
            cycleVersion: actual.cycleVersion || cycle.version,
            cycleLabel: actual.cycleLabel || cycle.label,
            expectedTimeLocal:
              actual.deadlineUncertain ? null : actual.adjustedDueLocal?.trim() || actual.configuredDueLocal?.trim() || null,
            spaceId: actual.spaceId,
            unitId: null,
            actualOccurredAt: actual.occurredAt?.toISOString() ?? null,
            actualRecordedAt: recordedAt?.toISOString() ?? null,
            actualLocal: actual.actualLocal,
            pending: actual.pending,
            deadlineUncertain: actual.deadlineUncertain,
            planOnly: actual.evidenceKind === "plan_only",
            required: actual.required !== false && actual.evidenceKind !== "actual_only",
            occurrenceKey: actual.occurrenceKey ?? null,
          });
        }
        continue;
      }
      for (const group of cycle.keyTimeGroups) {
        for (const spaceId of group.spaceIds) {
          const actual = facts.keyTimeActuals.find((row) => {
            if (row.departmentId && cycle.departmentId && row.departmentId !== cycle.departmentId) return false;
            if (row.cycleId) return row.cycleId === cycle.id && row.spaceId === spaceId;
            return (
              row.spaceId === spaceId &&
              row.cycleStableKey === cycle.stableKey &&
              row.cycleVersion === cycle.version
            );
          });
          milestoneItems.push({
            kind: "KEY_TIME",
            cycleId: cycle.id,
            cycleStableKey: cycle.stableKey,
            cycleVersion: cycle.version,
            cycleLabel: cycle.label,
            expectedTimeLocal:
              actual?.adjustedDueLocal?.trim() ||
              actual?.configuredDueLocal?.trim() ||
              group.dueLocal,
            spaceId,
            unitId: null,
            actualOccurredAt: actual?.completedAt?.toISOString() ?? null,
            actualRecordedAt: actual?.completedAt?.toISOString() ?? null,
          });
        }
      }
    }
  }

  return {
    facilityId: facts.facilityId,
    facilityLabel: facts.facilityLabel,
    departmentId: facts.departmentId,
    departmentIds: [...facts.departmentIds],
    serviceDate: facts.serviceDate,
    timezone: facts.timezone,
    locations,
    evidence: {
      availability: evidenceAvailability,
      occurrences,
    },
    coverage: {
      availability: coverageAvailability,
      slots: coverageSlots,
      assignments,
    },
    cycles: {
      availability: cyclesAvailability,
      versions: cycleVersions,
    },
    milestones: {
      availability: facts.keyPointHistory === "unavailable" ? unavailable("key_point_history_unavailable") : evaluated(),
      items: milestoneItems,
    },
    presence: {
      scheduled: facts.scheduledPresence.map((row) => ({
        scheduleEntryId: row.id,
        employeeId: row.employeeId,
        employeeDisplayName: row.employeeDisplayName,
        unitId: row.unitId,
        departmentId: row.departmentId,
        shift: row.shift,
      })),
      exceptions: facts.presenceExceptions.map((row) => ({
        overrideId: row.id,
        employeeId: row.employeeId,
        employeeDisplayName: row.employeeDisplayName,
        kind: overrideKind(row.reason, row.oldUnitId, row.newUnitId),
        reason: row.reason,
        oldUnitId: row.oldUnitId,
        newUnitId: row.newUnitId,
      })),
      attendanceClaimed: false,
    },
    work: {
      availability: unavailable("unsupported_work_history"),
    },
    assets: {
      availability: evaluated(),
      impacts: facts.assetImpacts.map((row) => ({
        issueId: row.issueId,
        spaceId: row.spaceId,
        operationalImpact: row.operationalImpact,
        observedAt: row.observedAt.toISOString(),
      })),
    },
    menu: composeReviewMenuDomain({
      facts,
      locations,
    }),
  };
}
