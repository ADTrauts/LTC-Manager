import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { loadGoverningActivations, type CalendarDecisionBoard } from "./governing";

const KEY = "2027-01-07";
const BOARD: CalendarDecisionBoard = {
  facilityId: "facility-a",
  departmentId: "dietary-a",
  serviceDateKey: KEY,
};
const BEFORE_MIDNIGHT = new Date("2027-01-07T04:59:59.000Z");
const FACILITY_MIDNIGHT = new Date("2027-01-07T05:00:00.000Z");
const MARKER = "private-do-not-project";

type Period = {
  id: string;
  organizationId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

type Decision = {
  id: string;
  number: number;
  action: string;
  facilityId: string;
  departmentId: string;
  serviceDate: Date;
  operatorPeriodId: string | null;
  snapshot: Record<string, unknown>;
  reason?: string;
  actorUserId?: string;
  boardFingerprint?: string;
};

function civil(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}

function side(alternative: boolean) {
  const stableKey = alternative ? "retail-short" : "retail-normal";
  const id = alternative ? "short-r2" : "normal-r1";
  const startLocal = alternative ? "11:00" : "10:00";
  const endLocal = alternative ? "13:00" : "14:00";
  const label = alternative ? "Holiday retail" : "Retail";
  const startsAt = KEY + (alternative ? "T16:00:00.000Z" : "T15:00:00.000Z");
  const endsAt = KEY + (alternative ? "T18:00:00.000Z" : "T19:00:00.000Z");
  return {
    periods: [
      {
        id,
        stableKey,
        version: alternative ? 2 : 1,
        label,
        parentStableKey: null,
        startLocal,
        endLocal,
        overnight: false,
        startsAt,
        endsAt,
      },
    ],
    coverage: [
      {
        sourceItemId: `${id}-cook`,
        templateId: "coverage-1",
        templateStableKey: "coverage",
        templateVersion: 1,
        roleKey: "COOK",
        roleLabel: "Cook",
        requiredCount: alternative ? 1 : 2,
        cycleStableKey: stableKey,
        cycleLabel: label,
        unitId: "retail",
        spaceId: "counter",
        startsAt,
        endsAt,
        startLocal,
        endLocal,
      },
    ],
    keyTimes: [],
  };
}

function decision(action = "ACTIVATE", number = 1, overrides: Partial<Decision> = {}): Decision {
  return {
    id: `decision-${number}`,
    number,
    action,
    facilityId: BOARD.facilityId,
    departmentId: BOARD.departmentId,
    serviceDate: civil(KEY),
    operatorPeriodId: null,
    reason: `${MARKER}-reason`,
    actorUserId: `${MARKER}-actor`,
    boardFingerprint: "b".repeat(64),
    snapshot: {
      placeKey: "SPACE:counter",
      place: { id: "counter", kind: "SPACE", unitId: "retail", label: "Retail counter" },
      responsibleSpaceIds: ["counter"],
      ordinaryPeriodId: "normal-r1",
      alternativePeriodId: "short-r2",
      ordinaryStableKey: "retail-normal",
      alternativeStableKey: "retail-short",
      timezone: "America/New_York",
      operatorOrganizationId: "home",
      basis: "a".repeat(64),
      observance: `${MARKER}-observance`,
      ordinary: side(false),
      alternative: side(true),
    },
    ...overrides,
  };
}

function operator(
  id = "op-1",
  organizationId = "vendor",
  from = "2027-01-01",
  to: string | null = null,
): Period {
  return {
    id,
    organizationId,
    effectiveFrom: civil(from),
    effectiveTo: to ? civil(to) : null,
  };
}

function reader(options: {
  rows?: Decision[];
  periods?: Period[];
  home?: string;
  down?: boolean;
  missing?: boolean;
}) {
  const rows = options.rows ?? [decision()];
  const periods = options.periods ?? [];
  return {
    departmentCalendarDecision: {
      findFirst: async (query: {
        where: { facilityId: string; departmentId: string; serviceDate: Date };
        orderBy: { number: "desc" };
      }) => {
        if (options.missing) throw new Error("relation DepartmentCalendarDecision does not exist");
        if (options.down) throw new Error("Synthetic store unavailable");
        const found = [...rows]
          .filter(
            (row) =>
              row.facilityId === query.where.facilityId &&
              row.departmentId === query.where.departmentId &&
              row.serviceDate.getTime() === query.where.serviceDate.getTime(),
          )
          .sort((a, b) => b.number - a.number)[0];
        return found ?? null;
      },
    },
    departmentOperatorRelationship: {
      findMany: async () => periods,
    },
    facility: {
      findUnique: async () => ({ organizationId: options.home ?? "home" }),
    },
  };
}

async function load(
  options: Parameters<typeof reader>[0] = {},
  board: CalendarDecisionBoard = BOARD,
  now = BEFORE_MIDNIGHT,
) {
  return loadGoverningActivations(reader(options) as never, board, now);
}

describe("Calendar governing decision reader", () => {
  it("returns no activation for an empty store or a latest withdrawal", async () => {
    assert.deepEqual(await load({ rows: [] }), []);
    assert.deepEqual(await load({ rows: [decision(), decision("WITHDRAW", 2)] }), []);
  });

  it("keeps a later edition after withdrawal and prefers the highest number", async () => {
    const [activation] = await load({
      rows: [decision("WITHDRAW", 2), decision("ACTIVATE", 3), decision()],
    });
    assert.equal(activation?.id, "decision-3");
    const [revised] = await load({
      rows: [decision("REVISE", 2), { ...decision(), recordedAt: FACILITY_MIDNIGHT } as Decision],
    });
    assert.equal(revised?.id, "decision-2");
  });

  it("projects the ordinary Thursday retail basis without private fields", async () => {
    const [activation] = await load();
    assert.equal(activation?.ordinary.coverage[0]?.requiredCount, 2);
    assert.equal(activation?.alternative.coverage[0]?.requiredCount, 1);
    assert.equal(activation?.ordinary.periods[0]?.startsAt, `${KEY}T15:00:00.000Z`);
    assert.equal(activation?.alternative.periods[0]?.endsAt, `${KEY}T18:00:00.000Z`);
    const serialized = JSON.stringify(activation);
    assert.equal(serialized.includes(MARKER), false);
    assert.equal(serialized.includes("a".repeat(64)), false);
    assert.equal(serialized.includes("b".repeat(64)), false);
  });

  it("isolates another facility, Department or date", async () => {
    assert.deepEqual(
      await load({
        rows: [
          decision("ACTIVATE", 4, { facilityId: "elsewhere" }),
          decision("ACTIVATE", 5, { departmentId: "elsewhere" }),
          decision("ACTIVATE", 6, { serviceDate: civil("2027-01-08") }),
        ],
      }),
      [],
    );
  });

  it("sets review only while the saved facility date is still in the future", async () => {
    const rows = [decision(), decision("REVIEW_REQUIRED", 2)];
    const [before] = await load({ rows }, BOARD, BEFORE_MIDNIGHT);
    assert.equal(before?.reviewRequired, true);
    const [midnight] = await load({ rows }, BOARD, FACILITY_MIDNIGHT);
    assert.equal(midnight?.reviewRequired, false);
    const [later] = await load({ rows }, BOARD, new Date("2027-01-08T17:00:00.000Z"));
    assert.equal(later?.reviewRequired, false);
    const [retained] = await load({ rows: [...rows, decision("RETAIN", 3)] });
    assert.equal(retained?.id, "decision-3");
    assert.equal(retained?.reviewRequired, false);
  });

  it("uses a non-New York zone for the midnight boundary", async () => {
    const chicago = decision("REVIEW_REQUIRED", 2);
    chicago.snapshot = { ...chicago.snapshot, timezone: "America/Chicago" };
    // Keep the configured wall hours in Chicago. The New York pins are one hour earlier.
    for (const name of ["ordinary", "alternative"]) {
      const projected = chicago.snapshot[name] as ReturnType<typeof side>;
      for (const item of [...projected.periods, ...projected.coverage]) {
        item.startsAt = new Date(Date.parse(item.startsAt) + 3_600_000).toISOString();
        item.endsAt = new Date(Date.parse(item.endsAt) + 3_600_000).toISOString();
      }
    }
    const rows = [decision(), chicago];
    const [before] = await load({ rows }, BOARD, new Date("2027-01-07T05:59:59.000Z"));
    assert.equal(before?.reviewRequired, true);
    const [midnight] = await load({ rows }, BOARD, new Date("2027-01-07T06:00:00.000Z"));
    assert.equal(midnight?.reviewRequired, false);
  });

  it("accepts a matching contracted operator and a self-operated day before the first vendor", async () => {
    const contracted = decision();
    contracted.operatorPeriodId = "op-1";
    contracted.snapshot = { ...contracted.snapshot, operatorOrganizationId: "vendor" };
    const [activation] = await load({ rows: [contracted], periods: [operator()] });
    assert.equal(activation?.id, "decision-1");
    const [legacy] = await load({ periods: [operator("future", "vendor", "2027-01-08")] });
    assert.equal(legacy?.id, "decision-1");
  });

  it("rejects operator, tenant and saved-data failures without leaking private values", async () => {
    const contracted = decision();
    contracted.operatorPeriodId = "op-1";
    contracted.snapshot = { ...contracted.snapshot, operatorOrganizationId: "vendor" };
    await assert.rejects(() => load({ down: true }), /unavailable/);
    await assert.rejects(() => load({ missing: true }), /does not exist/);
    await assert.rejects(() => load({ rows: [contracted], periods: [operator("op-1", "other")] }));
    await assert.rejects(() => load({ rows: [contracted], periods: [operator("op-2")] }));
    await assert.rejects(() => load({ rows: [contracted], periods: [operator(), operator("op-2")] }));
    await assert.rejects(() => load({ home: "changed" }));
    await assert.rejects(() =>
      load({ periods: [operator("past", "vendor", "2026-04-01", "2027-01-06")] }),
    );
    await assert.rejects(() => load({}, { ...BOARD, serviceDateKey: "2027-02-30" }));
    await assert.rejects(() => load({}, { ...BOARD, serviceDateKey: "07-01-2027" }));
  });

  it("rejects mismatched snapshot identity and nonpositive windows", async () => {
    const missing = decision();
    (missing.snapshot.alternative as { periods: unknown[] }).periods = [];
    await assert.rejects(() => load({ rows: [missing] }));

    const stable = decision();
    stable.snapshot.ordinaryStableKey = "different";
    await assert.rejects(() => load({ rows: [stable] }));

    const place = decision();
    place.snapshot.placeKey = "SPACE:different";
    await assert.rejects(() => load({ rows: [place] }));

    const space = decision();
    space.snapshot.responsibleSpaceIds = ["other"];
    await assert.rejects(() => load({ rows: [space] }));

    const zone = decision();
    zone.snapshot.timezone = "unavailable/timezone";
    await assert.rejects(() => load({ rows: [zone] }));

    const window = decision();
    const alternative = window.snapshot.alternative as {
      periods: Array<{ startsAt: string; endsAt: string }>;
    };
    alternative.periods[0]!.endsAt = alternative.periods[0]!.startsAt;
    await assert.rejects(() => load({ rows: [window] }));
  });

  it("strips unexpected nested metadata and keeps a valid forecast identity", async () => {
    const row = decision();
    const place = row.snapshot.place as Record<string, unknown>;
    place.hidden = MARKER;
    const ordinary = row.snapshot.ordinary as {
      periods: Array<Record<string, unknown>>;
      keyTimes: Array<Record<string, unknown>>;
    };
    ordinary.periods[0]!.privateNote = MARKER;
    ordinary.keyTimes = [
      {
        id: "kp-1",
        stableKey: "retail-open",
        version: 1,
        label: "Open",
        dueLocal: "10:00",
        spaceId: "counter",
        serviceDate: KEY,
        forecastIdentity: `forecast:key-point:${KEY}:kp-1:v1:counter:10:00`,
        factKind: "forecast",
        acceptsCompletion: false,
        actorUserId: MARKER,
      },
    ];
    // The preview keeps this unrelated forecast on both sides. Only one has the private input.
    const alternative = row.snapshot.alternative as {
      keyTimes: Array<Record<string, unknown>>;
      coverage: Array<Record<string, unknown>>;
    };
    alternative.keyTimes = [{ ...ordinary.keyTimes[0] }];
    delete alternative.keyTimes[0].actorUserId;
    const coverage = alternative.coverage;
    coverage[0]!.actorUserId = MARKER;
    const [activation] = await load({ rows: [row] });
    const serialized = JSON.stringify(activation);
    assert.equal(serialized.includes(MARKER), false);
    assert.equal(
      activation?.ordinary.keyTimes[0]?.forecastIdentity,
      `forecast:key-point:${KEY}:kp-1:v1:counter:10:00`,
    );
  });

  it("keeps a Unit decision on its responsible Space list", async () => {
    const row = decision();
    row.snapshot = {
      ...row.snapshot,
      placeKey: "UNIT:retail",
      place: { kind: "UNIT", id: "retail", unitId: "retail", label: "Retail" },
    };
    const [activation] = await load({ rows: [row] });
    assert.equal(activation?.placeKey, "UNIT:retail");
    assert.deepEqual(activation?.responsibleSpaceIds, ["counter"]);
  });

  it("keeps independent Unit staffing with either or both bounds absent", async () => {
    for (const mode of ["neither", "start", "end"]) {
      const row = decision();
      for (const name of ["ordinary", "alternative"]) {
        const projected = row.snapshot[name] as { coverage: Array<Record<string, unknown>> };
        projected.coverage.push({
          ...projected.coverage[0],
          sourceItemId: "unit-runner",
          roleKey: "runner",
          roleLabel: "Runner",
          requiredCount: 1,
          cycleStableKey: null,
          cycleLabel: null,
          spaceId: null,
          startLocal: mode === "start" ? "09:00" : null,
          startsAt: mode === "start" ? KEY + "T14:00:00.000Z" : null,
          endLocal: mode === "end" ? "15:00" : null,
          endsAt: mode === "end" ? KEY + "T20:00:00.000Z" : null,
        });
      }
      const [view] = await load({ rows: [row] });
      const runner = view.alternative.coverage[1];
      assert.deepEqual(runner, view.ordinary.coverage[1]);
      assert.equal(runner.sourceItemId, "unit-runner");
      assert.equal(runner.startsAt !== null, mode === "start");
      assert.equal(runner.endsAt !== null, mode === "end");
      assert.equal(view.alternative.coverage[0].requiredCount, 1);
    }
  });

  it("distinguishes a Unit with no child from a need for an unlisted Space", async () => {
    const row = decision();
    Object.assign(row.snapshot, {
      placeKey: "UNIT:retail",
      place: { kind: "UNIT", id: "retail", unitId: "retail", label: "Retail" },
      responsibleSpaceIds: [],
    });
    await assert.rejects(() => load({ rows: [row] }), /needs review/);
    for (const name of ["ordinary", "alternative"]) {
      const projected = row.snapshot[name] as { coverage: Array<Record<string, unknown>> };
      projected.coverage[0].spaceId = null;
    }
    const [unit] = await load({ rows: [row] });
    assert.deepEqual(unit.responsibleSpaceIds, []);
    assert.equal(unit.alternative.coverage[0].unitId, "retail");
  });

  it("rejects a damaged latest edition without substituting an earlier one", async () => {
    type Side = ReturnType<typeof side>;
    const corruptions: Array<(s: Side) => void> = [
      (s) => { s.coverage[0].spaceId = "resident"; },
      (s) => { s.coverage[0].requiredCount = 1.5; },
      (s) => { s.coverage[0].endsAt = "2027-01-08T18:00:00.000Z"; },
      (s) => { s.coverage[0].cycleStableKey = "missing"; },
      (s) => { s.coverage.push({ ...s.coverage[0] }); },
      (s) => { s.periods.push({ ...s.periods[0], id: "another" }); },
      (s) => { s.periods[0].startsAt = KEY + "T11:00:00"; },
      (s) => { s.periods[0].endsAt = "2027-01-10T18:00:00.000Z"; },
    ];
    for (const corrupt of corruptions) {
      const row = decision("REVISE", 2);
      corrupt(row.snapshot.alternative as Side);
      await assert.rejects(() => load({ rows: [decision(), row] }), /needs review/);
    }
  });

  it("keeps legacy Key Times, validates complete forecasts, and rejects altered checkpoints", async () => {
    const row = decision();
    const legacy = {
      id: "round", version: 1, stableKey: "cooler", label: "Cooler", spaceId: "counter", dueLocal: "12:40",
    };
    const project = (point: Record<string, unknown>) => {
      for (const name of ["ordinary", "alternative"]) {
        (row.snapshot[name] as { keyTimes: unknown[] }).keyTimes = [{ ...point }];
      }
      return load({ rows: [row] });
    };
    const [old] = await project(legacy);
    assert.deepEqual(old.ordinary.keyTimes, [legacy]);
    const forecast = {
      ...legacy, serviceDate: KEY, factKind: "forecast", acceptsCompletion: false,
      forecastIdentity: "forecast:key-point:" + KEY + ":round:v1:counter:12:40",
    };
    const [view] = await project(forecast);
    assert.deepEqual(view.alternative.keyTimes, [forecast]);
    await assert.rejects(() => project({ ...forecast, version: 2 }), /needs review/);
    await assert.rejects(() => project({ ...legacy, acceptsCompletion: false }), /needs review/);
    await assert.rejects(() => project({ ...legacy, spaceId: "resident" }), /needs review/);
    await assert.rejects(() => project({
      ...forecast, serviceDate: "2027-01-08",
      forecastIdentity: forecast.forecastIdentity.replace(KEY, "2027-01-08"),
    }), /needs review/);
    await project(legacy);
    (row.snapshot.alternative as { keyTimes: unknown[] }).keyTimes = [];
    await assert.rejects(() => load({ rows: [row] }), /needs review/);
  });

  it("preserves next-day end pins on an explicitly lengthened period", async () => {
    const row = decision();
    const ordinary = row.snapshot.ordinary as ReturnType<typeof side>;
    const pins = {
      startLocal: "06:00", endLocal: "06:05",
      startsAt: "2027-01-07T11:00:00.000Z", endsAt: "2027-01-08T11:05:00.000Z",
    };
    Object.assign(ordinary.periods[0], pins, { overnight: true });
    Object.assign(ordinary.coverage[0], pins);
    const [view] = await load({ rows: [row] });
    assert.equal(view.ordinary.periods[0].endsAt, pins.endsAt);
    assert.equal(view.ordinary.coverage[0].endsAt, pins.endsAt);
  });
});
