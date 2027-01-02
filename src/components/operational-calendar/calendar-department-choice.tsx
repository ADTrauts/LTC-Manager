"use client";

import { useState } from "react";
import { ArrowRight, CalendarDays } from "lucide-react";

import { RUN_THEME } from "./run-theme";

export function CalendarDepartmentChoice({ department }: { department: { id: string; name: string } }) {
  const [state, setState] = useState<"idle" | "opening" | "error">("idle");

  async function openCalendar() {
    if (state === "opening") return;
    setState("opening");
    try {
      const response = await fetch("/api/auth/active-department", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ departmentId: department.id }),
      });
      if (!response.ok || (await response.json()).ok !== true) {
        setState("error");
        return;
      }
      // Reload the shell with the new cookie and no stale place or date.
      window.location.replace("/calendar");
    } catch {
      setState("error");
    }
  }

  return (
    <div data-run-calendar="">
      <style>{RUN_THEME}</style>
      <h1 className="py-6 text-3xl font-semibold tracking-tight text-slate-800">Calendar</h1>
      <section aria-labelledby="calendar-department-title" className="mx-auto mt-4 max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:mt-16 sm:p-8">
        <CalendarDays aria-hidden className="mb-5 size-11 rounded-xl bg-teal-50 p-2.5 text-teal-800" />
        <h2 id="calendar-department-title" className="text-xl font-semibold tracking-tight text-slate-800">
          Choose a department
        </h2>
        <p className="mt-2 mb-6 leading-5 text-slate-600">
          Open a department to see its events and service times.
        </p>
        <button type="button" disabled={state === "opening"} onClick={openCalendar}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg bg-[#286b63] px-4 py-3 text-left font-semibold text-white hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-700 disabled:opacity-70">
          <span className="break-words">{state === "opening" ? "Opening…" : department.name}</span>
          <ArrowRight className="size-4 shrink-0" aria-hidden />
        </button>
        {state === "error" && (
          <p role="alert" className="mt-4 text-red-800">Could not open this department. Refresh and try again.</p>
        )}
      </section>
    </div>
  );
}
