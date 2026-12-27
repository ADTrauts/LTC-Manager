type WithoutEvidence = { state: "denied" | "unavailable" | "stale" | "partial" | "empty" };
type Verified<Facts, Source> = { state: "verified"; facts: Facts; source: Source };

/** Request-scoped, internal to Vssyl. Only a verified result carries facts or a destination. */
export type ExplanationEvidence<Facts, Source> =
  | WithoutEvidence
  | (Verified<Facts, Source> & { observedAt: string });

/**
 * Check access on each request. The owner supplies the scoped read and a narrow projection.
 * Empty requires a complete, authorized query proving an empty set. Missing detail cannot
 * establish emptiness. Never relay exception text or reuse an earlier answer on failure.
 */
export async function readExplanationEvidence<Scope, Rows, Facts, Source>(reader: {
  authorize: () => Promise<Scope | null>;
  read: (scope: Scope) => Promise<Rows>;
  project: (scope: Scope, rows: Rows, observedAt: Date) => Verified<Facts, Source> | WithoutEvidence;
  now: () => Date;
}): Promise<ExplanationEvidence<Facts, Source>> {
  try {
    const scope = await reader.authorize();
    if (scope == null) return { state: "denied" };
    const rows = await reader.read(scope);
    const observedAt = reader.now();
    const result = reader.project(scope, rows, observedAt);
    if (result.state !== "verified") return { state: result.state };
    return {
      state: "verified",
      facts: result.facts,
      source: result.source,
      observedAt: observedAt.toISOString(),
    };
  } catch {
    return { state: "unavailable" };
  }
}
