/**
 * Phase 7 template structure.
 * Repeating groups, calculations, and reusable sections are Catalog data.
 * A published snapshot copies them. Runtime does not read the component library.
 *
 * Evaluation order:
 * submitted scalar answers + repeat rows
 * → derived calculations
 * → rules / measurement standards
 * → persist canonical evidence
 * → inspection score ignores calculated fields unless a field is explicitly scored
 *
 * Offline sync does not assemble repeat rows. A template that requires rows
 * fails server validation on sync until the client sends the structured rows.
 */

import { implicitFieldOutOfStandard, validRecordDate, validRecordTime } from "./evidence-rules";
import type { TemplateFieldSnapshot } from "@/lib/operational-evidence/types";

export const MAX_REPEAT_ROWS = 40;

export const REPEAT_COLUMN_TYPES: ReadonlySet<string> = new Set([
  "SHORT_TEXT",
  "LONG_TEXT",
  "NUMBER",
  "TEMPERATURE",
  "YES_NO",
  "PASS_NEEDS_ATTENTION",
  "SINGLE_SELECT",
  "MULTI_SELECT",
  "DATE",
  "TIME",
  "COMPLIANCE",
  "OPTIONAL_COMMENT",
]);

export type RepeatColumnDefinition = {
  columnKey: string;
  label: string;
  fieldType: string;
  isRequired?: boolean;
  displaySequence: number;
  helpText?: string | null;
  unitLabel?: string | null;
  minNumber?: number | null;
  maxNumber?: number | null;
  allowedSelections?: string[];
  correctiveActionTrigger?: boolean;
  correctiveActionRequired?: boolean;
};

export type RepeatingGroupDefinition = {
  groupKey: string;
  label: string;
  helpText?: string | null;
  sectionKey?: string | null;
  minRows?: number;
  maxRows?: number;
  displaySequence: number;
  columns: RepeatColumnDefinition[];
};

export type CalculationExpression =
  | { op: "LITERAL"; value: number }
  | { op: "FIELD"; fieldKey: string }
  | { op: "ADD" | "SUBTRACT" | "MULTIPLY" | "DIVIDE"; left: CalculationExpression; right: CalculationExpression }
  | { op: "SUM" | "AVERAGE" | "MIN" | "MAX" | "COUNT"; groupKey: string; columnKey: string };

export type CalculationDefinition = {
  calculationKey: string;
  label: string;
  sectionKey?: string | null;
  unitLabel?: string | null;
  decimalPrecision?: number | null;
  expression: CalculationExpression;
};

export type RepeatCellInput = {
  columnKey: string;
  valueText?: string | null;
  valueNumber?: number | null;
  valueBoolean?: boolean | null;
  valueSelections?: string[];
};

export type RepeatRowInput = {
  groupKey: string;
  rowKey: string;
  rowSequence: number;
  cells: RepeatCellInput[];
};

export type RepeatValidation = {
  issues: Array<{ groupKey: string; rowKey: string; columnKey: string; message: string }>;
  errors: string[];
  outOfStandard: boolean;
  correctiveActionRequired: boolean;
  reasons: string[];
  rows: Array<{
    groupKey: string;
    rowKey: string;
    rowSequence: number;
    cells: Array<RepeatCellInput & { label: string; fieldType: string; outOfStandard: boolean; unitLabel: string | null }>;
  }>;
};

export function parseRepeatingGroups(raw: unknown): RepeatingGroupDefinition[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((row): row is RepeatingGroupDefinition => {
    if (!row || typeof row !== "object") return false;
    const group = row as RepeatingGroupDefinition;
    return typeof group.groupKey === "string" && Array.isArray(group.columns);
  });
}

export function parseCalculations(raw: unknown): CalculationDefinition[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((row): row is CalculationDefinition => {
    if (!row || typeof row !== "object") return false;
    const calc = row as CalculationDefinition;
    return typeof calc.calculationKey === "string" && calc.expression != null;
  });
}

