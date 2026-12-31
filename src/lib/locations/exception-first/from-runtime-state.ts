/**
 * Runtime Location State answers → exception-first Location cards.
 *
 * Sort and labels only. Does not query, evaluate coverage, or walk the
 * Projection tree. Click-through is the existing location workspace.
 */

import { locationWorkLabel, scheduledServiceHours } from "@/lib/locations/runtime-work-label";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";
import { staffingCaution } from "@/lib/runtime-location-state/staffing-status";

import { explainLocationRisk } from "./explain-risk";
import {
  EXCEPTION_FIRST_WRONG_LIMIT,
  type ExceptionFirstLocationBoardView,
  type ExceptionFirstLocationCardView,
  type ExceptionFirstPaceBadge,
} from "./types";

function placeLine(state: RuntimeLocationState): string | null {
  const facilityType =
    state.program.locationProgram.location.facilityTypeLabel ??
    state.identity.physical.roomTypeLabel;
  const parts = [
    state.identity.hierarchy.neighborhoodName,
    state.identity.hierarchy.floorName,
    facilityType,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function formatNext(state: RuntimeLocationState): string | null {
  if (!state.next) return null;
  const time = state.next.at.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: state.asOf.timezone,
  });
  return `Next: ${state.next.label} · ${time}`;
}

function formatCycle(state: RuntimeLocationState): string | null {
  const open = state.answers.cycle.open;
  const hours = scheduledServiceHours(state);
  if (!open) return hours;
  return hours ? `${open.label} · ${hours}` : open.label;
}

function formatResponsible(state: RuntimeLocationState, caution: string | null): string | null {
  const needs = state.answers.responsible.need;
  const need = caution
    ? needs.find((row) => row.state === "UNCOVERED" || row.state === "AT_RISK")
    : needs[0];
  if (need) {
    const line = `${need.teamName} · ${need.filledCount} of ${need.requiredCount}`;
    const extra = needs.length - 1;
    return extra > 0 ? `${line} · +${extra} more` : line;
  }
  const teams = state.answers.responsible.teams.map((team) => team.name);
  return teams.length > 0 ? teams.join(", ") : null;
}

function formatEvidence(state: RuntimeLocationState): string | null {
  const overdue = state.answers.evidenceDue.overdue;
  if (overdue.length === 1) return `${overdue[0]!.label} overdue`;
  if (overdue.length > 1) return `${overdue.length} overdue logs`;
  const dueNow = state.answers.evidenceDue.dueNow;
  if (dueNow.length === 1) return `${dueNow[0]!.label} due now`;
  if (dueNow.length > 1) return `${dueNow.length} logs due now`;
  return null;
}

function paceBadge(
  state: RuntimeLocationState,
  caution: string | null,
  work: string | null,
): ExceptionFirstPaceBadge {
  if (state.answers.happening.state === "unprogrammed") {
    return { variant: "neutral", label: "Not programmed", prominence: "default" };
  }
  if (state.answers.pace === "at_risk") {
    return { variant: "warning", label: "At risk", prominence: "default" };
  }
  if (caution) {
    return { variant: "neutral", label: caution, prominence: "default" };
  }
  if (work && state.answers.responsible.need.length === 0) {
    return { variant: "neutral", label: work, prominence: "default" };
  }
  if (state.answers.pace === "on_time") {
    return { variant: "in_progress", label: "On time", prominence: "default" };
  }
  if (state.answers.pace === "ready") {
    return { variant: "ready", label: "Ready", prominence: "quiet" };
  }
  return { variant: "neutral", label: state.answers.happening.label, prominence: "default" };
}

function workspaceHref(state: RuntimeLocationState): string | null {
  const unitId = state.identity.location.unitId;
  if (!unitId) return null;
  const base = `/unit/${unitId}?space=${encodeURIComponent(state.identity.location.spaceId)}`;
  const first = state.answers.wrong[0];
  if (!first) return base;
  if (first.source === "coverage") return `${base}#coverage`;
  if (first.source === "evidence" || first.source === "corrective_action") {
    return `${base}#evidence`;
  }
  if (first.source === "asset_issue") return `${base}#assets`;
  if (first.source === "milestone") return `${base}#milestones`;
  return base;
}

export function presentExceptionFirstLocationCard(
  state: RuntimeLocationState,
): ExceptionFirstLocationCardView {
  const answers = state.answers;
  const wrongLabels = answers.wrong.map((row) => row.label);
  const caution = staffingCaution(state.coverage);
  const work = answers.happening.state === "unprogrammed" ? null : locationWorkLabel([state]);
  const badge = paceBadge(state, caution, work);
  const responsible = [
    formatResponsible(state, caution),
    badge.label === caution ? null : caution,
  ].filter(Boolean);
  return {
    spaceId: state.identity.location.spaceId,
    href: workspaceHref(state),
    name: state.identity.displayName,
    place: placeLine(state),
    emphasized: answers.pace === "at_risk",
    pace: answers.pace,
    happeningState: answers.happening.state,
    badge,
    happeningLabel: answers.happening.label,
    cycleLabel: formatCycle(state),
    responsibleLabel: responsible.join(" · ") || null,
    wrongLabels: wrongLabels.slice(0, EXCEPTION_FIRST_WRONG_LIMIT),
    moreWrongCount: Math.max(0, wrongLabels.length - EXCEPTION_FIRST_WRONG_LIMIT),
    evidenceLabel: formatEvidence(state) ?? (badge.label === work ? null : work),
    nextLabel: formatNext(state),
  };
}

export function presentExceptionFirstLocationBoard(input: {
  states: readonly RuntimeLocationState[];
  /** Visible rooms in the same depth-first hierarchy order as location navigation. */
  spaceOrder: readonly string[];
  reasonScope?: Parameters<typeof explainLocationRisk>[1];
}): ExceptionFirstLocationBoardView {
  const orderIndex = new Map(input.spaceOrder.map((id, index) => [id, index]));
  const cards = input.states
    .map((state) => {
      const card = presentExceptionFirstLocationCard(state);
      if (input.reasonScope) {
        const explanation = explainLocationRisk(state, input.reasonScope);
        if (explanation) card.explanation = explanation;
      }
      return card;
    })
    .sort((a, b) => {
      return (orderIndex.get(a.spaceId) ?? Number.MAX_SAFE_INTEGER) -
        (orderIndex.get(b.spaceId) ?? Number.MAX_SAFE_INTEGER);
    });

  return {
    cards,
    spaceCount: cards.length,
    attentionCount: cards.filter((card) => card.pace === "at_risk").length,
  };
}
