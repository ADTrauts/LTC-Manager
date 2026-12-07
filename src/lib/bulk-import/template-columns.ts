/**
 * Downloadable import columns.
 * Canonical field keys stay stable (`neighborhood` is still the stored field).
 * Templates show Wing, and a trailing * marks a column that every row must fill.
 * Parsers accept the old header, the new header, and the asterisk.
 */

export function canonicalColumnField(header: string): string {
  const bare = header.trim().replace(/\*+$/, "");
  const compact = bare.toLowerCase().replace(/[\s_]+/g, "");
  if (compact === "wing" || compact === "unit" || compact === "neighborhoodunit") {
    return "neighborhood";
  }
  return bare;
}

export function templateColumnName(field: string, required: ReadonlySet<string>): string {
  const label = field === "neighborhood" ? "wing" : field;
  return required.has(field) ? `${label}*` : label;
}

export function templateColumnNames(
  fields: readonly string[],
  required: ReadonlySet<string>,
): string[] {
  return fields.map((field) => templateColumnName(field, required));
}
