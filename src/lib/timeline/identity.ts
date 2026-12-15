/** Dated Key Point expectation. The expectation row is the occurrence. A time edit keeps this key. */
export function establishedKeyPointOccurrenceKey(input: {
  serviceDate: string;
  expectationId: string;
}): string {
  return `key-point:${input.serviceDate}:${input.expectationId}`;
}

/** Dashboard progress line for one published Key Point group on one service date. */
export function keyPointGroupOccurrenceKey(input: {
  serviceDate: string;
  cycleId: string;
  keyTimeGroupId: string;
}): string {
  return `key-point-group:${input.serviceDate}:${input.cycleId}:${input.keyTimeGroupId}`;
}

/** One repair. A deadline edit, hold, reassignment, or clock change keeps this key. */
export function workOrderOccurrenceKey(repairId: string): string {
  return `work-order:${repairId}`;
}

/**
 * Read-only Calendar forecast. Distinct from an established expectation key.
 * Carries the published version so a later publish does not reuse the old forecast.
 */
export function forecastKeyPointIdentity(input: {
  serviceDate: string;
  cycleId: string;
  version: number;
  spaceId: string | null;
  dueLocal: string;
}): string {
  const place = input.spaceId ?? "department";
  return `forecast:key-point:${input.serviceDate}:${input.cycleId}:v${input.version}:${place}:${input.dueLocal}`;
}
