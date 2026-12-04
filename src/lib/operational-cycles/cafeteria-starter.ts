/**
 * Cafeteria Dining Rhythm starter (configuration-time only). Blueprint: docs/product/18_CAFETERIA_DINING.md.
 *
 * Four dayparts (Breakfast, Lunch, Dinner, Overnight). Each daypart exists twice, once for weekdays and
 * once for weekends, because weekday and weekend shapes differ. Each root has Opening, Service, and
 * Closing phases. No Key Points: station open and close times belong to Coverage, not to this rhythm.
 *
 * Hours are EXAMPLE placeholders. The facility edits them before publishing. Nothing is published
 * automatically, and nothing here names a station, a person, or a holiday. Holiday station sets are a
 * separate profile and are not built by this starter.
 *
 * Overnight crosses midnight. The Overnight root is `overnight: true`. Only the Service phase inside it
 * crosses midnight (22:30 to 05:30). The Opening and Closing phases are same-clock windows, so each is
 * `overnight: false`. The Closing phase sits on the morning side of midnight and belongs to the weekday
 * or weekend profile of that morning. Sunday night's overnight closes on Monday morning under the weekday
 * profile. The owner confirmed this placement.
 */

import type { OperationalCycleNodeKind, OperationalCycleType } from "@prisma/client";

import { projectCycleHierarchy } from "./cycle-hierarchy";

export type CafeteriaDefaultCyclePlan = {
  stableKey: string;
  parentStableKey: string | null;
  nodeKind: OperationalCycleNodeKind;
  label: string;
  description: string;
  cycleType: OperationalCycleType;
  displaySequence: number;
  startLocal: string | null;
  endLocal: string | null;
  overnight: boolean;
  applicableDaysOfWeek: number[];
  mealType: null;
  expectedMilestones: [];
  locationMode: "ALL_DEPARTMENT_UNITS";
  locationInheritFromParent?: boolean;
  occurrenceTracking?: "NONE" | "OPTIONAL" | "REQUIRED";
  keyPointGrain?: "DEPARTMENT" | "LOCATION";
  dueLocals?: string[];
};

export type CafeteriaStarterPreviewNode = {
  stableKey: string;
  label: string;
  children: Array<{ stableKey: string; label: string }>;
};

/** Day numbers follow the existing applicableDaysOfWeek convention: 0 = Sunday … 6 = Saturday. */
const WEEKDAYS = [1, 2, 3, 4, 5] as const;
const WEEKEND = [0, 6] as const;

type DaypartTemplate = {
  key: string;
  label: string;
  /** Example hours, facility-local HH:MM. */
  start: string;
  openEnd: string;
  closeStart: string;
  end: string;
  overnight: boolean;
  /** Display sequence on the weekday root. Weekend roots add WEEKEND_SEQUENCE_OFFSET. */
  sequence: number;
};

const DAYPARTS: readonly DaypartTemplate[] = [
  { key: "breakfast", label: "Breakfast", start: "07:00", openEnd: "07:30", closeStart: "10:00", end: "10:30", overnight: false, sequence: 10 },
  { key: "lunch", label: "Lunch", start: "11:00", openEnd: "11:30", closeStart: "13:30", end: "14:00", overnight: false, sequence: 20 },
  { key: "dinner", label: "Dinner", start: "16:30", openEnd: "17:00", closeStart: "19:00", end: "19:30", overnight: false, sequence: 30 },
  { key: "overnight", label: "Overnight", start: "22:00", openEnd: "22:30", closeStart: "05:30", end: "06:00", overnight: true, sequence: 40 },
];

const WEEKEND_SEQUENCE_OFFSET = 50;

type Profile = {
  prefix: "weekday" | "weekend";
  label: "Weekday" | "Weekend";
  days: readonly number[];
  sequenceOffset: number;
};

const PROFILES: readonly Profile[] = [
  { prefix: "weekday", label: "Weekday", days: WEEKDAYS, sequenceOffset: 0 },
  { prefix: "weekend", label: "Weekend", days: WEEKEND, sequenceOffset: WEEKEND_SEQUENCE_OFFSET },
];

