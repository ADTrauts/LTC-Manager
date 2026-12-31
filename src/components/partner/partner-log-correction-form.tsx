"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { correctPartnerCanonicalLogAction } from "@/app/partner/logs/actions";
import { CanonicalEvidenceFieldControl } from "@/components/canonical-logs/canonical-evidence-field-control";
import { formAnswersToValues } from "@/lib/canonical-logs/evidence-rules";
import type { CorrectionField } from "@/lib/canonical-logs/load-run-log-record";

function isSavedEvidence(field: CorrectionField) {
  return ["PHOTO", "FILE", "SIGNATURE"].includes(field.fieldType);
}

export function PartnerLogCorrectionForm({
  recordId,
  fields,
  correctiveActionText,
}: {
  recordId: string;
  fields: CorrectionField[];
  correctiveActionText: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((field) => [field.fieldKey, field.raw])),
  );
  const [action, setAction] = useState(correctiveActionText ?? "");
  const [selections, setSelections] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(fields.map((field) => [field.fieldKey, field.selections])),
  );

  function submit() {
    setError(null);
    if (!reason.trim()) {
      setError("A correction reason is required.");
      return;
    }
    const payload = formAnswersToValues(fields.filter((field) => !isSavedEvidence(field)), values, selections);
    if (payload.some((value) => value.valueNumber != null && !Number.isFinite(value.valueNumber))) {
      setError("Enter a valid number for each measurement.");
      return;
    }
    startTransition(async () => {
      const result = await correctPartnerCanonicalLogAction({
        recordId, reason, values: payload,
        ...(action !== (correctiveActionText ?? "") ? { correctiveActionText: action } : {}),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(result.redirectTo);
      router.refresh();
    });
  }

  return (
    <form
      className="space-y-3 rounded-md border border-zinc-200 bg-white p-4"
      data-testid="partner-log-correction"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="text-sm font-medium">Correct this record</p>
      {fields.map((field) => (
        <fieldset key={field.fieldKey} className="space-y-1 text-sm" disabled={pending}>
          <legend className="font-medium">{field.label}</legend>
          {isSavedEvidence(field) ? (
            <p className="text-xs text-zinc-600">Saved evidence is read-only.</p>
          ) : (
            <CanonicalEvidenceFieldControl
              field={field}
              fieldId={`correct-${field.fieldKey}`}
              raw={values[field.fieldKey] ?? ""}
              selections={selections[field.fieldKey] ?? []}
              disabled={pending}
              onChange={({ raw, selections: next }) => {
                if (raw !== undefined) setValues((prev) => ({ ...prev, [field.fieldKey]: raw }));
                if (next) setSelections((prev) => ({ ...prev, [field.fieldKey]: next }));
              }}
            />
          )}
        </fieldset>
      ))}
      <label className="block text-sm">
        Corrective action
        <textarea
          value={action}
          onChange={(event) => setAction(event.target.value)}
          className="mt-1 w-full rounded-md border border-zinc-300 px-2 py-1.5"
        />
      </label>
      <label className="block text-sm">
        Reason
        <textarea
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          className="mt-1 w-full rounded-md border border-zinc-300 px-2 py-1.5"
        />
      </label>
      {error ? <p role="alert" className="text-sm text-red-800">{error}</p> : null}
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white"
      >
        {pending ? "Saving…" : "Save correction"}
      </button>
    </form>
  );
}