export function validateRepeatingGroupsForPublish(groups: readonly RepeatingGroupDefinition[]): string[] {
  const errors: string[] = [];
  const keys = new Set<string>();
  for (const group of groups) {
    if (!group || typeof group.groupKey !== "string" || !Array.isArray(group.columns) ||
        typeof group.label !== "string" || !group.label.trim()) {
      errors.push("A repeating group needs a label, a stable key and columns.");
      continue;
    }
    if (!group.groupKey.trim() || group.groupKey !== group.groupKey.trim()) errors.push("A repeating group needs a stable key.");
    if (keys.has(group.groupKey)) errors.push(`Repeating group "${group.groupKey}" is duplicated.`);
    keys.add(group.groupKey);
    const maxRows = group.maxRows ?? MAX_REPEAT_ROWS;
    if (!Number.isInteger(maxRows) || !Number.isInteger(group.minRows ?? 0) || maxRows < 1) {
      errors.push(`${group.label} needs whole row limits and at least one possible row.`);
    }
    if (!group.columns.length) errors.push(`${group.label} needs a column.`);
    if (maxRows > MAX_REPEAT_ROWS) errors.push(`${group.label} allows more than ${MAX_REPEAT_ROWS} rows.`);
    if ((group.minRows ?? 0) < 0 || maxRows < (group.minRows ?? 0)) {
      errors.push(`${group.label} has an invalid row range.`);
    }
    const columns = new Set<string>();
    for (const column of group.columns) {
      if (!column || typeof column.columnKey !== "string" ||
          typeof column.label !== "string" || !column.label.trim() ||
          [column.isRequired, column.correctiveActionRequired, column.correctiveActionTrigger]
            .some((flag) => flag != null && typeof flag !== "boolean")) {
        errors.push(`${group.label} has an invalid column.`);
        continue;
      }
      if (!column.columnKey.trim() || column.columnKey !== column.columnKey.trim()) errors.push(`${group.label} has a column without a key.`);
      if (columns.has(column.columnKey)) errors.push(`${group.label} repeats column "${column.columnKey}".`);
      columns.add(column.columnKey);
      if ((column.minNumber != null && !Number.isFinite(column.minNumber)) ||
          (column.maxNumber != null && !Number.isFinite(column.maxNumber)) ||
          (column.minNumber != null && column.maxNumber != null && column.minNumber > column.maxNumber)) {
        errors.push(`${group.label} · ${column.label} has an invalid measurement range.`);
      }
      if (column.fieldType === "SINGLE_SELECT" || column.fieldType === "MULTI_SELECT") {
        const options = column.allowedSelections;
        if (!Array.isArray(options) || !options.length ||
            options.some((v) => typeof v !== "string" || !v.trim() || v !== v.trim()) ||
            new Set(options).size !== options.length) {
          errors.push(`${group.label} · ${column.label} needs distinct, nonblank choices.`);
        }
      }
      if (!REPEAT_COLUMN_TYPES.has(column.fieldType)) {
        errors.push(`${group.label} column "${column.label}" cannot use ${column.fieldType} in a row.`);
      }
    }
  }
  return errors;
}

/** Validate the storage channel as well as its value, including optional answers.
 * Zero and false are evidence. A missing cell is distinct from an explicit N/A. */
