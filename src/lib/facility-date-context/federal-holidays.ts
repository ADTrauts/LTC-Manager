import { toServiceDateKey } from "@/lib/operational-time/service-date";

export type FederalHolidayReference = {
  id: string;
  classificationKey: string;
  label: string;
  serviceDate: string;
  kind: "actual" | "observed";
  relatedId: string | null;
};

// Nationwide holidays since Juneteenth was added in 2021. Weekend observance follows
// the standard Monday–Friday federal schedule. Facilities choose their own observance.
function actualHolidays(year: number): Array<[string, string, Date]> {
  const date = (month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
  function weekday(month: number, dayOfWeek: number, week: number) {
    const first = date(month, 1).getUTCDay();
    return date(month, 1 + (dayOfWeek - first + 7) % 7 + 7 * (week - 1));
  }
  const lastMayDay = date(5, 31);
  return [
    ["new-year", "New Year’s Day", date(1, 1)],
    ["martin-luther-king", "Birthday of Martin Luther King, Jr.", weekday(1, 1, 3)],
    ["washington", "Washington’s Birthday", weekday(2, 1, 3)],
    ["memorial", "Memorial Day", date(5, 31 - (lastMayDay.getUTCDay() + 6) % 7)],
    ["juneteenth", "Juneteenth National Independence Day", date(6, 19)],
    ["independence", "Independence Day", date(7, 4)],
    ["labor", "Labor Day", weekday(9, 1, 1)],
    ["columbus", "Columbus Day", weekday(10, 1, 2)],
    ["veterans", "Veterans Day", date(11, 11)],
    ["thanksgiving", "Thanksgiving Day", weekday(11, 4, 4)],
    ["christmas", "Christmas Day", date(12, 25)],
  ];
}

function referencesByHolidayYear(year: number): FederalHolidayReference[] {
  if (!Number.isInteger(year) || year < 2021 || year > 9999) return [];
  const references: FederalHolidayReference[] = [];
  for (const [key, label, actual] of actualHolidays(year)) {
    const classificationKey = `us-federal:${key}`;
    const identity = `${classificationKey}:${year}`;
    const actualId = `${identity}:actual`;
    const observedId = `${identity}:observed`;
    const day = actual.getUTCDay();
    const weekend = day === 0 || day === 6;
    references.push({
      id: actualId, classificationKey, label, serviceDate: toServiceDateKey(actual),
      kind: "actual", relatedId: weekend ? observedId : null,
    });
    if (weekend) {
      const observed = new Date(actual);
      observed.setUTCDate(actual.getUTCDate() + (day === 6 ? -1 : 1));
      references.push({
        id: observedId, classificationKey, label, serviceDate: toServiceDateKey(observed),
        kind: "observed", relatedId: actualId,
      });
    }
  }
  return references;
}

export function federalHolidayReferencesForYear(year: number): FederalHolidayReference[] {
  if (!Number.isInteger(year) || year < 2021 || year > 9999) return [];
  // The following New Year's Day can be observed on December 31 in this civil year.
  return [...referencesByHolidayYear(year), ...referencesByHolidayYear(year + 1)]
    .filter((entry) => entry.serviceDate.startsWith(`${year}-`))
    .sort((left, right) => left.serviceDate.localeCompare(right.serviceDate));
}

export function federalHolidayReferenceById(id: string): FederalHolidayReference | null {
  const match = /^us-federal:[a-z-]+:(\d{4}):(actual|observed)$/.exec(id);
  if (!match) return null;
  return referencesByHolidayYear(Number(match[1])).find((reference) => reference.id === id) ?? null;
}
