import assert from "node:assert/strict";
import test from "node:test";

import { parseNotificationPayload } from "@/lib/notifications/payload";
import { processNotificationOutboxRow } from "@/lib/notifications/processing";
import { projectEstablishedKeyPoint, selectGoverningKeyPointTimings } from "@/lib/timeline";

import { enqueueKeyPointDeadlineMoved, enqueueKeyPointOverdue, enqueueKeyPointRecorded } from "./key-point-attention";
import { describeKeyPointAttention } from "./key-point-attention-fact";
import { evaluateKeyPointOverdue } from "./key-point-time-evaluation";

const day = "2026-12-15";
const now = new Date(`${day}T17:08:00.000Z`);
const zone = "America/New_York";

function cycle(version: number, tracking = "REQUIRED", status = "PUBLISHED", rooms = ["2C"]) {
  return {
    id: `v${version}`,
    departmentId: "d",
    stableKey: "lunch",
    version,
    status,
    effectiveFrom: new Date("2026-12-01"),
    effectiveTo: null,
    occurrenceTracking: tracking,
    keyPointGrain: "LOCATION",
    nodeKind: "KEY_TIME",
    keyTimeGroups: [{ id: `g${version}`, spaceIds: rooms }],
  };
}

function expectation(version: number, due: string, extras: Record<string, unknown> = {}) {
  return {
    id: `exp${version}`,
    expectationId: `exp${version}`,
    facilityId: "f",
    departmentId: "d",
    serviceDate: new Date(day),
    cycleId: `v${version}`,
    cycleStableKey: "lunch",
    cycleVersion: version,
    cycleLabel: `Lunch v${version}`,
    keyTimeGroupId: `g${version}`,
    configuredDueLocal: due,
    adjustedDueLocal: null,
    adjustedAt: null,
    actualDueLocal: null,
    completedAt: null,
    spaceId: "2C",
    space: { name: "2C" },
    cycle: cycle(version),
    ...extras,
  };
}

function catalogRow(definition: ReturnType<typeof cycle>) {
  return {
    id: definition.id,
    stableKey: definition.stableKey,
    version: definition.version,
    status: definition.status,
    nodeKind: definition.nodeKind,
    occurrenceTracking: definition.occurrenceTracking,
    keyPointGrain: definition.keyPointGrain,
    label: definition.stableKey,
    parentStableKey: null,
    displaySequence: 0,
    cycleType: "SERVICE",
    locationMode: "ALL_DEPARTMENT_UNITS",
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    departmentId: definition.departmentId,
    effectiveFrom: definition.effectiveFrom,
    effectiveTo: definition.effectiveTo,
    keyTimeGroups: definition.keyTimeGroups.map((group) => ({
      id: group.id,
      dueLocal: "12:00",
      displaySequence: 0,
      rooms: group.spaceIds.map((spaceId) => ({ spaceId })),
    })),
  };
}

function evaluationDb(input: {
  rows: Array<ReturnType<typeof expectation>>;
  catalog?: Array<ReturnType<typeof cycle>>;
  actuals?: Array<Record<string, unknown>>;
  distinctFacilities?: Array<{ facilityId: string }>;
  throwCatalog?: boolean;
}) {
  const out: Array<{ id: string; payload: { keyPointLabel: string; expectedLocal: string; occurrenceKey?: string }; dedupeKey: string }> = [];
  const catalog = (input.catalog ?? input.rows.map((row) => row.cycle)).map(catalogRow);
  const tx = {
    $executeRawUnsafe: async () => {},
    notificationOutbox: {
      findUnique: async ({ where }: { where: { facilityId_dedupeKey: { dedupeKey: string } } }) =>
        out.find((row) => row.dedupeKey === where.facilityId_dedupeKey.dedupeKey) ?? null,
      create: async ({ data }: { data: (typeof out)[number] }) => {
        const row = { ...data, id: `o${out.length}` };
        out.push(row);
        return { id: row.id };
      },
    },
  };
  const db = {
    facility: { findUnique: async () => ({ timezone: zone }) },
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    operationalCycleKeyTimeDayExpectation: {
      findMany: async (query: { distinct?: unknown; where?: { id?: { gt?: string } }; take?: number }) => {
        if (query.distinct) return input.distinctFacilities ?? [{ facilityId: "f" }];
        return input.rows
          .filter((row) => !query.where?.id?.gt || row.id > query.where.id.gt)
          .slice(0, query.take ?? input.rows.length);
      },
    },
    operationalCycleTimingAdjustment: { findMany: async () => [] },
    operationalCycleKeyPointActual: {
      findMany: async (query: { where?: { departmentId?: { in?: string[] } | string; cycleStableKey?: { in?: string[] } } }) => {
        const department = query.where?.departmentId;
        const allowed = Array.isArray(department?.in) ? department.in : typeof department === "string" ? [department] : null;
        return (input.actuals ?? []).filter((actual) => {
          if (allowed && !allowed.includes(String(actual.departmentId))) return false;
          const keys = query.where?.cycleStableKey?.in;
          return !keys || keys.includes(String(actual.cycleStableKey));
        });
      },
    },
    departmentOperationalCycle: {
      findMany: async () => {
        if (input.throwCatalog) throw new Error("catalog unavailable");
        return catalog;
      },
    },
    scheduledEvaluationLease: undefined,
  };
  return { db, out };
}

