import { placeKey, type PreviewPlace } from "./comparison";

export const MANAGER_CALENDAR_VIEWS = ["Week", "Month", "Day"] as const;
export type ManagerCalendarView = (typeof MANAGER_CALENDAR_VIEWS)[number];
export type ManagerCalendarQuery = Record<string, string | string[] | undefined>;

const ALLOWED = new Set(["date", "view", "place"]);
const DATE = /^[1-9]\d{3}-\d{2}-\d{2}$/;
const PLACE = /^(UNIT|SPACE):[^\s:][^:]*$/;

export function managerCalendarEnabled(...values: [] | [string | undefined]): boolean {
  const value = values.length ? values[0] : process.env.VSSYL_MANAGER_CALENDAR_ENABLED;
  return value === "true";
}

export function showManagerCalendarLink(mayEnterPreview: boolean, enabled = managerCalendarEnabled()): boolean {
  return enabled && mayEnterPreview;
}

function single(value: string | string[] | undefined): string | undefined | "invalid" {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") return "invalid";
  return value;
}

export function readManagerCalendarQuery(query: ManagerCalendarQuery):
  | { status: "ok"; date?: string; view: ManagerCalendarView; place: string | null }
  | { status: "invalid" } {
  if (!query || typeof query !== "object" || Array.isArray(query)) return { status: "invalid" };
  for (const key of Object.keys(query)) {
    if (!ALLOWED.has(key) && query[key] !== undefined) return { status: "invalid" };
  }
  const date = single(query.date);
  const view = single(query.view);
  const place = single(query.place);
  if (date === "invalid" || view === "invalid" || place === "invalid") return { status: "invalid" };
  if (date !== undefined && !DATE.test(date)) return { status: "invalid" };
  if (view !== undefined && !MANAGER_CALENDAR_VIEWS.includes(view as ManagerCalendarView)) {
    return { status: "invalid" };
  }
  if (place !== undefined && place !== null && !PLACE.test(place)) return { status: "invalid" };
  return {
    status: "ok",
    date,
    view: (view as ManagerCalendarView | undefined) ?? "Week",
    place: place ?? null,
  };
}

export function authorizedPlace(
  places: readonly PreviewPlace[],
  requested: string | null,
): PreviewPlace | null | "invalid" {
  const keys = places.map(placeKey);
  if (new Set(keys).size !== keys.length) return "invalid";
  if (requested === null) return null;
  const matches = places.filter((place) => placeKey(place) === requested);
  return matches.length === 1 ? matches[0]! : "invalid";
}
