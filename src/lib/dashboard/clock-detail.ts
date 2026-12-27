import { keyPointReason, roomObservation, type RoomStatusReason } from "@/lib/explanations/room-status";
import { formatClock12 } from "@/lib/operational-cycles/day-expectation";
import {
  keyPointVarianceMinutes,
  localHhMmFromInstant,
  type KeyTimeDayTiming,
} from "@/lib/operational-cycles/key-time-day-expectation";
import { selectCurrentDayKeyTimeGroups } from "@/lib/operational-cycles/present-run-operation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { resolveCycleWindowInstants } from "@/lib/operational-cycles/cycle-windows";
import { buildCyclesByStableKey } from "@/lib/operational-cycles/effective-cycle-spaces";
import {
  getFacilityServiceDate,
  parseFacilityLocalScheduledStartOnDate,
  toServiceDateKey,
} from "@/lib/operational-time";
import { keyPointReviewRequired, resolveOperationalKeyPointStatus } from "@/lib/timeline";
import { selectGoverningKeyPointTimings } from "@/lib/timeline/governing";

import {
  agreedAdjustment,
  governingDefinitions,
  inScope,
  lengthText,
  memberIds,
  placeOnPeriod,
  placeWindow,
  rootOf,
  sameMinute,
  windowLabel,
} from "./clock-overview";

export type ClockDetailTone = "done" | "delay" | "missing" | "due" | "future" | "active" | "elapsed";

export type ClockDetailLocation = {
  spaceId: string;
  name: string;
};

export type ClockDetailRoom = {
  spaceId: string;
  name: string;
  expectationId: string | null;
  configuredLabel: string | null;
  revisedLabel: string | null;
  actualLabel: string | null;
  enteredLabel: string | null;
  revisedAtLabel: string | null;
  effectiveAtMs: number;
  /** Only open, stored required records have an owner decision about arrival. */
  ownerDueReached: boolean | null;
  effectiveLabel: string;
  varianceMinutes: number | null;
  tone: ClockDetailTone;
  statusLabel: string;
  detail: string;
  needsAttention: boolean;
  reviewRequired: boolean;
  clickable: boolean;
  explanation?: RoomStatusReason;
};

export type ClockDetailGroup = {
  id: string;
  occurrenceKey: string | null;
  cycleId: string;
  keyTimeGroupId: string;
  rootId: string;
  name: string;
  description: string | null;
  atMs: number;
  timeLabel: string;
  dateLabel: string | null;
  grain: "LOCATION" | "DEPARTMENT";
  tracking: "NONE" | "OPTIONAL" | "REQUIRED";
  selectable: boolean;
  plannedLabel: string;
  confirmedCount: number;
  denominator: number;
  reviewCount: number;
  tone: ClockDetailTone;
  tagLabel: string;
  cardDetail: string;
  rooms: ClockDetailRoom[];
};

export type ClockDetailPhase = {
  id: string;
  stableKey: string;
  rootId: string;
  name: string;
  startMs: number;
  endMs: number;
  startLabel: string;
  endLabel: string;
  windowLabel: string;
  durationLabel: string;
  state: "upcoming" | "in_progress" | "elapsed";
  stateLabel: string;
  remainingLabel: string;
};

export type ClockDetailPeriod = {
  id: string;
  label: string;
  startMs: number;
  endMs: number;
  windowLabel: string;
  phases: ClockDetailPhase[];
  groups: ClockDetailGroup[];
};

export type DashboardClockDetail = {
  departmentId: string;
  serviceDate: string;
  nowMs: number;
  nowLabel: string;
  nowLocalHhMm: string;
  facilityTimezone: string;
  locations: ClockDetailLocation[];
  periods: ClockDetailPeriod[];
};

export type ClockLocationName = {
  spaceId: string;
  name: string;
};

function clockLabel(local: string | null | undefined): string | null {
  if (!local) return null;
  return formatClock12(local) ?? local;
}