test("at 12:08 only the governing required 2C Lunch can open milestone.overdue", async () => {
  const stale = expectation(3, "12:00");
  stale.cycle = cycle(3, "REQUIRED", "RETIRED");
  const cases: Array<{ name: string; rows: Array<ReturnType<typeof expectation>>; catalog?: Array<ReturnType<typeof cycle>>; actuals?: Array<Record<string, unknown>>; want: string }> = [
    { name: "v4 at 12:30", rows: [stale, expectation(4, "12:30")], want: "" },
    { name: "both late", rows: [stale, expectation(4, "12:05")], want: "Lunch v4 12:05" },
    { name: "same minute", rows: [stale, expectation(4, "12:00")], want: "Lunch v4 12:00" },
    { name: "informational", rows: [stale, { ...expectation(4, "12:05"), cycle: cycle(4, "NONE") }], catalog: [stale.cycle, cycle(4, "NONE")], want: "" },
    { name: "other room", rows: [{ ...expectation(4, "12:00"), cycle: cycle(4, "REQUIRED", "PUBLISHED", ["2D"]) }], catalog: [cycle(4, "REQUIRED", "PUBLISHED", ["2D"])], want: "" },
    { name: "missing v4 row", rows: [stale], catalog: [stale.cycle, cycle(4)], want: "" },
    { name: "retired only", rows: [stale], catalog: [stale.cycle], want: "Lunch v3 12:00" },
    { name: "optional", rows: [{ ...expectation(4, "12:00"), cycle: cycle(4, "OPTIONAL") }], catalog: [cycle(4, "OPTIONAL")], want: "" },
    { name: "exact minute", rows: [expectation(4, "12:08")], want: "" },
    { name: "moved to 12:30", rows: [{ ...expectation(4, "12:00"), adjustedDueLocal: "12:30", adjustedAt: new Date(`${day}T16:55:00.000Z`) }], want: "" },
  ];
  for (const item of cases) {
    const { db, out } = evaluationDb(item);
    const first = await evaluateKeyPointOverdue({ db: db as never, now, facilityIds: ["f"] });
    const second = await evaluateKeyPointOverdue({ db: db as never, now, facilityIds: ["f"] });
    assert.equal(first.failures, 0, item.name);
    assert.equal(second.transitions, 0, item.name);
    assert.equal(out.map((row) => `${row.payload.keyPointLabel} ${row.payload.expectedLocal}`).join(), item.want, item.name);
  }
});

