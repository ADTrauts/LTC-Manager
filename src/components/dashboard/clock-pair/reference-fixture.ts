import type { ClockAttentionView } from "@/lib/dashboard/clock-attention";
import type { ClockPeriod, ClockRow, DashboardClockOverview } from "@/lib/dashboard/clock-overview";

const MENU = {
  id: "menu-setup",
  title: "Menu setup",
  detail: "Active menu has no linked cycles",
  note: "Food and Nutrition",
  tone: "cool" as const,
  icon: "food" as const,
  href: "/menus/sample",
};

const LIGHTHOUSE = {
  id: "room-lighthouse",
  title: "1B Lighthouse",
  detail: "Lunch service delayed",
  note: "Revised to 12:15 PM",
  tone: "org" as const,
  icon: "alert" as const,
  href: "/units/lighthouse",
};

const FRONT = {
  id: "room-front",
  title: "2C Front Park",
  detail: "Lunch service unconfirmed",
  note: "8m past plan",
  tone: "sand" as const,
  icon: "help" as const,
  href: "/units/front",
};

function row(partial: ClockRow): ClockRow {
  return partial;
}

function period(partial: ClockPeriod): ClockPeriod {
  return partial;
}

const breakfastRows = [
  row({ id: "b-ready", occurrenceKey: "b-ready", kind: "key", atMs: 460, timeLabel: "7:40 AM", name: "Servery ready", state: "done", fraction: "17 of 17", sequence: 1 }),
  row({ id: "b-start", occurrenceKey: "b-start", kind: "key", atMs: 465, timeLabel: "7:45 AM", name: "Service started", state: "done", fraction: "17 of 17", sequence: 2 }),
  row({ id: "b-due", occurrenceKey: "b-due", kind: "key", atMs: 555, timeLabel: "9:15 AM", name: "Breakfast due", state: "done", fraction: "17 of 17", sequence: 3 }),
  row({ id: "b-clean", occurrenceKey: "b-clean", kind: "phase", atMs: 555, timeLabel: "9:15 AM", name: "Cleanup", state: "elapsed", fraction: "Elapsed", sequence: 4 }),
];

function lunchRows(started: { fraction: string; state: ClockRow["state"] }, due: string, now: number): ClockRow[] {
  return [
    row({ id: "l-ready", occurrenceKey: "l-ready", kind: "key", atMs: 705, timeLabel: "11:45 AM", name: "Servery ready", state: "done", fraction: "17 of 17", sequence: 1 }),
    row({ id: "l-start", occurrenceKey: "l-start", kind: "key", atMs: 720, timeLabel: "12:00 PM", name: "Service started", state: started.state, fraction: started.fraction, sequence: 2 }),
    row({ id: "l-due", occurrenceKey: "l-due", kind: "key", atMs: 795, timeLabel: "1:15 PM", name: "Lunch due", state: "future", fraction: due, sequence: 3 }),
    row({ id: "l-clean", occurrenceKey: "l-clean", kind: "phase", atMs: 795, timeLabel: "1:15 PM", name: "Cleanup", state: "future", fraction: due, sequence: 4 }),
  ].filter(() => now >= 0);
}

const dinnerRows = [
  row({ id: "d-ready", occurrenceKey: "d-ready", kind: "key", atMs: 985, timeLabel: "4:25 PM", name: "Servery ready", state: "future", fraction: "In 4h 17m", sequence: 1 }),
  row({ id: "d-start", occurrenceKey: "d-start", kind: "key", atMs: 990, timeLabel: "4:30 PM", name: "Service started", state: "future", fraction: "In 4h 22m", sequence: 2 }),
  row({ id: "d-due", occurrenceKey: "d-due", kind: "key", atMs: 1065, timeLabel: "5:45 PM", name: "Dinner due", state: "future", fraction: "In 5h 37m", sequence: 3 }),
  row({ id: "d-clean", occurrenceKey: "d-clean", kind: "phase", atMs: 1065, timeLabel: "5:45 PM", name: "Cleanup", state: "future", fraction: "In 5h 37m", sequence: 4 }),
];

function overview(input: { nowLabel: string; nowMs: number; started: { fraction: string; state: ClockRow["state"] }; due: string }): DashboardClockOverview {
  const lunch = period({
    id: "lunch",
    label: "Lunch",
    windowLabel: "10:00 AM – 3:00 PM",
    durationMinutes: 300,
    paletteIndex: 1,
    icon: "sun",
    scene: 1,
    artworkMapped: true,
    isCurrent: true,
    allKeysComplete: input.started.fraction === "17 of 17",
    progress: (input.nowMs - 600) / 300,
    caption: "Service in progress",
    captionLive: true,
    rows: lunchRows(input.started, input.due, input.nowMs),
  });
  return {
    departmentId: "dietary",
    serviceDate: "2026-12-14",
    nowLabel: input.nowLabel,
    nowMs: input.nowMs,
    focusedPeriodId: "lunch",
    returnLabel: "Now",
    periods: [
      period({
        id: "breakfast",
        label: "Breakfast",
        windowLabel: "5:30 AM – 10:00 AM",
        durationMinutes: 270,
        paletteIndex: 0,
        icon: "sunrise",
        scene: 0,
        artworkMapped: true,
        isCurrent: false,
        allKeysComplete: true,
        progress: null,
        caption: "Ended",
        captionLive: false,
        rows: breakfastRows,
      }),
      lunch,
      period({
        id: "dinner",
        label: "Dinner",
        windowLabel: "3:30 PM – 8:00 PM",
        durationMinutes: 270,
        paletteIndex: 2,
        icon: "moon",
        scene: 2,
        artworkMapped: true,
        isCurrent: false,
        allKeysComplete: false,
        progress: null,
        caption: "Upcoming",
        captionLive: false,
        rows: dinnerRows,
      }),
    ],
    strip: [
      { kind: "period", id: "breakfast" },
      { kind: "period", id: "lunch" },
      { kind: "gap", id: "gap", title: "3:00 PM – 3:30 PM" },
      { kind: "period", id: "dinner" },
    ],
  };
}

export type ReferenceClockState = "lunch" | "breakfast" | "dinner" | "after" | "complete";

export function referenceClock(state: ReferenceClockState): { clock: DashboardClockOverview; attention: ClockAttentionView; selectedPeriodId: string } {
  const noon = state === "complete"
    ? overview({ nowLabel: "12:18 PM", nowMs: 738, started: { fraction: "17 of 17", state: "done" }, due: "In 57m" })
    : overview({
        nowLabel: "12:08 PM",
        nowMs: 728,
        started: state === "after" ? { fraction: "16 of 17", state: "delay" } : { fraction: "15 of 17", state: "delay" },
        due: "In 1h 7m",
      });
  const items = state === "complete" ? [MENU] : state === "after" ? [LIGHTHOUSE, MENU] : [LIGHTHOUSE, FRONT, MENU];
  return {
    clock: noon,
    selectedPeriodId: state === "breakfast" ? "breakfast" : state === "dinner" ? "dinner" : "lunch",
    attention: { state: "ready", message: null, total: items.length, items, warnings: [] },
  };
}
