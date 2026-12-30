"use client";

import { useRef, useState } from "react";

import type { CatalogActionResult } from "@/app/console/(staff)/catalog/actions";
import { Drawer } from "@/components/drawer";
import {
  HarborCatalogLogPreview,
  type HarborCatalogPreviewModel,
} from "@/components/harbor-console/harbor-catalog-log-preview";
import {
  isExceptionEvidenceFieldType,
  isNumericEvidenceFieldType,
  isSelectEvidenceFieldType,
  resolveCatalogFieldKeys,
  slugCatalogToken,
  type CatalogRecommendedFixedWindow,
} from "@/lib/canonical-logs/catalog-authoring";
import {
  MAX_REPEAT_ROWS,
  REPEAT_COLUMN_TYPES,
  materializeReusableStructure,
  type CalculationDefinition,
  type RepeatingGroupDefinition,
} from "@/lib/canonical-logs/template-structure";
import {
  EVIDENCE_RULE_OPERATORS,
  operatorsForFieldType,
  parseCatalogEvidenceRules,
  validateCatalogEvidenceRules,
  type CatalogEvidenceRule,
  type EvidenceRuleActionKind,
  type EvidenceRuleOperator,
} from "@/lib/canonical-logs/evidence-rules";
import type { CatalogSuggestions } from "@/lib/canonical-logs/suggestions";
import type { HarborCatalogField } from "@/lib/harbor-console/catalog";

const FIELD_TYPES = [
  { value: "SHORT_TEXT", label: "Short text" },
  { value: "LONG_TEXT", label: "Long text" },
  { value: "NUMBER", label: "Number" },
  { value: "TEMPERATURE", label: "Temperature" },
  { value: "YES_NO", label: "Yes / No" },
  { value: "PASS_NEEDS_ATTENTION", label: "Pass / Needs attention" },
  { value: "SINGLE_SELECT", label: "Single select" },
  { value: "MULTI_SELECT", label: "Multi select" },
  { value: "DATE", label: "Date" },
  { value: "TIME", label: "Time" },
  { value: "ATTESTATION", label: "Attestation" },
  { value: "PHOTO", label: "Photo" },
  { value: "FILE", label: "File" },
  { value: "SIGNATURE", label: "Signature" },
  { value: "COMPLIANCE", label: "Compliant / Non-compliant / N/A" },
  { value: "OPTIONAL_COMMENT", label: "Comment" },
] as const;

const CATEGORIES = [
  { value: "TEMPERATURE", label: "Temperature" },
  { value: "SANITATION", label: "Sanitation" },
  { value: "CLEANING", label: "Cleaning" },
  { value: "EQUIPMENT", label: "Equipment" },
  { value: "FOOD_SAFETY", label: "Food safety" },
  { value: "OPENING_CLOSING", label: "Opening / closing" },
  { value: "COMPLIANCE", label: "Compliance" },
  { value: "OTHER", label: "Other" },
] as const;

const CADENCES = [
  { value: "ONCE_DAILY", label: "Once daily" },
  { value: "TWICE_DAILY", label: "Twice daily" },
  { value: "THREE_TIMES_DAILY", label: "Three times daily" },
  { value: "ONCE_PER_OPERATIONAL_CYCLE", label: "Each operational cycle" },
  { value: "WEEKLY", label: "Weekly" },
  { value: "MONTHLY", label: "Monthly" },
  { value: "AD_HOC", label: "As needed" },
] as const;

const SCHEDULE_KINDS = [
  { value: "", label: "Use cadence default" },
  { value: "FIXED_DAILY_WINDOW", label: "Fixed daily windows" },
  { value: "OPERATIONAL_CYCLE", label: "Operational cycle" },
  { value: "ONCE_PER_OPERATIONAL_DATE", label: "Once per operational date" },
  { value: "AD_HOC", label: "As needed" },
] as const;

type EditorRule = {
  key: string;
  ruleKey: string;
  sourceFieldKey: string;
  operator: EvidenceRuleOperator;
  compareValue: string;
  markOutOfStandard: boolean;
  showFieldKey: string;
  requireFieldKey: string;
  requireCorrectiveAction: boolean;
  setNeedsReview: boolean;
};

type EditorField = {
  key: string;
  fieldKey: string;
  label: string;
  fieldType: string;
  isRequired: boolean;
  helpText: string;
  unitLabel: string;
  minNumber: string;
  maxNumber: string;
  allowedSelections: string;
  correctiveActionTrigger: boolean;
  correctiveActionRequired: boolean;
  sectionKey: string;
  scoreWeight: string;
  critical: boolean;
  creditValues: string;
};

function unusedFieldKey(label: string, existing: readonly string[]): string {
  const base = slugCatalogToken(label) || "field";
  if (!existing.includes(base)) return base;
  let n = 2;
  let key = `${base}_${n}`;
  while (existing.includes(key)) {
    n += 1;
    key = `${base}_${n}`;
  }
  return key;
}

function toEditorField(field: HarborCatalogField, index: number): EditorField {
  return {
    key: field.id || `existing-${index}`,
    fieldKey: field.fieldKey,
    label: field.label,
    fieldType: field.fieldType,
    isRequired: field.fieldType === "OPTIONAL_COMMENT" ? false : field.isRequired,
    helpText: field.helpText ?? "",
    unitLabel: field.unitLabel ?? "",
    minNumber: field.minNumber == null ? "" : String(field.minNumber),
    maxNumber: field.maxNumber == null ? "" : String(field.maxNumber),
    allowedSelections: field.allowedSelections.join("\n"),
    correctiveActionTrigger: field.correctiveActionTrigger,
    correctiveActionRequired: field.correctiveActionRequired,
    sectionKey: field.sectionKey ?? "",
    scoreWeight: field.scoreWeight == null ? "" : String(field.scoreWeight),
    critical: field.critical,
    creditValues: field.creditValues.join(", "),
  };
}

function emptyRule(): EditorRule {
  return {
    key: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    ruleKey: "",
    sourceFieldKey: "",
    operator: "EQUALS",
    compareValue: "",
    markOutOfStandard: false,
    showFieldKey: "",
    requireFieldKey: "",
    requireCorrectiveAction: false,
    setNeedsReview: false,
  };
}

function toEditorRule(rule: CatalogEvidenceRule, index: number): EditorRule {
  const kinds = new Set(rule.actions.map((action) => action.kind));
  return {
    key: rule.ruleKey || `existing-rule-${index}`,
    ruleKey: rule.ruleKey,
    sourceFieldKey: rule.sourceFieldKey,
    operator: rule.operator,
    compareValue: rule.compareValue == null ? "" : String(rule.compareValue),
    markOutOfStandard: kinds.has("MARK_OUT_OF_STANDARD"),
    showFieldKey: rule.actions.find((action) => action.kind === "SHOW_FIELD")?.targetFieldKey ?? "",
    requireFieldKey:
      rule.actions.find((action) => action.kind === "REQUIRE_FIELD" || action.kind === "REQUIRE_COMMENT")
        ?.targetFieldKey ?? "",
    requireCorrectiveAction: kinds.has("REQUIRE_CORRECTIVE_ACTION"),
    setNeedsReview: kinds.has("SET_NEEDS_REVIEW"),
  };
}