test("two departments keep separate Lunches on one page", async () => {
  const lunch = (departmentId: string, room: string, version: number) => {
    const row = expectation(version, "12:00");
    const id = `${departmentId}-v${version}`;
    return {
      ...row,
      id: `${departmentId}-exp`,
      departmentId,
      spaceId: room,
      space: { name: room },
      cycleId: id,
      cycleStableKey: "lunch",
      keyTimeGroupId: `${id}-g`,
      cycleLabel: `Lunch ${departmentId}`,
      cycle: {
        ...cycle(version),
        id,
        departmentId,
        stableKey: "lunch",
        keyTimeGroups: [{ id: `${id}-g`, spaceIds: [room] }],
      },
    };
  };
  const rows = [lunch("A", "2C", 1), lunch("B", "2D", 2)];
  const { db, out } = evaluationDb({ rows, catalog: rows.map((row) => row.cycle) });
  const run = await evaluateKeyPointOverdue({ db: db as never, now, facilityIds: ["f"] });
  assert.equal(run.failures, 0);
  assert.deepEqual(
    out.map((row) => `${(row as { departmentId?: string }).departmentId} ${row.payload.expectedLocal}`).sort(),
    ["A 12:00", "B 12:00"],
  );
});

test("another department cannot clear 2C, and an earlier version in the same department can", async () => {
  const due = expectation(4, "12:00");
  const actual = {
    facilityId: "f",
    departmentId: "d",
    serviceDate: new Date(day),
    cycleId: "v3",
    cycleStableKey: "lunch",
    spaceId: "2C",
    actualLocal: "12:03",
    recordedAt: new Date(`${day}T17:03:00.000Z`),
  };
  const other = evaluationDb({ rows: [due], actuals: [{ ...actual, departmentId: "other", cycleId: "other-v4" }] });
  await evaluateKeyPointOverdue({ db: other.db as never, now, facilityIds: ["f"] });
  assert.equal(other.out.map((row) => row.payload.expectedLocal).join(), "12:00");
  assert.equal(other.out[0]?.payload.occurrenceKey, `key-point:${day}:exp4`);

  const same = evaluationDb({ rows: [due], actuals: [actual] });
  await evaluateKeyPointOverdue({ db: same.db as never, now, facilityIds: ["f"] });
  assert.equal(same.out.length, 0);
});

test("a filtered page of 100 still advances, and row 101 keeps the governing alert", async () => {
  const retired = cycle(3, "REQUIRED", "RETIRED");
  const published = cycle(4);
  const rows = Array.from({ length: 101 }, (_, index) => {
    const id = `exp${String(index).padStart(3, "0")}`;
    const governing = index === 100;
    return {
      ...expectation(governing ? 4 : 3, governing ? "12:05" : "12:00"),
      id,
      expectationId: id,
      cycle: governing ? published : retired,
      cycleId: governing ? "v4" : "v3",
      cycleVersion: governing ? 4 : 3,
      cycleLabel: governing ? "Lunch v4" : "Lunch v3",
      keyTimeGroupId: governing ? "g4" : "g3",
    };
  });
  const filtered = evaluationDb({ rows: rows.slice(0, 100), catalog: [retired, published] });
  const filteredRun = await evaluateKeyPointOverdue({ db: filtered.db as never, now });
  assert.equal(filteredRun.failures, 0);
  assert.equal(filteredRun.transitions, 0);
  assert.equal(filteredRun.cycleCompleted, true);

  const boundary = evaluationDb({ rows, catalog: [retired, published] });
  const opened = await evaluateKeyPointOverdue({ db: boundary.db as never, now });
  assert.equal(opened.failures, 0);
  assert.equal(opened.transitions, 1);
  assert.equal(opened.cycleCompleted, true);
  assert.deepEqual(
    boundary.out.map((row) => `${row.payload.keyPointLabel} ${row.payload.expectedLocal}`),
    ["Lunch v4 12:05"],
  );
});

test("an empty authoritative catalog and a failed catalog read stay distinct", async () => {
  const rows = [expectation(4, "12:00")];
  const empty = evaluationDb({ rows, catalog: [] });
  const quiet = await evaluateKeyPointOverdue({ db: empty.db as never, now, facilityIds: ["f"] });
  assert.equal(quiet.failures, 0);
  assert.equal(quiet.transitions, 0);

  const broken = evaluationDb({ rows, throwCatalog: true });
  const failed = await evaluateKeyPointOverdue({ db: broken.db as never, now, facilityIds: ["f"] });
  assert.equal(failed.failures, 1);
  assert.equal(failed.transitions, 0);
  assert.equal(broken.out.length, 0);
});