function enteredLabel(completedAt: Date | null, timeZone: string): string | null {
  if (!completedAt) return null;
  return clockLabel(localHhMmFromInstant(completedAt, timeZone));
}

function roomName(
  spaceId: string,
  row: KeyTimeDayTiming | undefined,
  names: ReadonlyMap<string, string>,
): string {
  return names.get(spaceId) || row?.spaceName?.trim() || row?.unitName?.trim() || "Servery";
}

function roomFact(input: {
  spaceId: string;
  row: KeyTimeDayTiming | undefined;
  configuredDueLocal: string;
  tracking: "NONE" | "OPTIONAL" | "REQUIRED";
  now: Date;
  nowLocalHhMm: string;
  serviceDate: string;
  todayKey: string;
  timeZone: string;
  names: ReadonlyMap<string, string>;
  dueAt: Date;
  observation?: ReturnType<typeof roomObservation>;
}): ClockDetailRoom {
  const name = roomName(input.spaceId, input.row, input.names);
  const configured = input.row?.configuredDueLocal ?? input.configuredDueLocal;
  const revised = input.row?.adjustedDueLocal ?? null;
  const actual = input.row?.actualDueLocal ?? null;
  const status = resolveOperationalKeyPointStatus({
    configuredDueLocal: configured,
    adjustedDueLocal: revised,
    actualDueLocal: actual,
    nowLocalHhMm: input.nowLocalHhMm,
    occurrenceTracking: input.row?.occurrenceTracking ?? input.tracking,
    serviceDate: input.serviceDate,
    todayKey: input.todayKey,
    timeZone: input.timeZone,
  });
  const expected = revised ?? configured;
  const roomDue = input.row
    ? parseFacilityLocalScheduledStartOnDate(expected, input.serviceDate, input.timeZone) ?? input.dueAt
    : input.dueAt;
  const variance =
    actual && expected ? keyPointVarianceMinutes(expected, actual) : null;
  const openRevision = Boolean(revised && !actual);
  const passed = input.row
    ? status.key === "overdue"
    : input.now.getTime() > roomDue.getTime() && !sameMinute(input.now, roomDue);
  const dueNow = input.row ? status.key === "due" : sameMinute(input.now, roomDue);
  let tone: ClockDetailTone = "future";
  let statusLabel = "Upcoming";
  let detail = `Planned for ${clockLabel(expected) ?? expected}`;
  if (actual) {
    tone = "done";
    statusLabel = "Confirmed";
    detail = `Confirmed at ${clockLabel(actual) ?? actual}`;
  } else if (openRevision && input.tracking === "REQUIRED") {
    tone = "delay";
    statusLabel = "Delayed";
    detail = `Revised to ${clockLabel(revised) ?? revised}`;
  } else if (input.tracking === "REQUIRED" && passed) {
    tone = "missing";
    statusLabel = "Unconfirmed";
    const elapsed = input.now.getTime() - roomDue.getTime();
    detail = elapsed > 0 ? `${lengthText(elapsed)} past plan` : status.label;
  } else if (dueNow) {
    tone = "due";
    statusLabel = "Due now";
    detail = `Planned for ${clockLabel(expected) ?? expected}`;
  } else if (input.tracking !== "REQUIRED") {
    tone = "future";
    statusLabel = openRevision ? `Revised to ${clockLabel(revised) ?? revised}` : status.label;
    detail = statusLabel;
  }
  const needsAttention = input.tracking === "REQUIRED" && (tone === "delay" || tone === "missing");
  const observation = input.observation;
  const reason = observation && input.row && keyPointReason(status.key, {
    configured,
    adjusted: revised,
    expectedToday: input.row.expectedToday,
    actual,
    recordedAt: input.row.completedAt,
  }, observation.observedMs);
  return {
    ...(observation && reason ? { explanation: { ...observation, reasons: [reason] } } : {}),
    spaceId: input.spaceId,
    name,
    expectationId: input.row?.expectationId ?? null,
    configuredLabel: clockLabel(configured),
    revisedLabel: clockLabel(revised),
    actualLabel: clockLabel(actual),
    enteredLabel: enteredLabel(input.row?.completedAt ?? null, input.timeZone),
    revisedAtLabel: enteredLabel(input.row?.adjustedAt ?? null, input.timeZone),
    effectiveAtMs: roomDue.getTime(),
    ownerDueReached: input.row && !actual && (input.row.occurrenceTracking ?? input.tracking) === "REQUIRED"
      ? passed || dueNow
      : null,
    effectiveLabel: clockLabel(expected) ?? expected,
    varianceMinutes: variance,
    tone,
    statusLabel,
    detail,
    needsAttention,
    reviewRequired: Boolean(actual) && keyPointReviewRequired(status.key),
    clickable: Boolean(input.row?.expectationId),
  };
}

