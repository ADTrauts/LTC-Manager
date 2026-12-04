// These are the only fields shared with the server. A personal explanation belongs to the browser fragment.
export const previewQueryFields = [
  "date",
  "occurrenceId",
  "revision",
  "placeKey",
  "ordinaryPeriodId",
  "alternativePeriodId",
  "basis",
] as const;
export type CalendarPreviewQuery = Partial<Record<(typeof previewQueryFields)[number], string>>;
