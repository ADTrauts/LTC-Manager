"use client";

import { useId, useState } from "react";

import {
  MAX_REPEAT_ROWS,
  type RepeatCellInput,
  type RepeatColumnDefinition,
  type RepeatingGroupDefinition,
  type RepeatRowInput,
  type RepeatValidation,
} from "@/lib/canonical-logs/template-structure";
import { CanonicalEvidenceFieldControl, expectedRangeLabel } from "./canonical-evidence-field-control";

function newRowKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `row_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function emptyRow(group: RepeatingGroupDefinition, rowSequence: number, rowKey: string): RepeatRowInput {
  return {
    groupKey: group.groupKey,
    rowKey,
    rowSequence,
    cells: group.columns.map(({ columnKey }) => ({ columnKey })),
  };
}

/** Deterministic for hydration. Each group owns a separate set of blank, unanswered rows. */
export function initialRepeatRows(groups: readonly RepeatingGroupDefinition[]): RepeatRowInput[] {
  return groups.flatMap((group, index) =>
    Array.from({ length: Math.min(group.minRows ?? 0, MAX_REPEAT_ROWS) }, (_, i) =>
      emptyRow(group, i + 1, `row_initial_${index + 1}_${i + 1}`),
    ),
  );
}

function inputCell(column: RepeatColumnDefinition, raw: string, selections?: string[]): RepeatCellInput {
  const { columnKey, fieldType } = column;
  if (fieldType === "MULTI_SELECT") return { columnKey, valueSelections: selections ?? [] };
  if (fieldType === "YES_NO") {
    return { columnKey, valueBoolean: raw === "YES" ? true : raw === "NO" ? false : null };
  }
  if (fieldType === "NUMBER" || fieldType === "TEMPERATURE") {
    const text = raw.trim();
    if (!text) return { columnKey, valueNumber: null };
    const parsed = Number(text);
    // Keep malformed input visible. Validation must block it even in an optional column.
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || !Number.isFinite(parsed)) {
      return { columnKey, valueText: raw };
    }
    return { columnKey, valueNumber: parsed };
  }
  return { columnKey, valueText: raw };
}

function RepeatField({
  column, cell, onChange, disabled, error, flagged,
}: {
  column: RepeatColumnDefinition;
  cell?: RepeatCellInput;
  onChange: (value: RepeatCellInput) => void;
  disabled?: boolean;
  error?: string;
  flagged?: boolean;
}) {
  const id = useId();
  // Preserve the decimal point and trailing zeros while typing. A new cell object resets the draft.
  const [draft, setDraft] = useState<{ cell: RepeatCellInput; text: string } | null>(null);
  const numeric = column.fieldType === "NUMBER" || column.fieldType === "TEMPERATURE";
  const raw = numeric
    ? draft && draft.cell === cell ? draft.text : String(cell?.valueNumber ?? cell?.valueText ?? "")
    : column.fieldType === "YES_NO"
      ? cell?.valueBoolean == null ? "" : cell.valueBoolean ? "YES" : "NO"
      : cell?.valueText ?? "";
  const required = Boolean(column.isRequired && column.fieldType !== "OPTIONAL_COMMENT");
  const expected = numeric ? expectedRangeLabel(column) : null;
  const buttons = ["YES_NO", "COMPLIANCE", "PASS_NEEDS_ATTENTION"].includes(column.fieldType);
  const grouped = buttons || column.fieldType === "MULTI_SELECT";
  const message = error || (flagged ? "Outside standard" : null);
  const describedBy = [
    column.helpText && `${id}-help`,
    expected && `${id}-range`,
    message && `${id}-message`,
  ].filter(Boolean).join(" ") || undefined;
  const label = <>{column.label}{required ? <span> <span aria-hidden="true">*</span><span className="sr-only">required</span></span> : null}</>;
  return (
    <div
      className="min-w-0 space-y-1.5"
      role={grouped ? "group" : undefined}
      aria-labelledby={grouped ? `${id}-label` : undefined}
      aria-describedby={grouped ? describedBy : undefined}
      aria-invalid={grouped && error ? true : undefined}
    >
      {grouped ? (
        <span className="block text-sm font-semibold text-slate-900" id={`${id}-label`}>{label}</span>
      ) : (
        <label className="block text-sm font-semibold text-slate-900" htmlFor={id}>{label}</label>
      )}
      {column.helpText ? <p id={`${id}-help`} className="text-sm text-slate-600">{column.helpText}</p> : null}
      <CanonicalEvidenceFieldControl
        field={{ ...column, fieldKey: column.columnKey, isRequired: required, allowedSelections: column.allowedSelections ?? [] }}
        fieldId={id}
        raw={raw}
        selections={cell?.valueSelections ?? []}
        disabled={disabled}
        describedBy={describedBy}
        invalid={error ? true : undefined}
        onChange={(next) => {
          const text = next.raw ?? "";
          const updated = inputCell(column, text, next.selections);
          if (numeric) setDraft({ cell: updated, text });
          onChange(updated);
        }}
      />
      {buttons && !required && raw && !disabled ? (
        <button type="button" className="min-h-11 text-sm text-teal-800 underline" onClick={() => onChange({ columnKey: column.columnKey })}>
          Clear choice
        </button>
      ) : null}
      {expected ? <p id={`${id}-range`} className="text-sm text-slate-600">Expected {expected}</p> : null}
      {message ? (
        <p id={`${id}-message`} className={error ? "text-sm font-medium text-red-800" : "text-sm font-medium text-amber-900"}>
          {message}
        </p>
      ) : null}
    </div>
  );
}

export function CanonicalRepeatGroupControl(props: {
  groups: readonly RepeatingGroupDefinition[];
  rows: RepeatRowInput[];
  onChange: (rows: RepeatRowInput[]) => void;
  readOnly?: boolean;
  validation?: RepeatValidation;
  showErrors?: boolean;
}) {
  if (props.groups.length === 0) return null;
  return (
    <div className="@container space-y-5">
      {props.groups.map((group) => {
        const rows = props.rows
          .filter((row) => row.groupKey === group.groupKey)
          .sort((a, b) => a.rowSequence - b.rowSequence);
        const columns = [...group.columns].sort((a, b) => a.displaySequence - b.displaySequence);
        const max = Math.min(group.maxRows ?? MAX_REPEAT_ROWS, MAX_REPEAT_ROWS);
        const min = group.minRows ?? 0;
        function update(next: RepeatRowInput[]) {
          if (props.readOnly) return;
          props.onChange([
            ...props.rows.filter((row) => row.groupKey !== group.groupKey),
            ...next.map((row, i) => ({ ...row, rowSequence: i + 1 })),
          ]);
        }
        function move(index: number, offset: -1 | 1) {
          const to = index + offset;
          if (to < 0 || to >= rows.length) return;
          const next = rows.slice();
          [next[index], next[to]] = [rows[to]!, rows[index]!];
          update(next);
        }
        return (
          <section key={group.groupKey} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900">{group.label}</h3>
              <p aria-live="polite" className="text-sm text-slate-600 tabular-nums">
                {rows.length} of {max} rows{min ? ` · minimum ${min}` : ""}
              </p>
            </div>
            {group.helpText ? <p className="text-sm text-slate-600">{group.helpText}</p> : null}
            {rows.map((row, index) => {
              const result = props.validation?.rows.find((entry) =>
                entry.groupKey === group.groupKey && entry.rowKey === row.rowKey,
              );
              return (
                <fieldset key={row.rowKey} className="min-w-0 space-y-3 rounded-xl border border-[#cfdae3] bg-[#f6f9fb] px-3 pb-3 pt-2 sm:px-4">
                  <legend className="rounded-md bg-[#dff3ed] px-2.5 py-1 text-sm font-semibold text-[#0e645a]">
                    <span className="sr-only">{group.label} </span>Row {index + 1}
                  </legend>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4">
                    {columns.map((column) => {
                      const issue = props.showErrors && props.validation?.issues?.find((item) =>
                        item.groupKey === group.groupKey && item.rowKey === row.rowKey && item.columnKey === column.columnKey,
                      );
                      return (
                        <RepeatField
                          key={column.columnKey}
                          column={column}
                          cell={row.cells.find((item) => item.columnKey === column.columnKey)}
                          disabled={props.readOnly}
                          error={issue ? issue.message : undefined}
                          flagged={result?.cells.find((item) => item.columnKey === column.columnKey)?.outOfStandard}
                          onChange={(cell) => update(rows.map((item) => item.rowKey === row.rowKey
                            ? { ...item, cells: [...item.cells.filter((entry) => entry.columnKey !== cell.columnKey), cell] }
                            : item))}
                        />
                      );
                    })}
                  </div>
                  {!props.readOnly && (rows.length > min || rows.length > 1) ? (
                    <div className="flex flex-wrap items-center gap-x-2 border-t border-slate-200 pt-1 text-sm font-medium">
                      {rows.length > 1 ? (
                        <>
                          <button type="button" className="min-h-11 rounded-md px-2 text-teal-800 hover:bg-teal-50 disabled:text-slate-500" disabled={!index}
                            onClick={() => move(index, -1)}>Move up</button>
                          <button type="button" className="min-h-11 rounded-md px-2 text-teal-800 hover:bg-teal-50 disabled:text-slate-500" disabled={index === rows.length - 1}
                            onClick={() => move(index, 1)}>Move down</button>
                        </>
                      ) : null}
                      {rows.length > min ? (
                        <button type="button" className="ml-auto min-h-11 rounded-md px-2 text-red-800 hover:bg-red-50"
                          onClick={() => update(rows.filter((item) => item.rowKey !== row.rowKey))}>
                          Remove row
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </fieldset>
              );
            })}
            {!props.readOnly && rows.length < max ? (
              <button type="button" className="min-h-12 rounded-lg border border-teal-700 bg-white px-4 text-sm font-semibold text-teal-800 hover:bg-teal-50"
                onClick={() => update([...rows, emptyRow(group, rows.length + 1, newRowKey())])}>
                + Add row
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