test("the Timeline agrees with the governing alert at 12:08", () => {
  const stale = { ...expectation(3, "12:00"), cycle: cycle(3, "REQUIRED", "RETIRED") };
  const current = expectation(4, "12:05");
  const selected = selectGoverningKeyPointTimings({
    cycles: [stale.cycle, current.cycle],
    timings: [stale, current],
    serviceDate: day,
  });
  const entries = selected.map((timing) =>
    projectEstablishedKeyPoint({
      timing,
      serviceDate: day,
      todayKey: day,
      timeZone: zone,
      nowLocalHhMm: "12:08",
      departmentId: "d",
      cycleStatus: timing.cycle.status,
    }),
  );
  assert.deepEqual(
    entries.filter((entry) => entry?.ownerStatus === "overdue").map((entry) => `${entry?.label} ${entry?.timing.effectiveLocal}`),
    ["Lunch v4 12:05"],
  );
});

test("an older Key Point payload without an occurrence key still parses", () => {
  const parsed = parseNotificationPayload({
    eventType: "milestone.overdue",
    facilityId: "f",
    departmentId: "d",
    payload: {
      serviceDate: day,
      departmentId: "d",
      spaceId: "2C",
      cycleStableKey: "lunch",
      expectedLocal: "12:00",
      locationLabel: "2C",
      keyPointLabel: "Lunch",
    },
  });
  assert.equal(parsed.ok, true);
});

function attentionDb() {
  const events = new Map<string, { id: string; processedAt: Date | null; payload: { expectedLocal?: string }; occurredAt?: Date; dedupeKey: string }>();
  const state = {
    recorded: false,
    expectedLocal: "12:00",
    thread: null as null | {
      id: string;
      occurredAt: Date;
      resolvedAt: Date | null;
      expiresAt: Date | null;
      createdAt: Date;
      priority?: string;
      escalationDueAt?: Date | null;
    },
  };
  const attempts: string[] = [];
  const tx = {
    $queryRaw: async () => [],
    $executeRawUnsafe: async () => {},
    facility: { findUnique: async () => ({ timezone: zone }) },
    departmentOperationalCycle: { findMany: async () => [catalogRow({ ...cycle(4), id: "v4" })] },
    operationalCycleKeyTimeDayExpectation: {
      findMany: async () => [
        {
          ...expectation(4, "12:00"),
          cycleId: "v4",
          adjustedDueLocal: state.expectedLocal === "12:00" ? null : state.expectedLocal,
          adjustedAt: state.expectedLocal === "12:00" ? null : new Date(`${day}T17:08:00.000Z`),
        },
      ],
    },
    operationalCycleKeyPointActual: {
      findMany: async () =>
        state.recorded
          ? [{ departmentId: "d", cycleStableKey: "lunch", spaceId: "2C", actualLocal: "12:08", recordedAt: new Date(`${day}T17:08:00.000Z`) }]
          : [],
    },
    operationalCycleTimingAdjustment: { findMany: async () => [] },
    notificationOutbox: {
      findUnique: async ({ where }: { where: { id?: string; facilityId_dedupeKey?: { dedupeKey: string } } }) => {
        if (where.id) return events.get(where.id) ?? null;
        return [...events.values()].find((row) => row.dedupeKey === where.facilityId_dedupeKey?.dedupeKey) ?? null;
      },
      create: async ({ data }: { data: { dedupeKey: string; payload: { expectedLocal?: string }; occurredAt: Date } }) => {
        const id = `e${events.size}`;
        events.set(id, { id, ...data, processedAt: null });
        return { id };
      },
      update: async ({ where, data }: { where: { id: string }; data: { processedAt?: Date } }) => {
        Object.assign(events.get(where.id) ?? {}, data);
      },
    },
    department: { findFirst: async () => null },
    notificationRecipient: {
      findMany: async () => [],
      updateMany: async () => ({ count: 0 }),
    },
    notification: {
      findUnique: async () => state.thread,
      create: async ({ data }: { data: { occurredAt: Date; priority?: string } }) => {
        const createdAt = new Date(`${day}T17:10:00.000Z`);
        state.thread = {
          id: "notice",
          ...data,
          createdAt,
          priority: data.priority ?? "URGENT",
          escalationDueAt: null,
          resolvedAt: null,
          expiresAt: null,
        };
        return { id: state.thread.id, createdAt };
      },
      update: async ({ data }: { data: { resolvedAt?: Date | null; expiresAt?: Date | null } }) => {
        if (state.thread) Object.assign(state.thread, data);
        return { id: state.thread?.id ?? "notice" };
      },
    },
  };
  const db = {
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    notificationOutbox: {
      updateMany: async ({ where }: { where: { id: string } }) => {
        attempts.push(where.id);
        return { count: 1 };
      },
    },
  };
  return { db, tx, events, state, attempts };
}

