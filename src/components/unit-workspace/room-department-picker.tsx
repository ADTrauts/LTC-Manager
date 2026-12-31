"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

/** The room is reauthorized after the standard sidebar switch. */
export function RoomDepartmentPicker({
  departments,
}: {
  departments: readonly { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(false);

  function select(id: string) {
    setError(false);
    startTransition(async () => {
      try {
        const response = await fetch("/api/auth/active-department", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ departmentId: id }),
        });
        if (!response.ok || (await response.json()).ok !== true) {
          setError(true);
          return;
        }
        router.refresh();
      } catch {
        setError(true);
      }
    });
  }

  return (
    <div role="group" aria-label="Department for this room" aria-busy={pending} className="space-y-2">
      {departments.map(({ id, name }) => (
        <button key={id} type="button" disabled={pending} onClick={() => select(id)}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-zinc-300 px-4 py-3 text-left text-sm font-medium hover:bg-zinc-50 focus-visible:outline-offset-2 disabled:opacity-60">
          {name}<span aria-hidden="true">→</span>
        </button>
      ))}
      {pending ? <p role="status" className="text-sm">Updating department…</p> : null}
      {error ? <p role="alert" className="text-sm text-red-700">Could not update the department. Check your connection and try again.</p> : null}
    </div>
  );
}

export function ResetRoomDepartment() {
  return (
    <section className="mx-auto max-w-xl space-y-4 rounded-xl border border-zinc-200 bg-white p-5">
      <h1 className="text-xl font-semibold">Reset your department</h1>
      <p>The saved department is no longer available. Clear the selection to continue with your current access.</p>
      <RoomDepartmentPicker departments={[{ id: "", name: "Clear saved department" }]} />
    </section>
  );
}