/** A phase crosses midnight only when its own end time is earlier on the clock than its start. */
function isCrossMidnight(start: string, end: string): boolean {
  return end < start;
}

function daypartPlans(profile: Profile, daypart: DaypartTemplate): CafeteriaDefaultCyclePlan[] {
  const rootKey = `${profile.prefix}_${daypart.key}`;
  const rootSequence = daypart.sequence + profile.sequenceOffset;
  const base = {
    overnight: daypart.overnight,
    applicableDaysOfWeek: [...profile.days],
    mealType: null as null,
    expectedMilestones: [] as [],
    locationMode: "ALL_DEPARTMENT_UNITS" as const,
  };
  const rootLabel = `${profile.label} ${daypart.label}`;
  return [
    {
      ...base,
      stableKey: rootKey,
      parentStableKey: null,
      nodeKind: "PERIOD",
      label: rootLabel,
      description: `${daypart.label} operating period for ${profile.label.toLowerCase()}s. Example hours: set them for this cafeteria before publishing.`,
      cycleType: "CUSTOM",
      displaySequence: rootSequence,
      startLocal: daypart.start,
      endLocal: daypart.end,
    },
    {
      ...base,
      stableKey: `${rootKey}_opening`,
      parentStableKey: rootKey,
      nodeKind: "PERIOD",
      label: `${rootLabel} opening`,
      description: `${daypart.label} opening: stations are set up and readied.`,
      cycleType: "PREPARATION",
      displaySequence: rootSequence + 1,
      startLocal: daypart.start,
      endLocal: daypart.openEnd,
      overnight: false,
      locationInheritFromParent: true,
    },
    {
      ...base,
      stableKey: `${rootKey}_service`,
      parentStableKey: rootKey,
      nodeKind: "PERIOD",
      label: `${rootLabel} service`,
      description: `${daypart.label} service: stations are serving.`,
      cycleType: "SERVICE",
      displaySequence: rootSequence + 2,
      startLocal: daypart.openEnd,
      endLocal: daypart.closeStart,
      overnight: isCrossMidnight(daypart.openEnd, daypart.closeStart),
      locationInheritFromParent: true,
    },
    {
      ...base,
      stableKey: `${rootKey}_closing`,
      parentStableKey: rootKey,
      nodeKind: "PERIOD",
      label: `${rootLabel} closing`,
      description: `${daypart.label} closing: stations are broken down and cleaned.`,
      cycleType: "CLOSEOUT",
      displaySequence: rootSequence + 3,
      startLocal: daypart.closeStart,
      endLocal: daypart.end,
      overnight: false,
      locationInheritFromParent: true,
    },
  ];
}

/** Eight roots (four dayparts × weekday/weekend), each with three phases: 32 plans. */
export function buildCafeteriaDefaultCyclePlans(): CafeteriaDefaultCyclePlan[] {
  return PROFILES.flatMap((profile) =>
    DAYPARTS.flatMap((daypart) => daypartPlans(profile, daypart)),
  );
}

export function buildCafeteriaStarterPreview(): CafeteriaStarterPreviewNode[] {
  const plans = buildCafeteriaDefaultCyclePlans();
  const tree = projectCycleHierarchy(
    plans.map((plan) => ({
      stableKey: plan.stableKey,
      label: plan.label,
      parentStableKey: plan.parentStableKey,
      displaySequence: plan.displaySequence,
    })),
  );
  return tree.roots.map((root) => ({
    stableKey: root.stableKey,
    label: root.label,
    children: root.children.map((child) => ({
      stableKey: child.stableKey,
      label: child.label,
    })),
  }));
}

/** Starter plans not yet present by stableKey (labels ignored — rename-safe). */
export function cafeteriaStarterPlansToCreate(
  existingStableKeys: ReadonlySet<string>,
): CafeteriaDefaultCyclePlan[] {
  return buildCafeteriaDefaultCyclePlans().filter((plan) => !existingStableKeys.has(plan.stableKey));
}

export function cafeteriaStarterWouldCreateCount(existingStableKeys: ReadonlySet<string>): number {
  return cafeteriaStarterPlansToCreate(existingStableKeys).length;
}