function checkRepeatCell(column: RepeatColumnDefinition, cell?: RepeatCellInput) {
  const text = cell?.valueText;
  const number = cell?.valueNumber;
  const flag = cell?.valueBoolean;
  const choices = cell?.valueSelections;
  if ((text != null && typeof text !== "string") ||
      (number != null && !Number.isFinite(number)) ||
      (flag != null && typeof flag !== "boolean") ||
      (choices != null && (!Array.isArray(choices) || choices.some((v) => typeof v !== "string" || !v.trim())))) {
    return "invalid";
  }
  const trimmed = text?.trim();
  const count = Number(Boolean(trimmed)) + Number(number != null) + Number(flag != null) + Number(Boolean(choices?.length));
  if (!count) return "empty";
  if (count !== 1) return "invalid";
  const valid = (() => {
    switch (column.fieldType) {
      case "NUMBER":
      case "TEMPERATURE": return number != null;
      case "YES_NO": return flag != null;
      case "PASS_NEEDS_ATTENTION": return trimmed === "PASS" || trimmed === "NEEDS_ATTENTION";
      case "COMPLIANCE": return trimmed === "COMPLIANT" || trimmed === "NON_COMPLIANT" || trimmed === "NOT_APPLICABLE";
      case "DATE": return Boolean(trimmed && validRecordDate(trimmed));
      case "TIME": return Boolean(trimmed && validRecordTime(trimmed));
      case "SINGLE_SELECT": return Boolean(trimmed && column.allowedSelections?.includes(trimmed));
      case "MULTI_SELECT": return Boolean(choices?.length && new Set(choices).size === choices.length &&
        choices.every((v) => column.allowedSelections?.includes(v)));
      case "SHORT_TEXT":
      case "LONG_TEXT":
      case "OPTIONAL_COMMENT": return Boolean(trimmed);
      default: return false;
    }
  })();
  return valid ? "provided" : "invalid";
}

function numericValue(cell: RepeatCellInput | undefined): number | null {
  if (!cell || cell.valueNumber == null || !Number.isFinite(cell.valueNumber)) return null;
  return cell.valueNumber;
}

