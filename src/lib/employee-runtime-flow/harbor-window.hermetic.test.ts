import assert from "node:assert/strict";
import test from "node:test";

import type { RuntimeLocationState } from "@/lib/runtime-location-state";

import { collectHarborEvidence } from "./evidence";

function state(window: {
  start: string | null;
  end: string | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
}): RuntimeLocationState {
  return {
    identity: { location: { spaceId: "s" } },
    asOf: {
      operationalDateKey: "2026-12-14",
      timezone: "America/New_York",
      now: new Date("2026-12-14T17:08:00.000Z"),
    },
    evidence: {
      items: [{
        displayName: "Closing check",
        productState: "UPCOMING",
        window,
        needsSupervisorReview: false,
      }],
    },
  } as RuntimeLocationState;
}

test("a local-only overnight Harbor window ends on the next facility date", () => {
  const [record] = collectHarborEvidence([
    state({ start: "22:00", end: "01:00", startsAt: null, endsAt: null }),
  ]);
  assert.equal(record?.window.startsAt?.toISOString(), "2026-12-15T03:00:00.000Z");
  assert.equal(record?.window.endsAt?.toISOString(), "2026-12-15T06:00:00.000Z");
});

test("supplied Harbor instants stay authoritative", () => {
  const startsAt = new Date("2026-12-15T03:30:00.000Z");
  const endsAt = new Date("2026-12-15T07:15:00.000Z");
  const [record] = collectHarborEvidence([
    state({ start: "22:00", end: "01:00", startsAt, endsAt }),
  ]);
  assert.equal(record?.window.startsAt, startsAt);
  assert.equal(record?.window.endsAt, endsAt);
});

test("a Harbor window with one local clock stays unknown", () => {
  const [record] = collectHarborEvidence([
    state({ start: "22:00", end: null, startsAt: null, endsAt: null }),
  ]);
  assert.equal(record?.window.startsAt, null);
  assert.equal(record?.window.endsAt, null);
});
