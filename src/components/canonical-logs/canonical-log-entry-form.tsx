"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";

import { submitCanonicalRunLogAction } from "@/app/(protected)/staffing/logs/actions";
import { submitPartnerCanonicalLogAction } from "@/app/partner/logs/actions";
import {
  CanonicalEvidenceFieldControl,
  expectedRangeLabel,
} from "@/components/canonical-logs/canonical-evidence-field-control";
import type { EvidenceMediaInput } from "@/lib/canonical-logs/evidence-media";
import {
  dropHiddenFieldValues,
  evaluateEvidenceRules,
  formAnswersToValues,
  type CatalogEvidenceRule,
} from "@/lib/canonical-logs/evidence-rules";
import { evaluateInspectionPreview, inspectionProgress } from "@/lib/canonical-logs/inspection-score";
import type { RunLogRequirementView } from "@/lib/canonical-logs/run-presentation";
import {
  draftCalculations,
  validateRepeatSubmission,
  type CalculationDefinition,
  type RepeatRowInput,
  type RepeatingGroupDefinition,
} from "@/lib/canonical-logs/template-structure";
import { CanonicalRepeatGroupControl, initialRepeatRows } from "@/components/canonical-logs/canonical-repeat-group-control";
import type { TemplateFieldSnapshot } from "@/lib/operational-evidence/types";

type FieldDef = RunLogRequirementView["fields"][number];

type Props = {
  facilityId: string;
  departmentId: string;
  attachmentId: string;
  operationalDateKey: string;
  displayName: string;
  catalogDefinitionName: string;
  targetLabel: string;
  /** Display only. Submission authority remains with the authenticated action. */
  actorLabel?: string | null;
  departmentLabel?: string | null;
  placeLabel?: string | null;
  timingContextLabel: string;
  catalogInstructions: string | null;
  localInstructions: string | null;
  fields: FieldDef[];
  purposeType?: string;
  sections?: Array<{ sectionKey: string; label: string; description?: string | null; displaySequence: number }>;
  passingScore?: number | null;
  criticalFailureForcesFailure?: boolean;
  repeatingGroups?: RepeatingGroupDefinition[];
  calculations?: CalculationDefinition[];
  requirementKey: string | null;
  cycleStableKey: string | null;
  cycleLabel: string | null;
  windowStartLocal: string | null;
  windowEndLocal: string | null;
  adHoc?: boolean;
  readOnly?: boolean;
  cancelHref: string;
  /** Partner submits do not send Facility or Department as authority. */
  audience?: "facility" | "partner";
  rules?: CatalogEvidenceRule[];
  followsRecordId?: string | null;
};

function asSnapshots(fields: FieldDef[]): TemplateFieldSnapshot[] {
  return fields.map((field) => ({
    fieldKey: field.fieldKey,
    label: field.label,
    fieldType: field.fieldType as TemplateFieldSnapshot["fieldType"],
    isRequired: field.isRequired,
    displaySequence: field.displaySequence,
    helpText: field.helpText,
    unitLabel: field.unitLabel,
    minNumber: field.minNumber,
    maxNumber: field.maxNumber,
    allowedSelections: field.allowedSelections,
    correctiveActionTrigger: field.correctiveActionTrigger,
    correctiveActionRequired: field.correctiveActionRequired,
  }));
}

const serviceDateFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

function watchConnection(refresh: () => void) {
  window.addEventListener("online", refresh);
  window.addEventListener("offline", refresh);
  return () => {
    window.removeEventListener("online", refresh);
    window.removeEventListener("offline", refresh);
  };
}

function ConnectionNote({ attemptedOffline }: { attemptedOffline: string | null }) {
  const offline = useSyncExternalStore(watchConnection, () => navigator.onLine === false, () => false);
  if (!offline && !attemptedOffline) return null;
  return (
    <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      {offline
        ? attemptedOffline ?? "Offline. Keep this tab open until you can submit. Refreshing will clear your answers."
        : "Connection restored. This entry is still unsent. Review your answers and submit when ready."}
    </p>
  );
}

