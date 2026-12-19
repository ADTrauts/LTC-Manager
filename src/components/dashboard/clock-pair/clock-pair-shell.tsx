import type { ReactNode } from "react";

import { CLOCK_PAIR_CSS } from "./clock-pair-css";

/** Server shell so each card's Suspense boundary can replace its own fallback. */
export function ClockPairShell({ children }: { children: ReactNode }) {
  return (
    <div data-testid="dashboard-clock-pair">
      <style href="dashboard-clock-pair">{CLOCK_PAIR_CSS}</style>
      {children}
    </div>
  );
}
