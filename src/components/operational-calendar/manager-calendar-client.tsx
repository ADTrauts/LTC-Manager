"use client";

import { startTransition, useOptimistic } from "react";
import { useRouter } from "next/navigation";

import { managerCalendarHref } from "./calendar-model";
import type { ManagerCalendarSelection } from "@/lib/calendar-preview/manager-calendar";
import type { Selection, Snapshot } from "./calendar-model";
import { OperationalCalendar } from "./operational-calendar";

export function ManagerCalendarClient({
  path,
  minDate,
  selection,
  snapshot,
}: {
  path: string;
  minDate: string;
  selection: ManagerCalendarSelection;
  snapshot: Snapshot;
}) {
  const router = useRouter();
  // The optimistic choice lives only for this navigation, never in a cached revision.
  const [current, choose] = useOptimistic<Selection>(selection);

  function go(choice: Selection) {
    if (choice.date < minDate) return;
    startTransition(() => {
      choose(choice);
      router.push(managerCalendarHref(path, choice));
    });
  }

  const waiting = current.date !== selection.date || current.placeId !== selection.placeId || current.view !== selection.view;
  const shown: Snapshot = waiting
    ? { ...snapshot, placeId: current.placeId, days: {}, summaries: {}, revision: `${snapshot.revision}:pending` }
    : snapshot;

  return (
    <OperationalCalendar
      snapshot={shown}
      selection={current}
      onSelect={go}
      managerView={{ minDate }}
    />
  );
}