function EntryContext({ entry }: { entry: Props }) {
  const day = new Date(`${entry.operationalDateKey}T00:00:00Z`);
  const followUp = Boolean(entry.followsRecordId);
  const mode = followUp ? "Recheck" : entry.adHoc ? "As needed" : "Scheduled";
  const timing = entry.timingContextLabel?.trim();
  const scope = [entry.departmentLabel, entry.actorLabel].filter(Boolean).join(" · ");
  return (
    <header className="border-b border-[#d5dee7] px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="records-kicker">{mode}{entry.readOnly ? " · View only" : ""}</p>
        {scope ? <p className="records-muted text-sm">{scope}</p> : null}
      </div>
      <h1 className="records-title mt-2">{entry.displayName}</h1>
      {entry.displayName !== entry.catalogDefinitionName ? (
        <p className="records-muted text-sm">{entry.catalogDefinitionName}</p>
      ) : null}
      <p className="mt-1 flex items-start gap-2 text-base font-medium text-slate-800">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          className="mt-0.5 size-5 shrink-0 text-teal-700">
          <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.6" />
        </svg>
        <span>{entry.targetLabel}
          {entry.placeLabel ? <span className="records-muted font-normal"> · {entry.placeLabel}</span> : null}
        </span>
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-medium">
        {Number.isFinite(day.getTime()) ? (
          <time dateTime={entry.operationalDateKey} className="inline-flex items-center gap-2 text-slate-700">
            <span className="sr-only">Service date </span>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-4 shrink-0">
              <rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v5m8-5v5"/>
            </svg>
            {serviceDateFormat.format(day)}
          </time>
        ) : null}
        {timing && timing !== mode ? (
          <span className="inline-flex items-center gap-2 rounded-md bg-[#e4f0ff] px-2.5 py-1 text-[#15508a]">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4 shrink-0">
              <circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2"/>
            </svg>
            {timing}
          </span>
        ) : null}
      </div>
      {entry.catalogInstructions ? <p className="mt-3 whitespace-pre-line text-sm text-slate-700">{entry.catalogInstructions}</p> : null}
      {entry.localInstructions ? (
        <p className="mt-3 whitespace-pre-line rounded-lg bg-[#e8f4f2] p-3 text-sm text-teal-950">
          <strong>Facility note</strong> · {entry.localInstructions}
        </p>
      ) : null}
    </header>
  );
}