export function validateRepeatSubmission(input: {
  groups: readonly RepeatingGroupDefinition[];
  rows: readonly RepeatRowInput[];
}): RepeatValidation {
  const errors = validateRepeatingGroupsForPublish(input.groups);
  const issues: RepeatValidation["issues"] = [];
  const reasons: string[] = [];
  const normalized: RepeatValidation["rows"] = [];
  const invalid = () => ({ errors, issues, reasons, rows: [], outOfStandard: false, correctiveActionRequired: false });
  if (!Array.isArray(input.rows) || input.rows.length > input.groups.length * MAX_REPEAT_ROWS) {
    errors.push(input.groups.length ? "Check the number of repeated readings." : "Unknown repeating group.");
    return invalid();
  }
  if (errors.length) return invalid();
  const known = new Map(input.groups.map((group) => [group.groupKey, group]));
  const byGroup = new Map<string, RepeatRowInput[]>();
  const seenRows = new Set<string>();
  const positions = new Set<string>();
  for (const row of input.rows) {
    const group = known.get(row?.groupKey);
    if (!group || !Array.isArray(row.cells)) {
      errors.push("Unknown repeating group or invalid row.");
      continue;
    }
    const identity = JSON.stringify([group.groupKey, row.rowKey]);
    const position = JSON.stringify([group.groupKey, row.rowSequence]);
    if (typeof row.rowKey !== "string" || !row.rowKey.trim() || row.rowKey !== row.rowKey.trim() ||
        seenRows.has(identity) || !Number.isSafeInteger(row.rowSequence) ||
        row.rowSequence < 1 || row.rowSequence > 2147483647 || positions.has(position)) {
      errors.push(`${group.label} needs distinct row keys and positions.`);
      continue;
    }
    seenRows.add(identity);
    positions.add(position);
    const valid = new Set(group.columns.map((c) => c.columnKey));
    const used = new Set<string>();
    for (const cell of row.cells) {
      if (!valid.has(cell?.columnKey) || used.has(cell.columnKey)) {
        errors.push(`${group.label} has an unknown or duplicate column.`);
        break;
      }
      used.add(cell.columnKey);
    }
    byGroup.set(row.groupKey, [...(byGroup.get(row.groupKey) ?? []), row]);
  }
  if (errors.length) return invalid();
  let correctiveActionRequired = false;
  for (const group of input.groups) {
    const rows = (byGroup.get(group.groupKey) ?? []).slice().sort((a, b) => a.rowSequence - b.rowSequence);
    const maxRows = group.maxRows ?? MAX_REPEAT_ROWS;
    const minRows = group.minRows ?? 0;
    if (rows.length < minRows) errors.push(`${group.label} requires at least ${minRows} row${minRows === 1 ? "" : "s"}.`);
    if (rows.length > maxRows) errors.push(`${group.label} allows at most ${maxRows} rows.`);
    rows.forEach((row, index) => {
      const label = `${group.label} · row ${index + 1}`;
      const inputs = new Map(row.cells.map((cell) => [cell.columnKey, cell]));
      let populated = false;
      const cells = group.columns.map((column) => {
        const raw = inputs.get(column.columnKey);
        const state = checkRepeatCell(column, raw);
        const required = column.isRequired === true && column.fieldType !== "OPTIONAL_COMMENT";
        if (state === "invalid" || (state === "empty" && required)) {
          const message = state === "invalid" ? `Check the answer for ${column.label}.` : `Enter ${column.label}.`;
          errors.push(`${label} · ${message}`);
          issues.push({ groupKey: group.groupKey, rowKey: row.rowKey, columnKey: column.columnKey, message });
        }
        if (state === "provided") populated = true;
        const cell = state === "provided" ? raw : undefined;
        const numeric = column.fieldType === "NUMBER" || column.fieldType === "TEMPERATURE";
        // Existing repeated measurement bounds always flag excursions, even on older versions
        // without an explicit trigger. Other decisions use the scalar rule evaluator.
        const flagged = Boolean(cell && implicitFieldOutOfStandard({
          fieldKey: column.columnKey, fieldType: column.fieldType as TemplateFieldSnapshot["fieldType"],
          minNumber: column.minNumber ?? null, maxNumber: column.maxNumber ?? null,
          correctiveActionTrigger: numeric || column.correctiveActionTrigger === true || column.correctiveActionRequired === true,
        }, { ...cell, fieldKey: column.columnKey }));
        if (flagged) {
          if (column.correctiveActionRequired) correctiveActionRequired = true;
          const unit = column.unitLabel ? ` ${column.unitLabel}` : "";
          const range = column.minNumber != null && column.maxNumber != null ? `${column.minNumber}–${column.maxNumber}`
            : column.minNumber != null ? `≥ ${column.minNumber}` : `≤ ${column.maxNumber}`;
          const result = numeric ? `${cell?.valueNumber}${unit} · expected ${range}${unit}`
            : column.fieldType === "YES_NO" ? "No"
            : column.fieldType === "COMPLIANCE" ? "Non-compliant" : "Needs attention";
          reasons.push(`${label} · ${column.label} · ${result}.`);
        }
        return {
          columnKey: column.columnKey, label: column.label, fieldType: column.fieldType,
          unitLabel: column.unitLabel ?? null, valueText: cell?.valueText?.trim() || null,
          valueNumber: cell?.valueNumber ?? null, valueBoolean: cell?.valueBoolean ?? null,
          valueSelections: cell?.valueSelections ?? [], outOfStandard: flagged,
        };
      });
      if (!populated && !issues.some((i) => i.groupKey === group.groupKey && i.rowKey === row.rowKey)) {
        errors.push(`${label} · Add an answer or remove the empty row.`);
      }
      normalized.push({ groupKey: row.groupKey, rowKey: row.rowKey, rowSequence: row.rowSequence, cells });
    });
  }
  return { errors, issues, outOfStandard: reasons.length > 0, correctiveActionRequired, reasons, rows: normalized };
}

