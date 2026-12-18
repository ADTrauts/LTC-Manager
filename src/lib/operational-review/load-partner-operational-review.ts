import type { Prisma, PrismaClient } from "@prisma/client";

import {
  loadOperationalReviewDay,
  loadOperationalReviewRange,
  presentOperationalReviewDay,
  presentOperationalReviewRange,
  type OperationalReviewDayPresentation,
  type OperationalReviewRangePresentation,
} from "@/lib/operational-review";

type Db = PrismaClient | Prisma.TransactionClient;

function rewriteEvidenceHref<T extends { recordId: string | null; recordHref: string | null }>(row: T): T {
  return {
    ...row,
    recordHref: row.recordId ? `/partner/logs/records/${row.recordId}` : null,
  };
}

/** Partner Review never links into internal Audit, Locations, Assets, or Work Orders. */
export function presentPartnerReviewDay(
  day: OperationalReviewDayPresentation,
): OperationalReviewDayPresentation {
  const summaryItems = day.summaryItems.filter((item) => item.id !== "work-orders" && item.id !== "preventive-maintenance-open");
  const unavailableDomains = day.unavailableDomains.filter(
    (item) => item.id !== "work-orders-unavailable" && item.id !== "preventive-maintenance-unavailable",
  );
  const empty = day.emptyWithoutWorkOrders ?? day.empty;
  return {
    ...day,
    empty,
    quiet: !empty && !summaryItems.length && !unavailableDomains.length,
    workOrders: null,
    preventiveMaintenance: null,
    summaryItems,
    unavailableDomains,
    locations: day.locations.map((location) => ({ ...location, currentLocationHref: null })),
    evidence: {
      ...day.evidence,
      attention: day.evidence.attention.map(rewriteEvidenceHref),
      completed: day.evidence.completed.map(rewriteEvidenceHref),
    },
    assets: {
      rows: day.assets.rows.map((row) => ({ ...row, href: "" })),
    },
  };
}

export function presentPartnerReviewRange(
  range: OperationalReviewRangePresentation,
): OperationalReviewRangePresentation {
  const presentedDays = range.presentedDays.map(presentPartnerReviewDay);
  const summaryItems = range.summaryItems.filter(
    (item) => item.id !== "work-orders" && item.id !== "preventive-maintenance-open",
  );
  const unavailableItems = range.unavailableItems.filter(
    (item) => item.id !== "work-orders-unavailable" && item.id !== "preventive-maintenance-unavailable",
  );
  const empty = presentedDays.every((day) => day.empty) && !summaryItems.length && !unavailableItems.length;
  // Daily labels were already formatted for the internal view. Rebuild from permitted facts.
  const days = presentedDays.map((day) => ({
    serviceDate: day.serviceDate,
    serviceDateLabel: day.serviceDateLabel,
    href: `/partner/reports?date=${day.serviceDate}`,
    quiet: day.quiet,
    empty: day.empty,
    exceptionLabels: day.summaryItems.map((item) => item.label),
    unavailableLabels: day.unavailableDomains.map((item) => item.label),
  }));
  const correctiveDates = new Set(range.correctiveDays.map((day) => day.serviceDate));
  return {
    ...range,
    workOrders: null,
    preventiveMaintenance: null,
    summaryItems,
    unavailableItems,
    empty,
    quiet: range.workOrders
      ? !empty && !summaryItems.length && !unavailableItems.length && days.every((day) => day.quiet || day.empty)
      : range.quiet,
    days,
    correctiveDays: days.filter((day) => correctiveDates.has(day.serviceDate)),
    presentedDays,
  };
}

export async function loadPartnerOperationalReview(input: {
  client: Db;
  facilityId: string;
  departmentId: string;
  date?: string | null;
  start?: string | null;
  end?: string | null;
  now?: Date;
}): Promise<
  | { mode: "day"; presentation: OperationalReviewDayPresentation; todayKey: string }
  | {
      mode: "range";
      presentation: OperationalReviewRangePresentation | null;
      todayKey: string;
      validationMessage: string | null;
      start: string;
      end: string;
    }
> {
  const departmentId = input.departmentId.trim();
  if (!departmentId) {
    throw new Error("Partner Review requires one Department.");
  }
  const start = input.start?.trim() ?? "";
  const end = input.end?.trim() ?? "";
  if (start && end && start !== end) {
    const loaded = await loadOperationalReviewRange({
      client: input.client,
      facilityId: input.facilityId,
      departmentId,
      startServiceDate: start,
      endServiceDate: end,
      now: input.now,
      omitFacilityWideFacts: true,
    });
    if (!loaded.ok) {
      return {
        mode: "range",
        presentation: null,
        todayKey: loaded.todayKey,
        validationMessage: loaded.validation.message,
        start: start || loaded.todayKey,
        end: end || loaded.todayKey,
      };
    }
    return {
      mode: "range",
      presentation: presentPartnerReviewRange(presentOperationalReviewRange(loaded.model)),
      todayKey: loaded.model.todayKey,
      validationMessage: null,
      start: loaded.model.startServiceDate,
      end: loaded.model.endServiceDate,
    };
  }

  const loaded = await loadOperationalReviewDay({
    client: input.client,
    facilityId: input.facilityId,
    departmentId,
    serviceDate: input.date || start || end || undefined,
    now: input.now,
    omitFacilityWideFacts: true,
  });
  return {
    mode: "day",
    todayKey: loaded.facts.todayKey,
    presentation: presentPartnerReviewDay(
      presentOperationalReviewDay(loaded.model, { todayKey: loaded.facts.todayKey }),
    ),
  };
}