const grain = {
  facilityId: "f",
  departmentId: "d",
  serviceDate: day,
  cycleStableKey: "lunch",
  spaceId: "2C",
  expectedLocal: "12:00",
  locationLabel: "2C",
  keyPointLabel: "Lunch",
};

test("a delayed Key Point opening cannot undo a newer actual or a moved deadline", async () => {
  for (const reverse of [false, true]) {
    for (const kind of ["record", "move"] as const) {
      const harness = attentionDb();
      const opened = await enqueueKeyPointOverdue(harness.tx as never, grain, new Date(`${day}T17:07:00.000Z`));
      const outcomes = [];
      if (!reverse) outcomes.push((await processNotificationOutboxRow(harness.db as never, { outboxId: opened! })).outcome);
      if (kind === "record") harness.state.recorded = true;
      else harness.state.expectedLocal = "12:30";
      const ended = await (kind === "record" ? enqueueKeyPointRecorded : enqueueKeyPointDeadlineMoved)(
        harness.tx as never,
        { ...grain, expectedLocal: kind === "move" ? "12:30" : "12:00" },
        new Date(`${day}T17:08:00.000Z`),
      );
      outcomes.push((await processNotificationOutboxRow(harness.db as never, { outboxId: ended! })).outcome);
      if (reverse) outcomes.push((await processNotificationOutboxRow(harness.db as never, { outboxId: opened! })).outcome);
      const retry = await processNotificationOutboxRow(harness.db as never, { outboxId: opened! });
      const active = Boolean(harness.state.thread && !harness.state.thread.resolvedAt && !harness.state.thread.expiresAt);
      assert.equal(active, false, `${kind} reverse=${reverse}`);
      const metadata = (harness.state.thread as { metadata?: { resolvedBy?: string; endedReason?: string } } | null)?.metadata;
      if (kind === "record") {
        assert.equal(harness.state.thread?.resolvedAt?.toISOString(), `${day}T17:08:00.000Z`);
        assert.equal(harness.state.thread?.expiresAt ?? null, null);
        assert.equal(metadata?.resolvedBy, "milestone.recorded");
      } else {
        assert.equal(harness.state.thread?.expiresAt?.toISOString(), `${day}T17:08:00.000Z`);
        assert.equal(harness.state.thread?.resolvedAt ?? null, null);
        assert.equal(metadata?.endedReason, "deadline_moved");
      }
      assert.equal(retry.outcome, "already_processed");
      assert.equal(outcomes.some((outcome) => ["failed", "invalid_payload", "not_found", "unsupported"].includes(outcome)), false);
    }
  }
});

test("a later missed revised Lunch reopens, and an older move cannot close it", async () => {
  const harness = attentionDb();
  harness.state.expectedLocal = "12:30";
  const first = await enqueueKeyPointOverdue(harness.tx as never, grain, new Date(`${day}T17:07:00.000Z`));
  const moved = await enqueueKeyPointDeadlineMoved(
    harness.tx as never,
    { ...grain, expectedLocal: "12:30" },
    new Date(`${day}T17:08:00.000Z`),
  );
  await processNotificationOutboxRow(harness.db as never, { outboxId: moved! });
  await processNotificationOutboxRow(harness.db as never, { outboxId: first! });
  assert.ok(harness.state.thread?.expiresAt);
  assert.equal(harness.state.thread?.resolvedAt ?? null, null);

  const revised = await enqueueKeyPointOverdue(
    harness.tx as never,
    { ...grain, expectedLocal: "12:30" },
    new Date(`${day}T17:31:00.000Z`),
  );
  const opened = await processNotificationOutboxRow(harness.db as never, { outboxId: revised! });
  assert.equal(opened.outcome, "applied");
  assert.equal(harness.state.thread?.expiresAt ?? null, null);
  assert.equal(harness.state.thread?.resolvedAt ?? null, null);

  const lateMove = await processNotificationOutboxRow(harness.db as never, { outboxId: moved! });
  assert.equal(lateMove.outcome, "already_processed");
  assert.equal(harness.state.thread?.expiresAt ?? null, null);
});