function serializeRules(rules: EditorRule[]): CatalogEvidenceRule[] {
  return rules
    .filter((rule) => rule.sourceFieldKey.trim())
    .map((rule, index) => {
      const actions: Array<{ kind: EvidenceRuleActionKind; targetFieldKey?: string | null }> = [];
      if (rule.markOutOfStandard) actions.push({ kind: "MARK_OUT_OF_STANDARD" });
      if (rule.showFieldKey) actions.push({ kind: "SHOW_FIELD", targetFieldKey: rule.showFieldKey });
      if (rule.requireFieldKey) actions.push({ kind: "REQUIRE_FIELD", targetFieldKey: rule.requireFieldKey });
      if (rule.requireCorrectiveAction) actions.push({ kind: "REQUIRE_CORRECTIVE_ACTION" });
      if (rule.setNeedsReview) actions.push({ kind: "SET_NEEDS_REVIEW" });
      return {
        ruleKey: rule.ruleKey || `rule_${index + 1}`,
        sourceFieldKey: rule.sourceFieldKey,
        operator: rule.operator,
        compareValue: rule.compareValue === "" ? null : rule.compareValue,
        actions,
      };
    })
    .filter((rule) => rule.actions.length > 0);
}

function emptyField(): EditorField {
  return {
    key: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fieldKey: "",
    label: "",
    fieldType: "SHORT_TEXT",
    isRequired: true,
    helpText: "",
    unitLabel: "",
    minNumber: "",
    maxNumber: "",
    allowedSelections: "",
    correctiveActionTrigger: false,
    correctiveActionRequired: false,
    sectionKey: "",
    scoreWeight: "",
    critical: false,
    creditValues: "",
  };
}

function labelFor(options: ReadonlyArray<{ value: string; label: string }>, value: string) {
  return options.find((item) => item.value === value)?.label ?? value;
}

