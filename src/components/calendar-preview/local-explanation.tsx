"use client";

import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { previewQueryFields } from "@/lib/calendar-preview/query";

function subscribeToFragment(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

const browserFragment = () => window.location.hash;
const serverFragment = () => null;
function useLocalExplanation() {
  const fragment = useSyncExternalStore(subscribeToFragment, browserFragment, serverFragment);
  if (fragment === null) return null;
  const explanation = new URLSearchParams(fragment.slice(1)).get("reason")?.trim() ?? "";
  return explanation.length <= 300 ? explanation : "";
}

export function LocalExplanation() {
  const text = useLocalExplanation();
  return text ? (
    <p className="text-sm">
      <strong>Your comparison reason</strong> · {text}
    </p>
  ) : null;
}

export function LocalComparisonForm({
  path,
  selected,
  placeKey,
  label,
  children,
  fieldClass,
  buttonClass,
}: {
  path: string;
  selected: boolean;
  placeKey: string;
  label: string;
  children: ReactNode;
  fieldClass: string;
  buttonClass: string;
}) {
  const previous = useLocalExplanation();
  const [edited, setEdited] = useState<string | null>(null);
  const text = edited ?? (selected ? (previous ?? "") : "");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const explanation = text.trim();
    if (!explanation || explanation.length > 300) {
      const input = form.querySelector<HTMLInputElement>("input[data-local-explanation]");
      input?.setCustomValidity("Enter a reason of 1–300 characters.");
      input?.reportValidity();
      return;
    }
    const destination = new URL(path, window.location.origin);
    const fields = new FormData(form);
    for (const key of previewQueryFields) {
      const value = fields.get(key);
      if (typeof value === "string") destination.searchParams.set(key, value);
    }
    destination.hash = new URLSearchParams({ reason: explanation }).toString();
    if (destination.pathname === window.location.pathname && destination.search === window.location.search) {
      // Fragment-only navigation would leave the previous authorization and source snapshot on screen.
      window.history.replaceState(window.history.state, "", destination);
      window.location.reload();
    } else {
      window.location.assign(destination);
    }
  }
  const id = "reason-" + placeKey;
  return (
    <form method="get" action={path} onSubmit={submit} className="space-y-3 border-t border-zinc-200 pt-3">
      {children}
      <div>
        <label htmlFor={id} className="block text-sm font-medium">
          Reason for this comparison
        </label>
        <input
          id={id}
          data-local-explanation
          disabled={previous === null}
          type="text"
          maxLength={300}
          required
          autoComplete="off"
          value={text}
          onChange={(event) => {
            event.target.setCustomValidity("");
            setEdited(event.target.value);
          }}
          aria-describedby={id + "-hint"}
          className={fieldClass}
        />
        <p id={id + "-hint"} className="mt-1 text-xs text-zinc-600">
          The note stays in your browser address. Copying the full link includes the note.
        </p>
      </div>
      <button type="submit" disabled={previous === null} className={buttonClass}>
        Compare at {label}
      </button>
      <noscript>Enable JavaScript to keep your comparison reason with the preview.</noscript>
    </form>
  );
}
