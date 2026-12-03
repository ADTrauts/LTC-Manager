"use client";

import { useActionState, useState } from "react";

import type { federalHolidayReferencesForYear } from "@/lib/facility-date-context/federal-holidays";
import { saveObservanceAction, setObservanceDrafterAction } from "./actions";

type References = ReturnType<typeof federalHolidayReferencesForYear>;
type Result = { ok: boolean; message: string } | null;
export type ObservanceFormValues = {
  id: string;
  revision: number;
  label: string;
  serviceDate: string;
  referenceId: string | null;
};

const field = "mt-1 block w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm";
const button = "rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-50 disabled:opacity-50";
const primary = "rounded-md bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-700 disabled:opacity-50";

function Feedback({ result }: { result: Result }) {
  return result && <p role="status" className={result.ok ? "text-sm text-emerald-800" : "text-sm text-red-800"}>{result.message}</p>;
}

export function ObservanceEditor({ facilityId, initial, mode, references, canPublish }: {
  facilityId: string;
  initial: ObservanceFormValues;
  mode: "new" | "draft" | "published";
  references: References;
  canPublish: boolean;
}) {
  const [result, action, pending] = useActionState(saveObservanceAction, null);
  const [label, setLabel] = useState(initial.label);
  const [date, setDate] = useState(initial.serviceDate);
  const [referenceId, setReferenceId] = useState(initial.referenceId ?? "");
  const [reason, setReason] = useState("");
  function chooseReference(id: string) {
    setReferenceId(id);
    const selected = references.find((reference) => reference.id === id);
    if (selected) {
      setLabel(selected.label);
      setDate(selected.serviceDate);
    }
  }

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="facilityId" value={facilityId} />
      <input type="hidden" name="occurrenceId" value={initial.id} />
      <input type="hidden" name="expectedRevision" value={initial.revision} />
      {mode === "new" && references.length > 0 ? (
        <label className="block text-sm font-medium">Federal reference
          <select className={field} name="referenceId" value={referenceId} onChange={(event) => chooseReference(event.target.value)}>
            <option value="">Facility-defined observance</option>
            {references.map((reference) => (
              <option key={reference.id} value={reference.id}>
                {reference.label} · {reference.kind === "observed" ? "Federal observed" : "Actual"} · {reference.serviceDate}
              </option>
            ))}
          </select>
        </label>
      ) : <input type="hidden" name="referenceId" value={referenceId} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium">Facility observance name
          <input className={field} name="label" maxLength={160} required value={label} onChange={(event) => setLabel(event.target.value)} />
        </label>
        <label className="block text-sm font-medium">Facility observance date
          <input className={field} type="date" name="serviceDate" required value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
      </div>
      {mode === "published" && (
        <label className="block text-sm font-medium">Reason for correction or cancellation
          <input className={field} name="reason" maxLength={1000} required value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {mode !== "published" && <button className={button} disabled={pending} name="operation" value="DRAFT">Save private draft</button>}
        {mode === "draft" && canPublish && <button className={primary} disabled={pending} name="operation" value="PUBLISH">Publish observance</button>}
        {mode === "published" && canPublish && <>
          <button className={primary} disabled={pending} name="operation" value="CORRECT">Publish correction</button>
          <button className={button} disabled={pending} name="operation" value="CANCEL">Cancel observance</button>
        </>}
      </div>
      <Feedback result={result} />
    </form>
  );
}

export function DrafterAccessForm({ facilityId, candidates, remove }: {
  facilityId: string;
  candidates: { id: string; label: string }[];
  remove: boolean;
}) {
  const [result, action, pending] = useActionState(setObservanceDrafterAction, null);
  if (!candidates.length) return null;
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="facilityId" value={facilityId} />
      <input type="hidden" name="permission" value={remove ? "revoke" : "grant"} />
      <label className="block text-sm font-medium">{remove ? "Current drafters" : "Designate a drafter"}
        <select name="userId" className={field} required defaultValue="">
          <option value="" disabled>Choose a person</option>
          {candidates.map((person) => <option key={person.id} value={person.id}>{person.label}</option>)}
        </select>
      </label>
      <button className={button} disabled={pending}>{remove ? "Remove draft access" : "Grant draft access"}</button>
      <Feedback result={result} />
    </form>
  );
}