function parseChoices(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

const repeatTypes = FIELD_TYPES.filter(({ value }) => REPEAT_COLUMN_TYPES.has(value));
type EditorColumn = {
  columnKey: string;
  label: string;
  fieldType: string;
  helpText: string;
  unitLabel: string;
  minNumber: string;
  maxNumber: string;
  isRequired: boolean;
  choices: string;
  correctiveActionTrigger: boolean;
  correctiveActionRequired?: boolean;
};

type EditorGroup = {
  groupKey: string;
  label: string;
  helpText: string;
  sectionKey?: string | null;
  minRows: string;
  maxRows: string;
  columns: EditorColumn[];
};

type AggregateDraft = {
  kind: "aggregate";
  sectionKey?: string | null;
  decimalPrecision?: number | null;
  calculationKey: string;
  label: string;
  op: "AVERAGE" | "MIN" | "MAX" | "SUM" | "COUNT";
  groupKey: string;
  columnKey: string;
  unitLabel: string;
};

type EditorCalculation = AggregateDraft | { kind: "formula"; definition: CalculationDefinition };

function editCalculation(definition: CalculationDefinition): EditorCalculation {
  const { expression, calculationKey, label, sectionKey, decimalPrecision, unitLabel } = definition;
  const { op } = expression;
  if (op !== "AVERAGE" && op !== "MIN" && op !== "MAX" && op !== "SUM" && op !== "COUNT") {
    return { kind: "formula", definition };
  }
  return {
    kind: "aggregate", calculationKey, label, sectionKey, decimalPrecision, unitLabel: unitLabel ?? "",
    op, groupKey: expression.groupKey, columnKey: expression.columnKey,
  };
}

function newColumn(fieldType = "SHORT_TEXT"): EditorColumn {
  return {
    columnKey: "", label: "", helpText: "", fieldType, choices: "", unitLabel: "",
    minNumber: "", maxNumber: "", isRequired: fieldType === "TIME", correctiveActionTrigger: false,
  };
}

function columnAction(column: EditorColumn) {
  const numeric = isNumericEvidenceFieldType(column.fieldType);
  const bounded = numeric && (column.minNumber.trim() !== "" || column.maxNumber.trim() !== "");
  const supported = isExceptionEvidenceFieldType(column.fieldType) && (!numeric || bounded);
  // New numeric limits require action by default. Preserve an explicit choice on an existing draft.
  const required = supported && (column.correctiveActionRequired ?? bounded);
  const automatic = bounded || column.fieldType === "COMPLIANCE";
  const trigger = supported && (automatic || required || column.correctiveActionTrigger);
  return { supported, required, automatic, trigger };
}

// Use one representation for preview, Save draft and Publish, including zero-valued limits.
function repeatDefinitions(groups: EditorGroup[]): RepeatingGroupDefinition[] {
  return groups.map((group, index) => ({
    groupKey: group.groupKey.trim(),
    label: group.label.trim() || group.groupKey.trim(),
    helpText: group.helpText.trim() || null,
    sectionKey: group.sectionKey ?? null,
    minRows: group.minRows.trim() ? Number(group.minRows) : 0,
    maxRows: group.maxRows.trim() ? Number(group.maxRows) : MAX_REPEAT_ROWS,
    displaySequence: index + 1,
    columns: group.columns.map((column, columnIndex) => {
      const numeric = isNumericEvidenceFieldType(column.fieldType);
      const action = columnAction(column);
      return {
        columnKey: column.columnKey.trim(),
        label: column.label.trim() || column.columnKey.trim(),
        fieldType: column.fieldType,
        isRequired: column.fieldType !== "OPTIONAL_COMMENT" && column.isRequired,
        displaySequence: columnIndex + 1,
        helpText: column.helpText.trim() || null,
        unitLabel: numeric ? column.unitLabel.trim() || null : null,
        minNumber: numeric && column.minNumber.trim() ? Number(column.minNumber) : null,
        maxNumber: numeric && column.maxNumber.trim() ? Number(column.maxNumber) : null,
        allowedSelections: isSelectEvidenceFieldType(column.fieldType)
          ? column.choices.split(/\r?\n/).map((choice) => choice.trim()).filter(Boolean)
          : [],
        correctiveActionTrigger: action.trigger,
        correctiveActionRequired: action.required,
      };
    }),
  }));
}

function calculationDefinitions(calculations: EditorCalculation[]): CalculationDefinition[] {
  return calculations.flatMap<CalculationDefinition>((row) => {
    if (row.kind === "formula") return [row.definition];
    if (!row.calculationKey.trim() || !row.groupKey.trim() || !row.columnKey.trim()) return [];
    return [{
      calculationKey: row.calculationKey.trim(),
      label: row.label.trim() || row.calculationKey.trim(),
      unitLabel: row.unitLabel.trim() || null,
      sectionKey: row.sectionKey ?? null,
      decimalPrecision: row.decimalPrecision === undefined ? (row.op === "COUNT" ? 0 : 1) : row.decimalPrecision,
      expression: { op: row.op, groupKey: row.groupKey.trim(), columnKey: row.columnKey.trim() },
    }];
  });
}

function previewModelFromForm(
  form: HTMLFormElement,
  fields: EditorField[],
  rules: EditorRule[],
  groups: EditorGroup[],
  calculations: EditorCalculation[],
  passingScore: string,
  criticalFailureForcesFailure: boolean,
): HarborCatalogPreviewModel {
  const data = new FormData(form);
  const definitions = fieldDefinitions(fields);
  const keys = resolveCatalogFieldKeys(definitions);
  return {
    name: String(data.get("name") ?? ""),
    purposeType: String(data.get("purposeType") ?? "LOG"),
    passingScore: passingScore.trim() === "" ? null : Number(passingScore),
    criticalFailureForcesFailure,
    purposeLabel: labelFor(
      [
        { value: "LOG", label: "Log" },
        { value: "CHECKLIST", label: "Checklist" },
        { value: "INSPECTION", label: "Inspection" },
        { value: "PROCEDURE", label: "Procedure" },
      ],
      String(data.get("purposeType") ?? "LOG"),
    ),
    categoryLabel: labelFor(CATEGORIES, String(data.get("category") ?? "OTHER")),
    cadenceLabel: labelFor(CADENCES, String(data.get("recommendedCadence") ?? "AD_HOC")),
    instructions: String(data.get("instructions") ?? ""),
    fields: definitions.map((field, index) => ({
      ...field,
      key: keys[index]!,
      helpText: field.helpText ?? "",
      unitLabel: field.unitLabel ?? "",
      minNumber: field.minNumber == null ? "" : String(field.minNumber),
      maxNumber: field.maxNumber == null ? "" : String(field.maxNumber),
    })),
    rules: serializeRules(rules),
    repeatingGroups: repeatDefinitions(groups),
    calculations: calculationDefinitions(calculations),
  };
}

function fieldDefinitions(fields: EditorField[]) {
  return fields
    .filter((field) => field.label.trim().length > 0)
    .map((field) => ({
      fieldKey: field.fieldKey || undefined,
      label: field.label.trim(),
      fieldType: field.fieldType,
      isRequired: field.fieldType === "OPTIONAL_COMMENT" ? false : field.isRequired,
      helpText: field.helpText.trim() || null,
      unitLabel: isNumericEvidenceFieldType(field.fieldType) ? field.unitLabel.trim() || null : null,
      minNumber:
        isNumericEvidenceFieldType(field.fieldType) && field.minNumber !== ""
          ? Number(field.minNumber)
          : null,
      maxNumber:
        isNumericEvidenceFieldType(field.fieldType) && field.maxNumber !== ""
          ? Number(field.maxNumber)
          : null,
      allowedSelections: isSelectEvidenceFieldType(field.fieldType)
        ? parseChoices(field.allowedSelections)
        : [],
      correctiveActionTrigger: isExceptionEvidenceFieldType(field.fieldType)
        ? field.correctiveActionTrigger
        : false,
      correctiveActionRequired: isExceptionEvidenceFieldType(field.fieldType)
        ? field.correctiveActionRequired
        : false,
      sectionKey: field.sectionKey.trim() || null,
      scoreWeight: field.scoreWeight.trim() === "" ? null : Number(field.scoreWeight),
      critical: field.critical,
      creditValues: field.creditValues
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    }));
}

const inputClass =
  "w-full rounded-md border border-[var(--border-strong)] px-3 py-2 text-sm outline-none ring-[var(--brand-accent)] focus:ring-2";

export function HarborCatalogEditor({
  mode,
  stableKey,
  definitionId,
  initialName,
  initialDescription,
  initialInstructions,
  initialPurposeType,
  initialCategory,
  initialCadence,
  initialScheduleKind,
  initialDaypartLabels,
  initialFixedWindows,
  initialSuggestions,
  initialFields,
  initialRules,
  initialPassingScore,
  initialCriticalFailureForcesFailure,
  initialSections,
  initialGroups,
  initialCalculations,
  primaryAction,
  secondaryAction,
}: {
  mode: "create" | "draft";
  stableKey?: string;
  definitionId?: string;
  initialName?: string;
  initialDescription?: string;
  initialInstructions?: string;
  initialPurposeType?: string;
  initialCategory?: string;
  initialCadence?: string | null;
  initialScheduleKind?: string | null;
  initialDaypartLabels?: string[];
  initialFixedWindows?: CatalogRecommendedFixedWindow[];
  initialSuggestions?: CatalogSuggestions;
  initialFields?: HarborCatalogField[];
  initialRules?: CatalogEvidenceRule[];
  initialPassingScore?: number | null;
  initialCriticalFailureForcesFailure?: boolean;
  initialSections?: Array<{ sectionKey: string; label: string; description?: string | null; displaySequence: number }>;
  initialGroups?: RepeatingGroupDefinition[];
  initialCalculations?: CalculationDefinition[];
  primaryAction: (formData: FormData) => Promise<CatalogActionResult | void>;
  secondaryAction?: (formData: FormData) => Promise<CatalogActionResult | void>;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [fields, setFields] = useState<EditorField[]>(
    initialFields && initialFields.length > 0 ? initialFields.map(toEditorField) : [emptyField()],
  );
  const [rules, setRules] = useState<EditorRule[]>(
    initialRules && initialRules.length > 0 ? initialRules.map(toEditorRule) : [],
  );
  const [windows, setWindows] = useState<CatalogRecommendedFixedWindow[]>(
    initialFixedWindows && initialFixedWindows.length > 0
      ? initialFixedWindows
      : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"primary" | "secondary" | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<HarborCatalogPreviewModel | null>(null);
  const [previewKey, setPreviewKey] = useState(0);
  const [purposeType, setPurposeType] = useState(initialPurposeType ?? "LOG");
  const [passingScore, setPassingScore] = useState(
    initialPassingScore == null ? "" : String(initialPassingScore),
  );
  const [criticalFailureForcesFailure, setCriticalFailureForcesFailure] = useState(
    initialCriticalFailureForcesFailure === true,
  );
  const [sections, setSections] = useState(
    initialSections && initialSections.length > 0
      ? initialSections.map((section) => ({
          sectionKey: section.sectionKey,
          label: section.label,
          description: section.description ?? "",
        }))
      : [],
  );
  const [groups, setGroups] = useState<EditorGroup[]>(
    (initialGroups ?? []).map((group) => ({
      groupKey: group.groupKey,
      label: group.label,
      helpText: group.helpText ?? "",
      sectionKey: group.sectionKey,
      minRows: String(group.minRows ?? 0),
      maxRows: String(group.maxRows ?? MAX_REPEAT_ROWS),
      columns: group.columns.map((column) => ({
        columnKey: column.columnKey,
        label: column.label,
        fieldType: column.fieldType,
        helpText: column.helpText ?? "",
        choices: (column.allowedSelections ?? []).join("\n"),
        correctiveActionTrigger: column.correctiveActionTrigger === true,
        correctiveActionRequired:
          isNumericEvidenceFieldType(column.fieldType) && column.minNumber == null && column.maxNumber == null
            ? undefined : column.correctiveActionRequired,
        unitLabel: column.unitLabel ?? "",
        minNumber: column.minNumber == null ? "" : String(column.minNumber),
        maxNumber: column.maxNumber == null ? "" : String(column.maxNumber),
        isRequired: column.isRequired === true,
      })),
    })),
  );
  const [calculations, setCalculations] = useState<EditorCalculation[]>(
    () => (initialCalculations ?? []).map(editCalculation),
  );

  function updateCalculation(index: number, patch: Partial<AggregateDraft>) {
    setCalculations((current) => current.map((row, i) =>
      i === index && row.kind === "aggregate" ? { ...row, ...patch } : row,
    ));
  }

  function updateGroup(index: number, patch: Partial<EditorGroup>) {
    setGroups((current) => current.map((group, i) => i === index ? { ...group, ...patch } : group));
  }

  function updateField(index: number, patch: Partial<EditorField>) {
    setFields((current) =>
      current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)),
    );
  }

  function moveField(index: number, direction: -1 | 1) {
    setFields((current) => {
      const next = index + direction;
      if (next < 0 || next >= current.length) return current;
      const copy = [...current];
      const [row] = copy.splice(index, 1);
      copy.splice(next, 0, row!);
      return copy;
    });
  }

  async function run(
    action: (formData: FormData) => Promise<CatalogActionResult | void>,
    formData: FormData,
    which: "primary" | "secondary",
  ) {
    setPending(which);
    setError(null);
    formData.set("fieldsJson", JSON.stringify(fieldDefinitions(fields)));
    formData.set("rulesJson", JSON.stringify(serializeRules(rules)));
    formData.set("passingScore", passingScore);
    formData.set("criticalFailureForcesFailure", criticalFailureForcesFailure ? "true" : "false");
    formData.set(
      "sectionsJson",
      JSON.stringify(
        sections
          .filter((section) => section.sectionKey.trim() && section.label.trim())
          .map((section, index) => ({
            sectionKey: section.sectionKey.trim(),
            label: section.label.trim(),
            description: section.description.trim() || null,
            displaySequence: index + 1,
          })),
      ),
    );
    formData.set("groupsJson", JSON.stringify(repeatDefinitions(groups)));
    formData.set("calculationsJson", JSON.stringify(calculationDefinitions(calculations)));
    formData.set("recommendedFixedWindowsJson", JSON.stringify(windows));
    const result = await action(formData);
    setPending(null);
    if (result && result.ok === false) {
      setError(result.error);
    }
  }

  function openPreview() {
    const form = formRef.current;
    if (!form) return;
    setPreview(previewModelFromForm(
      form, fields, rules, groups, calculations, passingScore, criticalFailureForcesFailure,
    ));
    setPreviewKey((current) => current + 1);
    setPreviewOpen(true);
  }

  return (
    <form
      ref={formRef}
      className="records-ui space-y-4 [&_input:not([type=checkbox])]:min-h-11 [&_select]:min-h-11"
      action={async (formData) => run(primaryAction, formData, "primary")}
    >
      {definitionId ? <input type="hidden" name="definitionId" value={definitionId} /> : null}
      {stableKey ? <input type="hidden" name="stableKey" value={stableKey} /> : null}

      <header className="records-panel space-y-3 p-4">
        <p className="records-kicker">Reusable form</p>
        <h2 className="records-title">Design the staff check</h2>
        <p className="records-muted text-sm">Preview the form before publishing. Managers assign it to individual targets and choose local times separately.</p>
        <nav aria-label="Form sections" className="flex flex-wrap gap-2 text-sm">
          {[
            ["form-basics", "Basics"], ["form-schedule", "Schedule"],
            ["form-repeats", "Repeating rows"], ["form-fields", "Fields"], ["form-logic", "Rules"],
          ].map(([id, label]) => (
            <a key={id} className="records-secondary" href={`#${id}`}>{label}</a>
          ))}
        </nav>
      </header>
      <div id="form-basics" className="records-panel grid scroll-mt-24 gap-4 p-4 sm:grid-cols-2">
        <label className="block space-y-1 sm:col-span-2">
          <span className="text-sm font-medium">Name</span>
          <input name="name" required defaultValue={initialName} className={inputClass} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Purpose</span>
          <select
            name="purposeType"
            value={purposeType}
            onChange={(event) => setPurposeType(event.target.value)}
            className={inputClass}
          >
            <option value="LOG">Log</option>
            <option value="CHECKLIST">Checklist</option>
            <option value="INSPECTION">Inspection</option>
            <option value="PROCEDURE">Procedure</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Category</span>
          <select name="category" defaultValue={initialCategory ?? "OTHER"} className={inputClass}>
            {CATEGORIES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 sm:col-span-2">
          <span className="text-sm font-medium">Description</span>
          <textarea name="description" rows={2} defaultValue={initialDescription} className={inputClass} />
        </label>
        <label className="block space-y-1 sm:col-span-2">
          <span className="text-sm font-medium">Instructions for staff</span>
          <textarea name="instructions" rows={3} defaultValue={initialInstructions} className={inputClass} />
        </label>
      </div>

      <section id="form-schedule" className="records-panel scroll-mt-24 space-y-3 p-4">
        <div>
          <h2 className="text-sm font-semibold">Recommended schedule</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Marketplace defaults only. The facility attachment decides the actual schedule.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Recommended cadence</span>
            <select name="recommendedCadence" defaultValue={initialCadence ?? "AD_HOC"} className={inputClass}>
              {CADENCES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Schedule kind</span>
            <select
              name="recommendedScheduleKind"
              defaultValue={initialScheduleKind ?? ""}
              className={inputClass}
            >
              {SCHEDULE_KINDS.map((item) => (
                <option key={item.value || "default"} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs text-[var(--text-secondary)]">Recommended dayparts</span>
            <input
              name="recommendedDaypartLabels"
              defaultValue={(initialDaypartLabels ?? []).join(", ")}
              placeholder="Morning, Afternoon"
              className={inputClass}
            />
            <span className="block text-xs text-[var(--text-secondary)]">
              Example: Morning, Afternoon. Used as labels for recommended windows.
            </span>
          </label>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">Recommended fixed windows</h3>
            <button
              type="button"
              className="text-xs font-medium text-[var(--text-secondary)] underline-offset-2 hover:underline"
              onClick={() =>
                setWindows((current) => [...current, { label: "", startLocal: "05:00", endLocal: "11:00" }])
              }
            >
              Add window
            </button>
          </div>
          {windows.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              Optional clock times. Example: Morning 05:00–11:00, Afternoon 11:00–16:00.
            </p>
          ) : (
            <ul className="space-y-2">
              {windows.map((window, index) => (
                <li key={`window-${index}`} className="grid gap-2 sm:grid-cols-[1fr_6rem_6rem_auto]">
                  <input
                    value={window.label ?? ""}
                    placeholder="Morning"
                    onChange={(event) =>
                      setWindows((current) =>
                        current.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, label: event.target.value } : row,
                        ),
                      )
                    }
                    className={inputClass}
                  />
                  <input
                    value={window.startLocal}
                    placeholder="05:00"
                    onChange={(event) =>
                      setWindows((current) =>
                        current.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, startLocal: event.target.value } : row,
                        ),
                      )
                    }
                    className={inputClass}
                  />
                  <input
                    value={window.endLocal}
                    placeholder="11:00"
                    onChange={(event) =>
                      setWindows((current) =>
                        current.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, endLocal: event.target.value } : row,
                        ),
                      )
                    }
                    className={inputClass}
                  />
                  <button
                    type="button"
                    className="text-xs text-[var(--text-secondary)] underline-offset-2 hover:underline"
                    onClick={() => setWindows((current) => current.filter((_, rowIndex) => rowIndex !== index))}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="space-y-3 rounded-md border border-[var(--border)] bg-white p-4">
        <div>
          <h2 className="text-sm font-semibold">Recommended applicability</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Discovery hints only. They do not attach this template or create a facility requirement.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Recommended departments</span>
            <input
              name="suggestedDepartmentKeys"
              defaultValue={(initialSuggestions?.departmentKeys ?? []).join(", ")}
              placeholder="DIETARY"
              className={inputClass}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Recommended asset types</span>
            <input
              name="suggestedAssetTypes"
              defaultValue={(initialSuggestions?.assetTypes ?? []).join(", ")}
              placeholder="COOLER, REACH_IN_COOLER"
              className={inputClass}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Recommended space types</span>
            <input
              name="suggestedSpaceTypes"
              defaultValue={(initialSuggestions?.spaceTypes ?? []).join(", ")}
              className={inputClass}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Keywords</span>
            <input
              name="suggestedKeywords"
              defaultValue={(initialSuggestions?.keywords ?? []).join(", ")}
              placeholder="cooler, temperature"
              className={inputClass}
            />
          </label>
        </div>
      </section>

      {purposeType === "INSPECTION" ? (
        <section className="space-y-3 rounded-md border border-[var(--border)] bg-white p-4">
          <h2 className="text-sm font-semibold">Inspection scoring</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            N/A removes that question from the possible points. A critical miss fails the inspection only when
            the policy below is on. The passing score is a percentage.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">Passing score (%)</span>
              <input
                value={passingScore}
                inputMode="numeric"
                onChange={(event) => setPassingScore(event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="flex items-center gap-2 text-sm sm:mt-6">
              <input
                type="checkbox"
                checked={criticalFailureForcesFailure}
                onChange={(event) => setCriticalFailureForcesFailure(event.target.checked)}
              />
              Critical failure forces failure
            </label>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium">Sections</h3>
              <button
                type="button"
                className="text-xs underline"
                onClick={() =>
                  setSections((current) => [...current, { sectionKey: "", label: "", description: "" }])
                }
              >
                Add section
              </button>
            </div>
            {sections.map((section, index) => (
              <div key={`section-${index}`} className="grid gap-2 sm:grid-cols-3">
                <input
                  value={section.sectionKey}
                  placeholder="food_storage"
                  onChange={(event) =>
                    setSections((current) =>
                      current.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, sectionKey: event.target.value } : row,
                      ),
                    )
                  }
                  className={inputClass}
                />
                <input
                  value={section.label}
                  placeholder="Food Storage"
                  onChange={(event) =>
                    setSections((current) =>
                      current.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, label: event.target.value } : row,
                      ),
                    )
                  }
                  className={inputClass}
                />
                <input
                  value={section.description}
                  placeholder="Instructions"
                  onChange={(event) =>
                    setSections((current) =>
                      current.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, description: event.target.value } : row,
                      ),
                    )
                  }
                  className={inputClass}
                />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section id="form-repeats" className="records-panel scroll-mt-24 space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">Repeating groups</h2>
            <p className="records-muted mt-1 text-sm">Use one row per item or reading. Give each quantity its own column and unit.</p>
          </div>
          <button
            type="button"
            className="text-xs underline"
            onClick={() =>
              setGroups((current) => [
                ...current,
                {
                  groupKey: "",
                  label: "",
                  helpText: "",
                  minRows: "1",
                  maxRows: String(MAX_REPEAT_ROWS),
                  columns: [newColumn("TIME")],
                },
              ])
            }
          >
            Add repeating group
          </button>
        </div>
        {groups.map((group, index) => (
          <fieldset key={index} className="min-w-0 space-y-3 rounded border border-[var(--border-strong)] p-3 text-sm">
            <legend className="px-1 font-medium">Group {index + 1}</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label>
                Group key
                <input className={inputClass} value={group.groupKey} required
                  onChange={(event) => updateGroup(index, { groupKey: event.target.value })} />
              </label>
              <label>
                Group label
                <input className={inputClass} value={group.label}
                  onChange={(event) => updateGroup(index, { label: event.target.value })} />
              </label>
              <label>
                Minimum rows
                <input className={inputClass} type="number" min={0} max={MAX_REPEAT_ROWS} value={group.minRows}
                  onChange={(event) => updateGroup(index, { minRows: event.target.value })} />
              </label>
              <label>
                Maximum rows
                <input className={inputClass} type="number" min={1} max={MAX_REPEAT_ROWS} value={group.maxRows}
                  onChange={(event) => updateGroup(index, { maxRows: event.target.value })} />
              </label>
            </div>
            <label className="block">
              Group instructions
              <input className={inputClass} value={group.helpText}
                onChange={(event) => updateGroup(index, { helpText: event.target.value })} />
            </label>
            {group.columns.map((column, columnIndex) => {
              function change(patch: Partial<EditorColumn>) {
                updateGroup(index, {
                  columns: group.columns.map((item, i) => i === columnIndex ? { ...item, ...patch } : item),
                });
              }
              const action = columnAction(column);
              return (
                <fieldset key={columnIndex} className="min-w-0 space-y-3 rounded border border-[var(--border)] p-3">
                  <legend className="px-1 font-medium">Column {columnIndex + 1}</legend>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label>
                      Column key
                      <input className={inputClass} value={column.columnKey} required
                        onChange={(event) => change({ columnKey: event.target.value })} />
                    </label>
                    <label>
                      Column label
                      <input className={inputClass} value={column.label}
                        onChange={(event) => change({ label: event.target.value })} />
                    </label>
                    <label>
                      Answer type
                      <select
                        className={inputClass}
                        value={column.fieldType}
                        onChange={(event) => change({
                          fieldType: event.target.value,
                          correctiveActionRequired: undefined,
                          correctiveActionTrigger: false,
                        })}
                      >
                        {!REPEAT_COLUMN_TYPES.has(column.fieldType) ? (
                          <option disabled value={column.fieldType}>Unsupported ({column.fieldType})</option>
                        ) : null}
                        {repeatTypes.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                  </div>
                  <label className="block">
                    Help text
                    <input className={inputClass} value={column.helpText}
                      onChange={(event) => change({ helpText: event.target.value })} />
                  </label>
                  {isNumericEvidenceFieldType(column.fieldType) ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label>
                        Minimum
                        <input className={inputClass} type="number" step="any" value={column.minNumber}
                          onChange={(event) => change({ minNumber: event.target.value })} />
                      </label>
                      <label>
                        Maximum
                        <input className={inputClass} type="number" step="any" value={column.maxNumber}
                          onChange={(event) => change({ maxNumber: event.target.value })} />
                      </label>
                      <label>
                        Unit
                        <input className={inputClass} value={column.unitLabel}
                          onChange={(event) => change({ unitLabel: event.target.value })} />
                      </label>
                    </div>
                  ) : null}
                  {isSelectEvidenceFieldType(column.fieldType) ? (
                    <label className="block">
                      Choices (one per line)
                      <textarea className={inputClass} rows={3} value={column.choices} required
                        onChange={(event) => change({ choices: event.target.value })} />
                    </label>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3">
                    {column.fieldType !== "OPTIONAL_COMMENT" ? (
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={column.isRequired}
                          onChange={(event) => change({ isRequired: event.target.checked })} />
                        Required
                      </label>
                    ) : null}
                    {action.supported ? (
                      <>
                        {action.automatic ? (
                          <span className="text-[var(--text-secondary)]">
                            {column.fieldType === "COMPLIANCE" ? "Flags non-compliance" : "Flags values outside limits"}
                          </span>
                        ) : (
                          <label className="flex items-center gap-2">
                            <input type="checkbox" checked={action.trigger}
                              onChange={(event) => change({
                                correctiveActionTrigger: event.target.checked,
                                correctiveActionRequired: event.target.checked && action.required,
                              })} />
                            {column.fieldType === "YES_NO" ? "Flag No" : "Flag Needs attention"}
                          </label>
                        )}
                        <label className="flex items-center gap-2">
                          <input type="checkbox" checked={action.required}
                            onChange={(event) => change({
                              correctiveActionTrigger: event.target.checked || action.trigger,
                              correctiveActionRequired: event.target.checked,
                            })} />
                          Require corrective action when flagged
                        </label>
                      </>
                    ) : null}
                    {group.columns.length > 1 ? (
                      <button type="button" className="ml-auto text-xs underline"
                        onClick={() => updateGroup(index, { columns: group.columns.filter((_, i) => i !== columnIndex) })}>
                        Remove column
                      </button>
                    ) : null}
                  </div>
                </fieldset>
              );
            })}
            <div className="flex items-center justify-between">
              <button type="button" className="text-xs underline"
                onClick={() => updateGroup(index, { columns: [...group.columns, newColumn()] })}>
                Add column
              </button>
              <button type="button" className="text-xs underline"
                onClick={() => setGroups((current) => current.filter((_, i) => i !== index))}>
                Remove group
              </button>
            </div>
          </fieldset>
        ))}
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Calculated fields</h2>
          <button type="button" className="text-xs underline" onClick={() => setCalculations((current) => [...current, { kind: "aggregate", calculationKey: "", label: "", op: "AVERAGE", groupKey: groups[0]?.groupKey ?? "", columnKey: "", unitLabel: "" }])}>Add calculation</button>
        </div>
        {calculations.map((row, index) => {
          if (row.kind === "formula") {
            return (
              <p key={index} className="text-sm">
                {row.definition.label} · Existing formula (read only)
              </p>
            );
          }
          const group = groups.find((g) => g.groupKey.trim() === row.groupKey && row.groupKey);
          const columns = group?.columns.filter((column) => column.columnKey.trim()) ?? [];
          return (
            <fieldset key={index} className="grid min-w-0 gap-3 rounded border border-[var(--border)] p-3 text-sm sm:grid-cols-3">
              <legend className="px-1 font-medium">Calculation {index + 1}</legend>
              <label>
                Calculation key
                <input className={inputClass} value={row.calculationKey} required
                  onChange={(event) => updateCalculation(index, { calculationKey: event.target.value })} />
              </label>
              <label>
                Calculation label
                <input className={inputClass} value={row.label}
                  onChange={(event) => updateCalculation(index, { label: event.target.value })} />
              </label>
              <label>
                Function
                <select className={inputClass} value={row.op}
                  onChange={(event) => updateCalculation(index, {
                    op: event.target.value as AggregateDraft["op"], decimalPrecision: undefined,
                  })}>
                  <option value="AVERAGE">Average</option>
                  <option value="MIN">Minimum</option>
                  <option value="MAX">Maximum</option>
                  <option value="SUM">Sum</option>
                  <option value="COUNT">Count</option>
                </select>
              </label>
              <label>
                Source group
                <select className={inputClass} value={group ? row.groupKey : ""} required
                  onChange={(event) => updateCalculation(index, { groupKey: event.target.value, columnKey: "" })}>
                  <option value="">{row.groupKey && !group ? `Missing group · ${row.groupKey}` : "Choose a group"}</option>
                  {groups.filter((g) => g.groupKey.trim()).map((g, i) => (
                    <option key={i} value={g.groupKey.trim()}>{g.label.trim() || g.groupKey.trim()}</option>
                  ))}
                </select>
              </label>
              <label>
                Source column
                <select className={inputClass}
                  value={columns.some((c) => c.columnKey.trim() === row.columnKey) ? row.columnKey : ""} required
                  onChange={(event) => updateCalculation(index, { columnKey: event.target.value })}>
                  <option value="">{row.columnKey && !columns.some((c) => c.columnKey.trim() === row.columnKey)
                    ? `Missing column · ${row.columnKey}` : "Choose a column"}</option>
                  {columns.map((c, i) => (
                    <option key={i} value={c.columnKey.trim()}>{c.label.trim() || c.columnKey.trim()}</option>
                  ))}
                </select>
              </label>
              <label>
                Unit
                <input className={inputClass} value={row.unitLabel}
                  onChange={(event) => updateCalculation(index, { unitLabel: event.target.value })} />
              </label>
              <button type="button" className="justify-self-start text-xs underline"
                onClick={() => setCalculations((current) => current.filter((_, i) => i !== index))}>
                Remove calculation
              </button>
            </fieldset>
          );
        })}
        <button
          type="button"
          className="text-xs underline"
          onClick={() => {
            const copied = materializeReusableStructure({
              componentStableKey: "supervisor_verification",
              componentVersion: 1,
              existingFieldKeys: fields.map((field) => field.fieldKey).filter(Boolean),
              existingSectionKeys: sections.map((section) => section.sectionKey).filter(Boolean),
              structure: {
                sections: [{ sectionKey: "supervisor_verification", label: "Supervisor Verification", displaySequence: sections.length + 1 }],
                fields: [
                  { fieldKey: "supervisor_notes", label: "Supervisor Notes", fieldType: "LONG_TEXT" },
                  { fieldKey: "supervisor_attestation", label: "Attestation", fieldType: "ATTESTATION", isRequired: true },
                  { fieldKey: "supervisor_signature", label: "Signature", fieldType: "SIGNATURE", isRequired: true },
                ],
              },
            });
            setSections((current) => [
              ...current,
              ...(copied.sections ?? []).map((section) => ({
                sectionKey: section.sectionKey,
                label: section.label,
                description: "",
              })),
            ]);
            setFields((current) => [
              ...current,
              ...(copied.fields ?? []).map((field) => ({
                ...emptyField(),
                fieldKey: field.fieldKey,
                label: field.label,
                fieldType: field.fieldType as EditorField["fieldType"],
                isRequired: field.fieldType !== "LONG_TEXT",
                sectionKey: copied.sections?.[0]?.sectionKey ?? "",
              })),
            ]);
          }}
        >
          Insert Supervisor Verification
        </button>
      </section>

      <section id="form-fields" className="records-panel scroll-mt-24 space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Fields</h2>
          <button
            type="button"
            className="text-sm font-medium text-[var(--text-secondary)] underline-offset-2 hover:underline"
            onClick={() => setFields((current) => [...current, emptyField()])}
          >
            Add field
          </button>
        </div>
        <ul className="space-y-3">
          {fields.map((field, index) => (
            <li key={field.key} className="rounded-md border border-[var(--border)] bg-white p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">Label</span>
                  <input
                    value={field.label}
                    onChange={(event) => updateField(index, { label: event.target.value })}
                    onBlur={() => {
                      if (field.fieldKey || !field.label.trim()) return;
                      const used = fields
                        .map((row, rowIndex) => (rowIndex === index ? "" : row.fieldKey))
                        .filter(Boolean);
                      updateField(index, { fieldKey: unusedFieldKey(field.label, used) });
                    }}
                    className={inputClass}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">Type</span>
                  <select
                    value={field.fieldType}
                    onChange={(event) => {
                      const fieldType = event.target.value;
                      updateField(index, {
                        fieldType,
                        isRequired: fieldType === "OPTIONAL_COMMENT" ? false : field.isRequired,
                        unitLabel:
                          fieldType === "TEMPERATURE" && !field.unitLabel ? "°F" : field.unitLabel,
                      });
                    }}
                    className={inputClass}
                  >
                    {FIELD_TYPES.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="sm:col-span-2 text-xs text-[var(--text-secondary)]" data-testid="catalog-field-key">
                  Field key: <span className="font-mono">{field.fieldKey || "assigned on save"}</span>
                  <span className="ml-1">Changing the label does not change this key.</span>
                </p>
                {isNumericEvidenceFieldType(field.fieldType) ? (
                  <>
                    <label className="block space-y-1">
                      <span className="text-xs text-[var(--text-secondary)]">Unit</span>
                      <input
                        value={field.unitLabel}
                        placeholder="°F, ppm, pH, %"
                        onChange={(event) => updateField(index, { unitLabel: event.target.value })}
                        className={inputClass}
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-xs text-[var(--text-secondary)]">Minimum</span>
                        <input
                          value={field.minNumber}
                          inputMode="decimal"
                          onChange={(event) => updateField(index, { minNumber: event.target.value })}
                          className={inputClass}
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-[var(--text-secondary)]">Maximum</span>
                        <input
                          value={field.maxNumber}
                          inputMode="decimal"
                          onChange={(event) => updateField(index, { maxNumber: event.target.value })}
                          className={inputClass}
                        />
                      </label>
                    </div>
                  </>
                ) : null}
                {isSelectEvidenceFieldType(field.fieldType) ? (
                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs text-[var(--text-secondary)]">Choices (one per line)</span>
                    <textarea
                      value={field.allowedSelections}
                      rows={3}
                      onChange={(event) => updateField(index, { allowedSelections: event.target.value })}
                      className={inputClass}
                    />
                  </label>
                ) : null}
                {purposeType === "INSPECTION" ? (
                  <>
                    <label className="block space-y-1">
                      <span className="text-xs text-[var(--text-secondary)]">Section key</span>
                      <input
                        value={field.sectionKey}
                        placeholder="food_storage"
                        onChange={(event) => updateField(index, { sectionKey: event.target.value })}
                        className={inputClass}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[var(--text-secondary)]">Score weight</span>
                      <input
                        value={field.scoreWeight}
                        inputMode="numeric"
                        onChange={(event) => updateField(index, { scoreWeight: event.target.value })}
                        className={inputClass}
                      />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-xs text-[var(--text-secondary)]">
                        Full-credit responses (comma separated). Leave blank for the default.
                      </span>
                      <input
                        value={field.creditValues}
                        placeholder="COMPLIANT"
                        onChange={(event) => updateField(index, { creditValues: event.target.value })}
                        className={inputClass}
                      />
                    </label>
                  </>
                ) : null}
                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-xs text-[var(--text-secondary)]">Help</span>
                  <input
                    value={field.helpText}
                    onChange={(event) => updateField(index, { helpText: event.target.value })}
                    className={inputClass}
                  />
                </label>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
                {field.fieldType === "OPTIONAL_COMMENT" ? (
                  <p className="text-xs text-[var(--text-secondary)]">Comments stay optional.</p>
                ) : (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={field.isRequired}
                      onChange={(event) => updateField(index, { isRequired: event.target.checked })}
                    />
                    Required
                  </label>
                )}
                {purposeType === "INSPECTION" ? (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={field.critical}
                      onChange={(event) => updateField(index, { critical: event.target.checked })}
                    />
                    Critical item
                  </label>
                ) : null}
                {isExceptionEvidenceFieldType(field.fieldType) ? (
                  <>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={field.correctiveActionTrigger}
                        onChange={(event) =>
                          updateField(index, {
                            correctiveActionTrigger: event.target.checked,
                            correctiveActionRequired: event.target.checked
                              ? field.correctiveActionRequired
                              : false,
                          })
                        }
                      />
                      Mark as exception
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={field.correctiveActionRequired}
                        onChange={(event) =>
                          updateField(index, {
                            correctiveActionRequired: event.target.checked,
                            correctiveActionTrigger: event.target.checked
                              ? true
                              : field.correctiveActionTrigger,
                          })
                        }
                      />
                      Require corrective action
                    </label>
                  </>
                ) : null}
                <div className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    disabled={index === 0}
                    className="text-xs text-[var(--text-secondary)] underline-offset-2 hover:underline disabled:opacity-40"
                    onClick={() => moveField(index, -1)}
                  >
                    Move up
                  </button>
                  <button
                    type="button"
                    disabled={index === fields.length - 1}
                    className="text-xs text-[var(--text-secondary)] underline-offset-2 hover:underline disabled:opacity-40"
                    onClick={() => moveField(index, 1)}
                  >
                    Move down
                  </button>
                  {fields.length > 1 ? (
                    <button
                      type="button"
                      className="text-xs text-[var(--text-secondary)] underline-offset-2 hover:underline"
                      onClick={() => setFields((current) => current.filter((_, rowIndex) => rowIndex !== index))}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              </div>
              {isExceptionEvidenceFieldType(field.fieldType) ? (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">
                  Out of standard uses the existing engine: numeric values outside min/max, No, or Needs
                  attention. A required note only appears when that happens.
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <AdvancedLogicSection fields={fields} rules={rules} setRules={setRules} />

      {error ? (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      <div className="records-panel flex flex-wrap gap-3 p-3 md:sticky md:bottom-2 md:z-10 md:shadow-md">
        <button
          type="button"
          disabled={pending !== null}
          onClick={openPreview}
          className="inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--border-strong)] bg-white px-4 text-sm font-semibold disabled:opacity-60"
          data-testid="harbor-catalog-preview-button"
        >
          Preview
        </button>
        <button
          type="submit"
          disabled={pending !== null}
          className="inline-flex min-h-11 items-center justify-center rounded-md bg-[var(--run-aside)] px-4 text-sm font-semibold text-[var(--run-aside-fg)] disabled:opacity-60"
        >
          {pending === "primary" ? "Saving…" : mode === "create" ? "Create draft" : "Save draft"}
        </button>
        {secondaryAction ? (
          <button
            type="submit"
            disabled={pending !== null}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--border-strong)] bg-white px-4 text-sm font-semibold disabled:opacity-60"
            formAction={async (formData) => run(secondaryAction, formData, "secondary")}
          >
            {pending === "secondary" ? "Publishing…" : "Publish"}
          </button>
        ) : null}
      </div>
      <Drawer
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="Preview"
        closeLabel="Close"
        size="md"
        data-testid="harbor-catalog-preview"
      >
        {preview ? <HarborCatalogLogPreview key={previewKey} model={preview} /> : null}
      </Drawer>
    </form>
  );
}

function AdvancedLogicSection({
  fields,
  rules,
  setRules,
}: {
  fields: EditorField[];
  rules: EditorRule[];
  setRules: (next: EditorRule[] | ((current: EditorRule[]) => EditorRule[])) => void;
}) {
  const labeled = fields.filter((field) => field.label.trim() && field.fieldKey);
  const ruleCheck = validateCatalogEvidenceRules({
    fields: labeled.map((field) => ({
      fieldKey: field.fieldKey,
      fieldType: field.fieldType,
      allowedSelections: parseChoices(field.allowedSelections),
    })),
    rules: parseCatalogEvidenceRules(serializeRules(rules)),
  });

  function updateRule(index: number, patch: Partial<EditorRule>) {
    setRules((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  return (
    <section id="form-logic" className="records-panel scroll-mt-24 space-y-3 p-4" data-testid="catalog-advanced-logic">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Advanced logic</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Optional conditions. Simple range and exception checkboxes above stay enough for most logs.
          </p>
        </div>
        <button
          type="button"
          className="text-xs font-medium text-[var(--text-secondary)] underline-offset-2 hover:underline"
          onClick={() => setRules((current) => [...current, emptyRule()])}
        >
          Add condition
        </button>
      </div>
      {rules.length === 0 ? (
        <p className="text-xs text-[var(--text-secondary)]">No extra conditions. Publish still uses field ranges and exception checkboxes.</p>
      ) : (
        <ul className="space-y-3">
          {rules.map((rule, index) => {
            const source = labeled.find((field) => field.fieldKey === rule.sourceFieldKey);
            const operators = source ? operatorsForFieldType(source.fieldType) : [...EVIDENCE_RULE_OPERATORS];
            const needsValue = !["IS_TRUE", "IS_FALSE", "IS_EMPTY", "IS_NOT_EMPTY", "OUT_OF_STANDARD"].includes(
              rule.operator,
            );
            return (
              <li key={rule.key} className="space-y-2 rounded-md border border-[var(--border)] p-3">
                <p className="text-xs font-semibold text-[var(--text-secondary)]">When</p>
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    value={rule.sourceFieldKey}
                    onChange={(event) => updateRule(index, { sourceFieldKey: event.target.value })}
                    className={inputClass}
                  >
                    <option value="">Choose field</option>
                    {labeled.map((field) => (
                      <option key={field.fieldKey} value={field.fieldKey}>
                        {field.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={rule.operator}
                    onChange={(event) => updateRule(index, { operator: event.target.value as EvidenceRuleOperator })}
                    className={inputClass}
                  >
                    {operators.map((operator) => (
                      <option key={operator} value={operator}>
                        {operator.replaceAll("_", " ").toLowerCase()}
                      </option>
                    ))}
                  </select>
                  {needsValue ? (
                    source && isSelectEvidenceFieldType(source.fieldType) ? (
                      <select
                        value={rule.compareValue}
                        onChange={(event) => updateRule(index, { compareValue: event.target.value })}
                        className={inputClass}
                      >
                        <option value="">Choose value</option>
                        {parseChoices(source.allowedSelections).map((choice) => (
                          <option key={choice} value={choice}>
                            {choice}
                          </option>
                        ))}
                      </select>
                    ) : source?.fieldType === "YES_NO" ? (
                      <select
                        value={rule.compareValue}
                        onChange={(event) => updateRule(index, { compareValue: event.target.value })}
                        className={inputClass}
                      >
                        <option value="">Choose value</option>
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    ) : (
                      <input
                        value={rule.compareValue}
                        onChange={(event) => updateRule(index, { compareValue: event.target.value })}
                        className={inputClass}
                        placeholder="Value"
                      />
                    )
                  ) : (
                    <p className="self-center text-xs text-[var(--text-secondary)]">No comparison value needed</p>
                  )}
                </div>
                <p className="text-xs font-semibold text-[var(--text-secondary)]">Then</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={rule.markOutOfStandard}
                      onChange={(event) => updateRule(index, { markOutOfStandard: event.target.checked })}
                    />
                    Mark response out of standard
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={rule.requireCorrectiveAction}
                      onChange={(event) => updateRule(index, { requireCorrectiveAction: event.target.checked })}
                    />
                    Require corrective action
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={rule.setNeedsReview}
                      onChange={(event) => updateRule(index, { setNeedsReview: event.target.checked })}
                    />
                    Set needs review
                  </label>
                  <label className="block space-y-1 text-xs">
                    <span className="text-[var(--text-secondary)]">Show field</span>
                    <select
                      value={rule.showFieldKey}
                      onChange={(event) => updateRule(index, { showFieldKey: event.target.value })}
                      className={inputClass}
                    >
                      <option value="">None</option>
                      {labeled
                        .filter((field) => field.fieldKey !== rule.sourceFieldKey)
                        .map((field) => (
                          <option key={field.fieldKey} value={field.fieldKey}>
                            {field.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="block space-y-1 text-xs sm:col-span-2">
                    <span className="text-[var(--text-secondary)]">Require field</span>
                    <select
                      value={rule.requireFieldKey}
                      onChange={(event) => updateRule(index, { requireFieldKey: event.target.value })}
                      className={inputClass}
                    >
                      <option value="">None</option>
                      {labeled.map((field) => (
                        <option key={field.fieldKey} value={field.fieldKey}>
                          {field.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  className="text-xs text-[var(--text-secondary)] underline-offset-2 hover:underline"
                  onClick={() => setRules((current) => current.filter((_, rowIndex) => rowIndex !== index))}
                >
                  Remove condition
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {ruleCheck.errors.length > 0 ? (
        <ul className="space-y-1 text-xs text-amber-900" data-testid="catalog-rule-errors">
          {ruleCheck.errors.map((error) => (
            <li key={error.code}>{error.message} Drafts may stay incomplete; publish is blocked.</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