export function CanonicalLogEntryForm(props: Props) {
  const router = useRouter();
  const surface = useRef<HTMLElement>(null);
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState<Record<string, string>>({});
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [media, setMedia] = useState<Record<string, EvidenceMediaInput>>({});
  const [correctiveActionText, setCorrectiveActionText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [existingRecordId, setExistingRecordId] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [repeatRows, setRepeatRows] = useState<RepeatRowInput[]>(() => initialRepeatRows(props.repeatingGroups ?? []));
  const [offlineNote, setOfflineNote] = useState<string | null>(null);
  const clientCommandId = useMemo(
    () => `canon-log-${props.requirementKey ?? props.attachmentId}-${crypto.randomUUID()}`,
    [props.requirementKey, props.attachmentId],
  );

  const evaluation = useMemo(
    () =>
      evaluateEvidenceRules({
        fields: asSnapshots(props.fields),
        rules: props.rules ?? [],
        values: formAnswersToValues(props.fields, values, selections),
      }),
    [props.fields, props.rules, values, selections],
  );
  const visible = new Set(evaluation.visibleFieldKeys);
  const required = new Set(evaluation.requiredFieldKeys);
  const repeat = validateRepeatSubmission({ groups: props.repeatingGroups ?? [], rows: repeatRows });
  const calculated = draftCalculations({
    calculations: props.calculations ?? [], repeat, visibleKeys: visible,
    values: formAnswersToValues(props.fields, values, selections),
  });
  const outOfStandard = evaluation.outOfStandardFieldKeys.length > 0 || repeat.outOfStandard;
  const correctiveRequired = evaluation.correctiveActionRequired || repeat.correctiveActionRequired;

  // A hidden explanation must never satisfy a later, unrelated finding.
  if (!outOfStandard && correctiveActionText) setCorrectiveActionText("");
  const actionError = attempted && !repeat.errors.length && correctiveRequired && !correctiveActionText.trim()
    ? ["Corrective action is required.", evaluation.triggeringFields[0]?.reason ?? repeat.reasons[0]].filter(Boolean).join(" ")
    : null;

  function setValue(fieldKey: string, value: string) {
    setValues((prev) => ({ ...prev, [fieldKey]: value }));
  }

  function setFieldSelections(fieldKey: string, next: string[]) {
    setSelections((prev) => ({ ...prev, [fieldKey]: next }));
  }

  function buildPayload() {
    const all = formAnswersToValues(props.fields, values, selections);
    return dropHiddenFieldValues(all, evaluation.visibleFieldKeys);
  }

  // Guide the operator to the first missing visible answer. The server still validates every submission.
  const missing = props.fields.filter((field) => {
    const key = field.fieldKey;
    if (!visible.has(key) || !required.has(key)) return false;
    if (field.fieldType === "MULTI_SELECT") return !selections[key]?.length;
    if (["PHOTO", "FILE", "SIGNATURE"].includes(field.fieldType)) return !media[key];
    return !values[key]?.trim();
  });
  const missingKeys = new Set(missing.map((field) => field.fieldKey));

  function focusFirstIssue() {
    if (typeof window === "undefined") return;
    window.setTimeout(() => {
      const field = surface.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      const control = field?.matches("input, select, textarea")
        ? field : field?.querySelector<HTMLElement>("input, select, textarea, button");
      (control ?? field ?? surface.current?.querySelector<HTMLElement>('[role="alert"]'))?.focus();
    });
  }

  function submit() {
    if (pending || props.readOnly) return;
    setAttempted(true);
    setOfflineNote(null);
    setError(null);
    setExistingRecordId(null);
    if (repeat.errors.length || missing.length || (correctiveRequired && !correctiveActionText.trim())) {
      focusFirstIssue();
      return;
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setOfflineNote(
        "You are offline. This entry has not been sent. Keep this form open and submit again when connected.",
      );
      return;
    }

    startTransition(async () => {
      const values = buildPayload();
      const mediaPayload = Object.values(media).filter((item) => visible.has(item.fieldKey));
      const corrective = outOfStandard ? correctiveActionText : null;
      try {
        const result =
          props.audience === "partner"
            ? await submitPartnerCanonicalLogAction({
                logAttachmentId: props.attachmentId,
                requirementKey: props.requirementKey,
                operationalDateKey: props.operationalDateKey,
                cycleStableKey: props.cycleStableKey,
                cycleLabel: props.cycleLabel,
                windowStartLocal: props.windowStartLocal,
                windowEndLocal: props.windowEndLocal,
                values,
                correctiveActionText: corrective,
                adHoc: props.adHoc === true,
                clientCommandId,
                followsRecordId: props.followsRecordId,
                media: mediaPayload,
                repeatRows,
              })
            : await submitCanonicalRunLogAction({
                facilityId: props.facilityId,
                departmentId: props.departmentId,
                logAttachmentId: props.attachmentId,
                requirementKey: props.requirementKey,
                operationalDateKey: props.operationalDateKey,
                cycleStableKey: props.cycleStableKey,
                cycleLabel: props.cycleLabel,
                windowStartLocal: props.windowStartLocal,
                windowEndLocal: props.windowEndLocal,
                values,
                correctiveActionText: corrective,
                adHoc: props.adHoc === true,
                clientCommandId,
                followsRecordId: props.followsRecordId,
                media: mediaPayload,
                repeatRows,
              });
        if (!result.ok) {
          setError(result.error);
          if (result.existingRecordId) setExistingRecordId(result.existingRecordId);
          return;
        }
        router.push(result.redirectTo);
        router.refresh();
      } catch {
        setError("Could not confirm the save. Keep this form open and retry the same answers, or check the Log Book first.");
      }
    });
  }

  return (
    <section ref={surface} data-testid="canonical-log-entry-form"
      className="records-ui min-w-0 [overflow-wrap:anywhere] text-slate-900 [&_input]:scroll-mt-28 [&_textarea]:scroll-mt-28 [&_button]:scroll-mt-28">
      <div className="records-panel">
      <EntryContext entry={props} />
      <div className="@container space-y-5 px-4 py-5 sm:px-6">
      {props.purposeType === "INSPECTION" ? (
        <InspectionAttention
          fields={props.fields}
          values={values}
          selections={selections}
          requiredFieldKeys={evaluation.requiredFieldKeys}
          visibleFieldKeys={[...visible]}
          sections={props.sections ?? []}
          passingScore={props.passingScore ?? null}
          criticalFailureForcesFailure={props.criticalFailureForcesFailure === true}
        />
      ) : null}

      {attempted && repeat.errors.length ? (
        <div role="alert" tabIndex={-1} className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          <p>Check these rows.</p>
          <ul>{repeat.errors.slice(0, 4).map((message, index) => <li key={index}>{message}</li>)}</ul>
        </div>
      ) : null}
      <CanonicalRepeatGroupControl
        groups={props.repeatingGroups ?? []}
        validation={repeat}
        showErrors={attempted}
        rows={repeatRows}
        onChange={setRepeatRows}
        readOnly={pending || props.readOnly}
      />
      {calculated.length > 0 ? (
        <ul className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg bg-[#e8f4f2] px-4 py-3 text-sm font-semibold text-teal-950 tabular-nums">
          {calculated.map((row) => (
            <li key={row.calculationKey}>
              {row.label}: {row.display}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="space-y-5 empty:hidden">
        {groupInspectionFields(
          props.fields.filter((field) => visible.has(field.fieldKey)),
          props.sections ?? [],
        ).map((group) => (
          <div key={group.key} className="divide-y divide-slate-200">
            {group.title ? (
              <div className="space-y-1 pb-3">
                <h2 className="text-base font-semibold text-slate-900">{group.title}</h2>
                {group.description ? <p className="records-muted text-sm">{group.description}</p> : null}
              </div>
            ) : null}
            {group.fields.map((field) => {
              const key = field.fieldKey;
              const raw = values[key] ?? "";
              const numeric = field.fieldType === "TEMPERATURE" || field.fieldType === "NUMBER";
              const oos = evaluation.fieldOutOfStandard[key] === true;
              const expected = numeric ? expectedRangeLabel(field) : null;
              const reason = evaluation.triggeringFields.find((row) => row.fieldKey === key)?.reason;
              const inRange = numeric && raw.trim() !== "" && Boolean(expected) && Number.isFinite(Number(raw)) && !oos &&
                (field.minNumber == null || Number(raw) >= Number(field.minNumber)) &&
                (field.maxNumber == null || Number(raw) <= Number(field.maxNumber));
              const choices = ["YES_NO", "PASS_NEEDS_ATTENTION", "COMPLIANCE"].includes(field.fieldType);
              const grouped = choices || field.fieldType === "MULTI_SELECT" || field.fieldType === "SIGNATURE";
              const invalid = attempted && missingKeys.has(key);
              const label = <>{field.label}{required.has(key) ? (
                <span className="text-teal-800"><span aria-hidden="true"> *</span><span className="sr-only"> required</span></span>
              ) : <span className="records-muted text-sm font-normal"> (optional)</span>}</>;
              const describedBy = [
                field.helpText && `${key}-hint`, expected && `${key}-range`, invalid && `${key}-error`,
                oos && `${key}-finding`,
              ].filter(Boolean).join(" ") || undefined;
              return (
                <div key={key} data-testid={`log-field-${key}`}
                  className="grid min-w-0 items-start gap-3 py-4 first:pt-0 last:pb-0 @min-[34rem]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @min-[34rem]:gap-6"
                  role={grouped ? "group" : undefined}
                  aria-labelledby={grouped ? `${key}-label` : undefined}
                  aria-describedby={grouped ? describedBy : undefined}
                  aria-invalid={grouped && invalid ? true : undefined}
                  tabIndex={grouped && invalid ? -1 : undefined}>
                  <div className="min-w-0 space-y-1">
                    {grouped ? (
                      <span className="block font-semibold" id={`${key}-label`}>{label}</span>
                    ) : (
                      <label className="block font-semibold" htmlFor={key}>{label}</label>
                    )}
                    {expected ? <p id={`${key}-range`} className="text-sm text-slate-700 tabular-nums">Expected {expected}</p> : null}
                    {field.helpText ? <p className="records-muted text-sm" id={`${key}-hint`}>{field.helpText}</p> : null}
                  </div>
                  <div className="min-w-0 space-y-2">
                    <CanonicalEvidenceFieldControl
                      field={field}
                      fieldId={key}
                      raw={raw}
                      selections={selections[key] ?? []}
                      disabled={pending || props.readOnly}
                      describedBy={describedBy}
                      invalid={invalid ? true : undefined}
                      onChange={(next) => {
                        if (next.raw !== undefined) setValue(key, next.raw);
                        if (next.selections) setFieldSelections(key, next.selections);
                        if (next.media !== undefined) {
                          setMedia((prev) => {
                            const copy = { ...prev };
                            if (next.media) copy[key] = next.media;
                            else delete copy[key];
                            return copy;
                          });
                        }
                      }}
                    />
                    {choices && !required.has(key) && raw && !pending && !props.readOnly ? (
                      <button type="button" className="min-h-11 text-sm text-teal-800 underline" onClick={() => setValue(key, "")}>
                        Clear choice
                      </button>
                    ) : null}
                    {invalid ? <p id={`${key}-error`} className="text-sm font-medium text-red-800">An answer is required.</p> : null}
                    {inRange ? <p className="text-sm font-medium text-emerald-800">Within range</p> : null}
                    {oos ? (
                      <p id={`${key}-finding`} className="rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950" data-testid="out-of-range">
                        {reason ?? "Outside expected range"}
                      </p>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {outOfStandard ? (
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950" data-testid="corrective-action-field">
          <label htmlFor="corrective-action" className="block font-semibold">
            {correctiveRequired ? "Corrective action required" : "Corrective action (optional)"}
            {correctiveRequired ? <span className="text-zinc-500"> *</span> : null}
          </label>
          <p id="finding-summary" className="text-sm">
            {[...evaluation.triggeringFields.map((row) => row.reason), ...repeat.reasons].join(" ") ||
              "Describe what you did in response to this result."}
          </p>
          <textarea
            id="corrective-action"
            value={correctiveActionText}
            disabled={pending || props.readOnly}
            rows={3}
            aria-required={correctiveRequired}
            aria-invalid={actionError ? true : undefined}
            aria-describedby="finding-summary"
            placeholder="Describe what you did and any follow-up needed."
            onChange={(e) => setCorrectiveActionText(e.target.value)}
            className="block w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-base text-slate-900 aria-invalid:border-red-700"
          />
        </div>
      ) : null}

      </div>
      <footer className="space-y-3 border-t border-[#d5dee7] px-4 py-4 sm:px-6">
        {error || actionError || (attempted && missing.length > 0) ? (
          <div role="alert" tabIndex={-1} className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            <p>{error ?? (missing.length ? `Answer the required question “${missing[0].label}”.` : actionError)}</p>
            {existingRecordId ? (
              <Link
                href={`${props.audience === "partner" ? "/partner/logs/records" : "/staffing/logs/records"}/${existingRecordId}`}
                className="inline-flex min-h-11 items-center font-semibold underline underline-offset-2"
              >
                View record
              </Link>
            ) : null}
          </div>
        ) : null}
        {props.readOnly ? null : <ConnectionNote attemptedOffline={offlineNote} />}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p className="records-muted mr-auto text-sm">
            {props.readOnly ? "View only" : pending ? "Waiting for confirmation" :
              props.followsRecordId ? "Linked to the original check" :
              props.adHoc ? "Separate from scheduled checks" : "* Required"}
          </p>
          <Link href={props.cancelHref} className="records-secondary min-h-12">
            {props.readOnly ? "Back" : "Cancel"}
          </Link>
          <button type="button" disabled={pending || props.readOnly} onClick={submit}
            className="records-primary min-h-12 min-w-32 disabled:opacity-60"
            data-testid="submit-log">
            {pending ? "Submitting…" : "Submit"}
          </button>
        </div>
      </footer>
      </div>
    </section>
  );
}

function groupInspectionFields(
  fields: FieldDef[],
  sections: Array<{ sectionKey: string; label: string; description?: string | null; displaySequence: number }>,
) {
  if (sections.length === 0 && fields.every((field) => !field.sectionKey)) {
    return [{ key: "all", title: null as string | null, description: null as string | null, fields }];
  }
  const groups: Array<{ key: string; title: string | null; description: string | null; fields: FieldDef[] }> = [];
  const byKey = new Map<string, FieldDef[]>();
  for (const field of fields) {
    const key = field.sectionKey?.trim() || "";
    const list = byKey.get(key) ?? [];
    list.push(field);
    byKey.set(key, list);
  }
  const ordered = [...sections].sort((a, b) => a.displaySequence - b.displaySequence);
  for (const section of ordered) {
    const rows = byKey.get(section.sectionKey);
    if (!rows || rows.length === 0) continue;
    groups.push({
      key: section.sectionKey,
      title: section.label,
      description: section.description ?? null,
      fields: rows,
    });
    byKey.delete(section.sectionKey);
  }
  for (const [key, rows] of byKey) {
    if (rows.length === 0) continue;
    groups.push({ key: key || "general", title: key ? key : null, description: null, fields: rows });
  }
  return groups;
}

function InspectionAttention(props: {
  fields: FieldDef[];
  values: Record<string, string>;
  selections: Record<string, string[]>;
  requiredFieldKeys: string[];
  visibleFieldKeys: string[];
  sections: Array<{ sectionKey: string; label: string; description?: string | null; displaySequence: number }>;
  passingScore: number | null;
  criticalFailureForcesFailure: boolean;
}) {
  const score = evaluateInspectionPreview({
    purposeType: "INSPECTION",
    passingScore: props.passingScore,
    criticalFailureForcesFailure: props.criticalFailureForcesFailure,
    sections: props.sections,
    fields: props.fields,
    values: formAnswersToValues(props.fields, props.values, props.selections),
    requiredFieldKeys: props.requiredFieldKeys,
    visibleFieldKeys: props.visibleFieldKeys,
  });
  const text = inspectionProgress(score);
  if (!text) return null;
  return (
    <p className={score?.exceptions.length
      ? "rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950"
      : "rounded-lg border border-[#cfe3f4] bg-[#e4f0ff] px-3 py-3 text-sm font-medium text-[#15508a]"}
      data-testid="inspection-progress" role="status">
      {text}
    </p>
  );
}
