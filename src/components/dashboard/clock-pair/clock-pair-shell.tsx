"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import { invalidateStaleDashboardClockState } from "@/lib/dashboard/clock-pair-storage";

import { CLOCK_DETAIL_CSS } from "./clock-detail-css";
import { CLOCK_PAIR_CSS } from "./clock-pair-css";

const ClockPairContext = createContext<{
  expanded: boolean;
  setExpanded: (value: boolean) => void;
} | null>(null);

export function useClockPairExpansion() {
  return useContext(ClockPairContext);
}

function readExpanded(storageKey: string | null): boolean {
  if (!storageKey || typeof window === "undefined") return false;
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(`${storageKey}:detail`) ?? "null") as { expanded?: boolean } | null;
    return saved?.expanded === true;
  } catch {
    return false;
  }
}

function subscribe() {
  return () => {};
}

/** Client shell so expansion can hide the compact pair without a second route. */
export function ClockPairShell({
  children,
  storageKey = null,
}: {
  children: ReactNode;
  storageKey?: string | null;
}) {
  // Restore only until the first explicit open, close or invalidation in this scope.
  const [choice, setChoice] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    invalidateStaleDashboardClockState(storageKey);
  }, [storageKey]);
  const restored = useSyncExternalStore(subscribe, () => readExpanded(storageKey), () => false);
  const expanded = choice ?? restored;
  const setExpanded = useCallback((next: boolean) => {
    setChoice(next);
    if (next || !storageKey) return;
    try {
      window.sessionStorage.removeItem(`${storageKey}:detail`);
    } catch {
      // In-memory navigation still works when storage is blocked.
    }
  }, [storageKey]);
  const value = useMemo(() => ({ expanded, setExpanded }), [expanded, setExpanded]);
  return (
    <ClockPairContext.Provider value={value}>
      <div data-testid="dashboard-clock-pair" data-expanded={expanded ? "true" : "false"}>
        <style href="dashboard-clock-pair">{CLOCK_PAIR_CSS}</style>
        <style href="dashboard-clock-detail">{CLOCK_DETAIL_CSS}</style>
        {children}
      </div>
    </ClockPairContext.Provider>
  );
}
