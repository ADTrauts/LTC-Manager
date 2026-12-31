import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { ClockAttentionCard, ClockPairShell, ClockTimelineCard } from "./clock-pair";
import { referenceClock } from "./reference-fixture";
import { DashboardClockShiftNow } from "./clock-slots";

const intents: string[] = [];

function markup(state: "lunch" | "breakfast" | "dinner" | "after" | "complete", controls: boolean) {
  const sample = referenceClock(state);
  return renderToStaticMarkup(
    <ClockPairShell>
      <ClockTimelineCard
        clock={sample.clock}
        state="ready"
        message={null}
        size="L"
        rows="1"
        lockedPeriodId={sample.selectedPeriodId}
        actions={
          controls
            ? {
                onExpand: () => intents.push("expand"),
                onServeries: () => intents.push("serveries"),
                onIllustration: (periodId) => intents.push(`illustration:${periodId}`),
                onSelectRow: (row) => intents.push(`row:${row.kind}:${row.id}`),
              }
            : undefined
        }
      />
      <ClockAttentionCard view={sample.attention} size="L" rows="1" />
    </ClockPairShell>,
  );
}

test("an empty period states that it has no Key Points", () => {
  const sample = referenceClock("lunch");
  const clock = {
    ...sample.clock,
    periods: sample.clock.periods.map((period) =>
      period.id === sample.clock.focusedPeriodId ? { ...period, rows: [] } : period,
    ),
  };
  const html = renderToStaticMarkup(
    <ClockPairShell>
      <ClockTimelineCard
        clock={clock}
        state="ready"
        message={null}
        size="L"
        rows="1"
        lockedPeriodId={sample.selectedPeriodId}
      />
    </ClockPairShell>,
  );
  assert.equal(html.includes("No Key Points in this part."), true);
  assert.equal(html.includes('class="nowLine"'), false);
  assert.equal(html.includes("Today's rhythm is unavailable."), false);
});

test("the reference lunch markup keeps the approved rows and attention lines", () => {
  const html = markup("lunch", true);
  for (const text of ["Serveries", "Expand", "Breakfast", "Lunch", "Dinner", "11:45 AM", "Servery ready", "17 of 17", "12:00 PM", "Service started", "15 of 17", "12:08 PM", "Now", "1:15 PM", "Lunch due", "In 1h 7m", "Cleanup", "Needs attention", "1B Lighthouse", "Revised to 12:15 PM", "2C Front Park", "8m past plan", "Menu setup", "Food and Nutrition"]) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /Today.+s timeline/);
  assert.match(html, /data-intent="expand"/);
  assert.match(html, /data-intent="serveries"/);
  assert.match(html, /data-intent="illustration"/);
  assert.match(html, /data-intent="row"/);
  assert.match(html, /data-period="lunch"/);
  assert.equal(html.includes("data-intent=\"now\""), false);
});

test("browsing another day part keeps the live progress off that rail", () => {
  const breakfast = markup("breakfast", false);
  assert.ok(breakfast.includes("Ended"));
  assert.ok(breakfast.includes(">Now<"));
  assert.equal(breakfast.includes("data-intent=\"expand\""), false);
  assert.equal(breakfast.includes("data-intent=\"row\""), false);
  const dinner = markup("dinner", false);
  assert.ok(dinner.includes("Upcoming"));
  assert.ok(dinner.includes("In 4h 17m"));
});

test("later sample states keep the completed row and drop cleared attention", () => {
  const after = markup("after", false);
  assert.ok(after.includes("16 of 17"));
  assert.equal(after.includes("2C Front Park"), false);
  const complete = markup("complete", false);
  assert.ok(complete.includes("12:18 PM"));
  assert.ok(complete.includes("In 57m"));
  assert.equal(complete.includes("1B Lighthouse"), false);
  assert.ok(complete.includes("Menu setup"));
});

test("a leftover expanded session from another department does not expand this pair", () => {
  const sample = referenceClock("lunch");
  const previous = globalThis.window;
  globalThis.window = {
    sessionStorage: {
      length: 1,
      key: () => "vssyl-dashboard-clock:other:2026-12-13:detail",
      getItem: (key: string) =>
        key === "vssyl-dashboard-clock:other:2026-12-13:detail" ? JSON.stringify({ expanded: true }) : null,
    },
  } as unknown as Window & typeof globalThis;
  try {
    const html = renderToStaticMarkup(
      <ClockPairShell storageKey="vssyl-dashboard-clock:dietary:2026-12-14">
        <ClockTimelineCard clock={sample.clock} detail={null} state="ready" message={null} size="L" rows="1" />
        <ClockAttentionCard view={sample.attention} size="L" rows="1" />
      </ClockPairShell>,
    );
    assert.match(html, /data-expanded="false"/);
  } finally {
    if (previous) globalThis.window = previous;
    else delete (globalThis as { window?: Window }).window;
  }
});

test("the supervisor clock keeps Shift now identity and the pace line", () => {
  const sample = referenceClock("lunch");
  const html = renderToStaticMarkup(
    <ClockPairShell>
      <ClockTimelineCard
        clock={sample.clock}
        state="ready"
        message={null}
        size="L"
        rows="1"
        lockedPeriodId={sample.selectedPeriodId}
        title="Shift now"
        cardId="shift_now"
        shiftStatus={{ pace: "Late", paceTone: "late", staffingCaution: "Staffing unavailable", firstOpen: "Service started", planned: "12:00 PM" }}
      />
      <ClockAttentionCard view={sample.attention} size="M" rows="1" />
    </ClockPairShell>,
  );
  assert.match(html, /Shift now/);
  assert.match(html, /dashboard-card-shift_now/);
  assert.equal(html.includes("Today's timeline"), false);
  assert.equal(html.includes("dashboard-card-timeline"), false);
  assert.match(html, /Operating Rhythm/);
  assert.match(html, /data-tone="attention">Staffing unavailable/);
  assert.match(html, /First open/);
  assert.match(html, /Service started/);
  assert.match(html, /planned 12:00 PM/);
});

test("a completed shift still shows the known service window", async () => {
  const { clock } = referenceClock("complete");
  const card = await DashboardClockShiftNow({
    viewer: { scope: { kind: "DEPARTMENT", departmentId: clock.departmentId } },
    facts: { runPresentation: async () => ({ dashboardClock: clock, dashboardClockDetail: null }) },
    eligible: {
      card: {
        id: "shift_now",
        load: async () => ({ state: "quiet", message: "Tracked Key Points complete." }),
      },
    },
    size: "L",
    rows: 1,
    storageKey: null,
    faultCardId: null,
  } as unknown as Parameters<typeof DashboardClockShiftNow>[0]);
  const html = renderToStaticMarkup(<ClockPairShell>{card}</ClockPairShell>);
  assert.match(html, /Tracked Key Points complete/);
  assert.ok(html.includes(clock.periods.find((row) => row.id === clock.focusedPeriodId)!.windowLabel));
});