function groupTone(rooms: readonly ClockDetailRoom[], atMs: number, nowMs: number): {
  tone: ClockDetailTone;
  tagLabel: string;
  cardDetail: string;
  confirmedCount: number;
  reviewCount: number;
} {
  const confirmedCount = rooms.filter((room) => room.actualLabel).length;
  const reviewCount = rooms.filter((room) => room.needsAttention).length;
  const total = rooms.length;
  if (total > 0 && confirmedCount === total) {
    return {
      tone: "done",
      tagLabel: "Confirmed",
      cardDetail: `${confirmedCount} of ${total} confirmed`,
      confirmedCount,
      reviewCount,
    };
  }
  if (reviewCount > 0) {
    const delayed = rooms.some((room) => room.tone === "delay");
    return {
      tone: delayed ? "delay" : "missing",
      tagLabel: `${reviewCount} to review`,
      cardDetail: confirmedCount > 0 ? `${confirmedCount} of ${total} confirmed` : `${reviewCount} to review`,
      confirmedCount,
      reviewCount,
    };
  }
  if (sameMinute(new Date(nowMs), new Date(atMs))) {
    return { tone: "due", tagLabel: "Due now", cardDetail: "Due now", confirmedCount, reviewCount };
  }
  if (nowMs < atMs) {
    return {
      tone: "future",
      tagLabel: "Upcoming",
      cardDetail: `In ${lengthText(atMs - nowMs)}`,
      confirmedCount,
      reviewCount,
    };
  }
  if (confirmedCount > 0) {
    return {
      tone: "active",
      tagLabel: "In progress",
      cardDetail: `${confirmedCount} of ${total} confirmed`,
      confirmedCount,
      reviewCount,
    };
  }
  return {
    tone: "future",
    tagLabel: "Upcoming",
    cardDetail: "Awaiting confirmation",
    confirmedCount,
    reviewCount,
  };
}

function phaseState(nowMs: number, startMs: number, endMs: number): ClockDetailPhase["state"] {
  if (nowMs < startMs) return "upcoming";
  if (nowMs < endMs) return "in_progress";
  return "elapsed";
}

/**
 * Authorized clock detail from the same Run model as the overview.
 * Phases stay child periods. Key Points stay Key Points. They are not joined by time.
 */