test("an older deadline move does not expire a newer valid Lunch opening", async () => {
  const harness = attentionDb();
  harness.state.expectedLocal = "12:30";
  harness.state.thread = {
    id: "notice",
    occurredAt: new Date(`${day}T17:31:00.000Z`),
    resolvedAt: null,
    expiresAt: null,
    createdAt: new Date(`${day}T17:31:00.000Z`),
  };
  const moved = await enqueueKeyPointDeadlineMoved(
    harness.tx as never,
    { ...grain, expectedLocal: "12:30" },
    new Date(`${day}T17:08:00.000Z`),
  );
  const result = await processNotificationOutboxRow(harness.db as never, { outboxId: moved! });
  assert.equal(result.outcome, "expire_noop");
  assert.equal(harness.state.thread.expiresAt, null);
  assert.equal(harness.state.thread.resolvedAt, null);
});

test("a failed Key Point owner read stays retryable", async () => {
  const harness = attentionDb();
  harness.tx.departmentOperationalCycle.findMany = async () => {
    throw new Error("catalog unavailable");
  };
  const opened = await enqueueKeyPointOverdue(harness.tx as never, grain, new Date(`${day}T17:07:00.000Z`));
  const result = await processNotificationOutboxRow(harness.db as never, { outboxId: opened! });
  assert.equal(result.outcome, "failed");
  assert.equal(harness.events.get(opened!)?.processedAt ?? null, null);
  assert.deepEqual(harness.attempts, [opened]);
});

test("restoring the configured minute keeps the change instant and still alerts once it is past", () => {
  const restoredAt = new Date(`${day}T16:08:00.000Z`);
  const catalogs = [{
    departmentId: "d",
    cycles: [{
      ...cycle(4),
      label: "Lunch",
      parentStableKey: null,
      displaySequence: 0,
      cycleType: "SERVICE" as const,
      locationMode: "ALL_DEPARTMENT_UNITS" as const,
      locationInheritFromParent: false,
      mealType: null,
      expectedMilestones: [],
      unitIds: [],
      spaceIds: [],
      milestoneTimes: [],
      applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      keyTimeGroups: [{ id: "g4", dueLocal: "12:00", displaySequence: 0, spaceIds: ["2C"] }],
    }],
  }];
  const candidate = {
    id: "exp4",
    facilityId: "f",
    departmentId: "d",
    cycleId: "v4",
    cycleStableKey: "lunch",
    cycleVersion: 4,
    cycleLabel: "Lunch v4",
    keyTimeGroupId: "g4",
    spaceId: "2C",
    spaceName: "2C",
    configuredDueLocal: "12:00",
    adjustedDueLocal: "12:30",
    adjustedAt: new Date(`${day}T15:00:00.000Z`),
  };
  const shared = {
    catalogs,
    candidates: [candidate],
    actuals: [],
    adjustments: [{ cycleId: "v4", adjustedDueLocal: "12:00", recordedAt: restoredAt }],
    departmentId: "d",
    spaceId: "2C",
    cycleStableKey: "lunch",
    serviceDate: day,
    todayKey: day,
    timeZone: zone,
  };
  const quiet = describeKeyPointAttention({ ...shared, nowLocalHhMm: "11:30" });
  assert.equal(quiet.outcome, "inactive");
  if (quiet.outcome === "inactive") {
    assert.equal(quiet.changedAt?.toISOString(), restoredAt.toISOString());
    assert.equal(quiet.endedReason, "deadline_moved");
    assert.equal(quiet.expectedLocal, "12:00");
  }
  const late = describeKeyPointAttention({ ...shared, nowLocalHhMm: "12:08" });
  assert.equal(late.outcome, "overdue");
  if (late.outcome === "overdue") assert.equal(late.expectedLocal, "12:00");
});