export function roundCalculated(value: number, precision: number): number {
  const places = Math.max(0, Math.min(6, precision));
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

type CalcContext = {
  scalars: ReadonlyMap<string, number | null>;
  rows: readonly RepeatRowInput[];
  calculations: ReadonlyMap<string, CalculationDefinition>;
  stack: string[];
};

function evalExpression(expression: CalculationExpression, context: CalcContext): number | null {
  switch (expression.op) {
    case "LITERAL":
      return Number.isFinite(expression.value) ? expression.value : null;
    case "FIELD":
      return context.scalars.get(expression.fieldKey) ?? null;
    case "ADD":
    case "SUBTRACT":
    case "MULTIPLY":
    case "DIVIDE": {
      const left = evalExpression(expression.left, context);
      const right = evalExpression(expression.right, context);
      if (left == null || right == null) return null;
      if (expression.op === "ADD") return left + right;
      if (expression.op === "SUBTRACT") return left - right;
      if (expression.op === "MULTIPLY") return left * right;
      if (right === 0) return null;
      return left / right;
    }
    case "SUM":
    case "AVERAGE":
    case "MIN":
    case "MAX":
    case "COUNT": {
      const numbers = context.rows
        .filter((row) => row.groupKey === expression.groupKey)
        .map((row) => numericValue(row.cells.find((cell) => cell.columnKey === expression.columnKey)))
        .filter((value): value is number => value != null);
      if (expression.op === "COUNT") return numbers.length;
      if (numbers.length === 0) return null;
      if (expression.op === "SUM") return numbers.reduce((sum, value) => sum + value, 0);
      if (expression.op === "MIN") return Math.min(...numbers);
      if (expression.op === "MAX") return Math.max(...numbers);
      return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    }
    default:
      return null;
  }
}

export type CalculatedResult = {
  calculationKey: string;
  label: string;
  unitLabel: string | null;
  value: number | null;
  display: string;
};

export function evaluateCalculations(input: {
  calculations: readonly CalculationDefinition[];
  scalars?: ReadonlyMap<string, number | null>;
  rows: readonly RepeatRowInput[];
}): CalculatedResult[] {
  const byKey = new Map(input.calculations.map((row) => [row.calculationKey, row]));
  return input.calculations.map((calculation) => {
    const raw = evalExpression(calculation.expression, {
      scalars: input.scalars ?? new Map(),
      rows: input.rows,
      calculations: byKey,
      stack: [],
    });
    const precision = calculation.expression.op === "COUNT" ? 0 : (calculation.decimalPrecision ?? 1);
    const value = raw == null ? null : roundCalculated(raw, precision);
    const unit = calculation.unitLabel ? ` ${calculation.unitLabel}` : "";
    return {
      calculationKey: calculation.calculationKey,
      label: calculation.label,
      unitLabel: calculation.unitLabel ?? null,
      value,
      display: value == null ? "—" : `${value}${unit}`,
    };
  });
}

function expressionRefs(expression: CalculationExpression, into: Set<string>) {
  if (expression.op === "FIELD" && expression.fieldKey.startsWith("calc:")) into.add(expression.fieldKey.slice(5));
  if ("left" in expression) {
    expressionRefs(expression.left, into);
    expressionRefs(expression.right, into);
  }
}

export function calculationCycleErrors(calculations: readonly CalculationDefinition[]): string[] {
  const refs = new Map<string, string[]>();
  for (const calculation of calculations) {
    const keys = new Set<string>();
    expressionRefs(calculation.expression, keys);
    refs.set(calculation.calculationKey, [...keys]);
  }
  const errors: string[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function walk(key: string) {
    if (visited.has(key)) return;
    if (visiting.has(key)) {
      errors.push(`Calculation "${key}" refers to itself.`);
      return;
    }
    visiting.add(key);
    for (const next of refs.get(key) ?? []) {
      if (next === key || visiting.has(next)) errors.push(`Calculation "${key}" has a circular reference.`);
      else walk(next);
    }
    visiting.delete(key);
    visited.add(key);
  }
  for (const key of refs.keys()) walk(key);
  return [...new Set(errors)];
}

export type ReusableStructure = {
  sections?: Array<{
    sectionKey: string;
    label: string;
    description?: string | null;
    displaySequence: number;
    sourceComponentStableKey?: string | null;
    sourceComponentVersion?: number | null;
  }>;
  fields?: Array<{ fieldKey: string; label: string; fieldType: string; [key: string]: unknown }>;
  rules?: Array<{ sourceFieldKey: string; actions: Array<{ targetFieldKey?: string | null }> }>;
  groups?: RepeatingGroupDefinition[];
  calculations?: CalculationDefinition[];
};

function freshKey(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

export function materializeReusableStructure(input: {
  componentStableKey: string;
  componentVersion: number;
  structure: ReusableStructure;
  existingFieldKeys: readonly string[];
  existingSectionKeys: readonly string[];
}): ReusableStructure {
  const fieldTaken = new Set(input.existingFieldKeys);
  const sectionTaken = new Set(input.existingSectionKeys);
  const fieldMap = new Map<string, string>();
  const fields = (input.structure.fields ?? []).map((field) => {
    const next = freshKey(field.fieldKey, fieldTaken);
    fieldTaken.add(next);
    fieldMap.set(field.fieldKey, next);
    return { ...field, fieldKey: next };
  });
  const remap = (key: string | null | undefined) => (key && fieldMap.has(key) ? fieldMap.get(key)! : key);
  const sections = (input.structure.sections ?? []).map((section) => {
    const next = freshKey(section.sectionKey, sectionTaken);
    sectionTaken.add(next);
    return {
      ...section,
      sectionKey: next,
      sourceComponentStableKey: input.componentStableKey,
      sourceComponentVersion: input.componentVersion,
    };
  });
  return {
    sections,
    fields,
    rules: (input.structure.rules ?? []).map((rule) => ({
      ...rule,
      sourceFieldKey: remap(rule.sourceFieldKey) ?? rule.sourceFieldKey,
      actions: rule.actions.map((action) => ({ ...action, targetFieldKey: remap(action.targetFieldKey) })),
    })),
    groups: input.structure.groups ?? [],
    calculations: input.structure.calculations ?? [],
  };
}

export function formatRepeatDetail(validation: RepeatValidation): string[] {
  return validation.rows.map((row, index) => {
    const cells = row.cells
      .map((cell) => {
        const value = cell.valueNumber ?? cell.valueText ?? (cell.valueBoolean == null ? cell.valueSelections?.join(", ") ?? "" : cell.valueBoolean ? "Yes" : "No");
        const unit = cell.unitLabel && cell.valueNumber != null ? ` ${cell.unitLabel}` : "";
        const mark = cell.outOfStandard ? " — Out of standard" : cell.valueNumber != null ? " — In standard" : "";
        return `${value}${unit}${mark}`;
      })
      .filter(Boolean)
      .join(" — ");
    return `${index + 1}. ${cells}`;
  });
}

export function repeatLogBookSummary(input: {
  rowCount: number;
  exceptionCount: number;
}): string | null {
  if (input.rowCount === 0) return null;
  const exception = input.exceptionCount > 0 ? ` · ${input.exceptionCount} exception${input.exceptionCount === 1 ? "" : "s"}` : "";
  return `${input.rowCount} reading${input.rowCount === 1 ? "" : "s"}${exception}`;
}

/** A malformed or incomplete row should never produce a plausible partial aggregate. */
export function draftCalculations(input: {
  calculations: readonly CalculationDefinition[];
  visibleKeys: ReadonlySet<string>;
  values: readonly { fieldKey: string; valueNumber?: number | null }[];
  repeat: RepeatValidation;
}) {
  const scalars = new Map(input.values.filter((answer) => input.visibleKeys.has(answer.fieldKey))
    .map((answer) => [answer.fieldKey, Number.isFinite(answer.valueNumber) ? answer.valueNumber ?? null : null] as const));
  if (input.repeat.errors.length) return [];
  return evaluateCalculations({ calculations: input.calculations, rows: input.repeat.rows, scalars });
}