export function projectDashboardClockDetail(input: {
  cycles: readonly OperationalCycleDefinition[];
  timings: readonly KeyTimeDayTiming[];
  now: Date;
  facilityTimezone: string;
  operationalDateKey: string;
  nowLocalHhMm: string;
  spaceIdFilter?: ReadonlySet<string>;
  departmentId: string;
  locationNames?: readonly ClockLocationName[];
  /** Opt in from the authorized Department Timeline only. */
  explainOnDay?: string;
}): DashboardClockDetail | null {
  const published = governingDefinitions(input.cycles, input.operationalDateKey, input.facilityTimezone);
  const byKey = buildCyclesByStableKey(published);
  const byId = new Map(published.map((cycle) => [cycle.id, cycle]));
  const todayKey = toServiceDateKey(getFacilityServiceDate(input.facilityTimezone, input.now));
  const governingTimings = selectGoverningKeyPointTimings({
    cycles: published,
    timings: input.timings,
    serviceDate: input.operationalDateKey,
  });
  const observation = input.explainOnDay === input.operationalDateKey && input.departmentId &&
    input.nowLocalHhMm === localHhMmFromInstant(input.now, input.facilityTimezone)
    ? roomObservation(input.now, input.operationalDateKey, input.facilityTimezone) : undefined;
  const idCounts = new Map<string, number>();
  if (observation) {
    for (const row of input.timings) idCounts.set(row.expectationId, (idCounts.get(row.expectationId) ?? 0) + 1);
  }
  const groups = selectCurrentDayKeyTimeGroups(
    published,
    governingTimings,
    input.nowLocalHhMm,
    input.spaceIdFilter,
    input.operationalDateKey,
    todayKey,
    input.facilityTimezone,
    input.now,
  );
  const names = new Map((input.locationNames ?? []).map((row) => [row.spaceId, row.name]));
  for (const row of governingTimings) {
    if (!names.has(row.spaceId) && (row.spaceName || row.unitName)) {
      names.set(row.spaceId, row.spaceName?.trim() || row.unitName!.trim());
    }
  }

  const roots = published
    .filter((cycle) => cycle.nodeKind === "PERIOD" && !cycle.parentStableKey && cycle.startLocal && cycle.endLocal)
    .filter((cycle) => inScope(cycle, byKey, input.spaceIdFilter))
    .map((cycle) => {
      const window = resolveCycleWindowInstants({
        operationalDateKey: input.operationalDateKey,
        startLocal: cycle.startLocal!,
        endLocal: cycle.endLocal!,
        overnight: cycle.overnight,
        facilityTimezone: input.facilityTimezone,
      });
      return window ? { cycle, window } : null;
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort(
      (a, b) =>
        a.window.startsAt.getTime() - b.window.startsAt.getTime() ||
        a.cycle.displaySequence - b.cycle.displaySequence ||
        a.cycle.stableKey.localeCompare(b.cycle.stableKey),
    );

  if (roots.length === 0) return null;

  const locationIds = new Set<string>();
  const periods: ClockDetailPeriod[] = roots.map(({ cycle, window }) => {
    const parentSpan = { startsAt: window.startsAt, endsAt: window.endsAt };
    const phases: ClockDetailPhase[] = published
      .filter((child) => child.nodeKind === "PERIOD" && child.parentStableKey)
      .filter((child) => rootOf(child, byKey)?.stableKey === cycle.stableKey && inScope(child, byKey, input.spaceIdFilter))
      .flatMap((child) => {
        if (!child.startLocal || !child.endLocal) return [];
        const placed = placeWindow(
          child.startLocal,
          child.endLocal,
          child.overnight,
          input.operationalDateKey,
          input.facilityTimezone,
          parentSpan,
        );
        if (!placed) return [];
        const startMs = placed.startsAt.getTime();
        const endMs = placed.endsAt.getTime();
        const state = phaseState(input.now.getTime(), startMs, endMs);
        return [{
          id: `${cycle.stableKey}:phase:${child.stableKey}`,
          stableKey: child.stableKey,
          rootId: cycle.stableKey,
          name: child.label,
          startMs,
          endMs,
          startLabel: formatClock12(child.startLocal) ?? child.startLocal,
          endLabel: formatClock12(child.endLocal) ?? child.endLocal,
          windowLabel: windowLabel(child.startLocal, child.endLocal),
          durationLabel: lengthText(endMs - startMs),
          state,
          stateLabel: state === "in_progress" ? "In progress" : state === "elapsed" ? "Elapsed" : "Upcoming",
          remainingLabel:
            state === "in_progress"
              ? `${lengthText(endMs - input.now.getTime())} left`
              : lengthText(endMs - startMs),
        }];
      })
      .sort((a, b) => a.startMs - b.startMs || a.name.localeCompare(b.name));

    const detailGroups: ClockDetailGroup[] = [];
    for (const group of groups) {
      const definition = byId.get(group.cycleId);
      if (!definition || rootOf(definition, byKey)?.stableKey !== cycle.stableKey) continue;
      const membership = memberIds(definition, group, input.spaceIdFilter);
      const members = governingTimings.filter(
        (row) =>
          row.cycleId === group.cycleId &&
          row.keyTimeGroupId === group.keyTimeGroupId &&
          membership.includes(row.spaceId),
      );
      const agreed = agreedAdjustment(membership, members, group.configuredDueLocal);
      const shownLocal = agreed ?? group.configuredDueLocal;
      const hasStoredTiming = members.length > 0;
      const dueAt = hasStoredTiming
        ? parseFacilityLocalScheduledStartOnDate(shownLocal, input.operationalDateKey, input.facilityTimezone)
        : placeOnPeriod(shownLocal, input.operationalDateKey, input.facilityTimezone, parentSpan);
      if (!dueAt) continue;
      const tracking = definition.occurrenceTracking ?? "REQUIRED";
      const grain = definition.keyPointGrain ?? "LOCATION";
      const bySpace = new Map<string, KeyTimeDayTiming>();
      const ambiguous = new Set<string>();
      for (const row of members) {
        if (bySpace.has(row.spaceId)) ambiguous.add(row.spaceId);
        bySpace.set(row.spaceId, row);
      }
      const rooms =
        grain === "DEPARTMENT"
          ? []
          : membership.map((spaceId) => {
              locationIds.add(spaceId);
              const row = bySpace.get(spaceId);
              const verified = observation && row && row.expectationId && idCounts.get(row.expectationId) === 1 &&
                !ambiguous.has(spaceId) && tracking === "REQUIRED" &&
                (row.occurrenceTracking ?? tracking) === tracking && (row.keyPointGrain ?? grain) === grain &&
                row.cycleStableKey === definition.stableKey && row.cycleVersion === definition.version &&
                row.configuredDueLocal === group.configuredDueLocal &&
                (!row.adjustedAt || row.adjustedAt.getTime() <= observation.observedMs);
              return roomFact({
                spaceId,
                row,
                observation: verified ? observation : undefined,
                configuredDueLocal: group.configuredDueLocal,
                tracking,
                now: input.now,
                nowLocalHhMm: input.nowLocalHhMm,
                serviceDate: input.operationalDateKey,
                todayKey,
                timeZone: input.facilityTimezone,
                names,
                dueAt,
              });
            });
      const summary = groupTone(rooms, dueAt.getTime(), input.now.getTime());
      const selectable = tracking !== "NONE" && grain === "LOCATION" && rooms.length > 0;
      detailGroups.push({
        id: group.occurrenceKey ?? `${group.cycleId}:${group.keyTimeGroupId}`,
        occurrenceKey: group.occurrenceKey ?? null,
        cycleId: group.cycleId,
        keyTimeGroupId: group.keyTimeGroupId,
        rootId: cycle.stableKey,
        name: group.label,
        description: definition.description,
        atMs: dueAt.getTime(),
        timeLabel: formatClock12(shownLocal) ?? shownLocal,
        dateLabel:
          dueAt.getTime() < window.startsAt.getTime() || dueAt.getTime() > window.endsAt.getTime()
            ? new Intl.DateTimeFormat("en-US", { timeZone: input.facilityTimezone, month: "short", day: "numeric" }).format(dueAt)
            : null,
        grain,
        tracking,
        selectable,
        plannedLabel: formatClock12(group.configuredDueLocal) ?? group.configuredDueLocal,
        confirmedCount: grain === "DEPARTMENT" ? group.completed : summary.confirmedCount,
        denominator: grain === "DEPARTMENT" ? 1 : membership.length,
        reviewCount: tracking === "REQUIRED" ? (grain === "DEPARTMENT" ? group.overdue : summary.reviewCount) : 0,
        tone: tracking === "NONE" ? (input.now.getTime() > dueAt.getTime() ? "elapsed" : "future") : summary.tone,
        tagLabel: tracking === "NONE" ? "Informational" : summary.tagLabel,
        cardDetail: tracking === "NONE" ? (formatClock12(shownLocal) ?? shownLocal) : summary.cardDetail,
        rooms,
      });
    }

    for (const point of published) {
      if (point.nodeKind !== "KEY_TIME") continue;
      if (rootOf(point, byKey)?.stableKey !== cycle.stableKey) continue;
      const informational = point.keyPointGrain === "DEPARTMENT" || point.occurrenceTracking === "NONE";
      if (!informational) continue;
      for (const marker of point.keyTimeGroups) {
        const rooms = marker.spaceIds.filter(Boolean);
        if (rooms.length > 0 || !marker.dueLocal?.trim() || !marker.id) continue;
        const id = `${point.id}:${marker.id}`;
        if (detailGroups.some((group) => group.id === id)) continue;
        const dueAt = placeOnPeriod(marker.dueLocal, input.operationalDateKey, input.facilityTimezone, parentSpan);
        if (!dueAt) continue;
        detailGroups.push({
          id,
          occurrenceKey: null,
          cycleId: point.id,
          keyTimeGroupId: marker.id,
          rootId: cycle.stableKey,
          name: point.label,
          description: point.description,
          atMs: dueAt.getTime(),
          timeLabel: formatClock12(marker.dueLocal) ?? marker.dueLocal,
          dateLabel: null,
          grain: point.keyPointGrain ?? "DEPARTMENT",
          tracking: point.occurrenceTracking ?? "NONE",
          selectable: false,
          plannedLabel: formatClock12(marker.dueLocal) ?? marker.dueLocal,
          confirmedCount: 0,
          denominator: 0,
          reviewCount: 0,
          tone: input.now.getTime() > dueAt.getTime() ? "elapsed" : "future",
          tagLabel: "Informational",
          cardDetail: formatClock12(marker.dueLocal) ?? marker.dueLocal,
          rooms: [],
        });
      }
    }

    detailGroups.sort((a, b) => a.atMs - b.atMs || a.name.localeCompare(b.name));
    return {
      id: cycle.stableKey,
      label: cycle.label,
      startMs: window.startsAt.getTime(),
      endMs: window.endsAt.getTime(),
      windowLabel: windowLabel(cycle.startLocal!, cycle.endLocal!),
      phases,
      groups: detailGroups,
    };
  });

  const locations = [...locationIds]
    .map((spaceId) => ({ spaceId, name: names.get(spaceId) || "Servery" }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.spaceId.localeCompare(b.spaceId));

  return {
    departmentId: input.departmentId,
    serviceDate: input.operationalDateKey,
    nowMs: input.now.getTime(),
    nowLabel: formatClock12(input.nowLocalHhMm) ?? input.nowLocalHhMm,
    nowLocalHhMm: input.nowLocalHhMm,
    facilityTimezone: input.facilityTimezone,
    locations,
    periods,
  };
}

export function applyClockLocationNames(
  detail: DashboardClockDetail,
  locationNames: readonly ClockLocationName[],
): DashboardClockDetail {
  const names = new Map(locationNames.map((row) => [row.spaceId, row.name]));
  if (names.size === 0) return detail;
  return {
    ...detail,
    locations: detail.locations.map((location) => ({
      ...location,
      name: names.get(location.spaceId) || location.name,
    })),
    periods: detail.periods.map((period) => ({
      ...period,
      groups: period.groups.map((group) => ({
        ...group,
        rooms: group.rooms.map((room) => ({
          ...room,
          name: names.get(room.spaceId) || room.name,
        })),
      })),
    })),
  };
}

export function clockDetailHasTargets(detail: DashboardClockDetail | null): boolean {
  if (!detail) return false;
  return detail.periods.some((period) => period.groups.some((group) => group.selectable));
}
