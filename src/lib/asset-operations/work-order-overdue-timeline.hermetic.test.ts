import assert from "node:assert/strict";
import test from "node:test";

import { evaluateWorkOrderOverdue } from "@/lib/asset-operations/work-order-time-evaluation";
import {
  enqueueWorkOrderOverdue,
  enqueueWorkOrderOverdueEnded,
} from "@/lib/asset-operations/work-order-overdue-attention";
import { processNotificationOutboxRow } from "@/lib/notifications/processing";
import { workOrderOccurrenceKey } from "@/lib/timeline";

const noon = new Date("2026-12-15T17:00:00.000Z");
const now = new Date("2026-12-15T17:08:00.000Z");

function repair(overrides: Record<string, unknown> = {}) {
  return {
    id: "cooler",
    title: "2C cooler",
    status: "ASSIGNED",
    dueAt: noon,
    assignedEmployeeId: "tech-A",
    responsibleDepartmentId: "plant",
    requestingDepartmentId: null,
    priority: "HIGH",
    responseRequirement: null,
    pmOccurrenceId: "pm-1",
    assetId: "asset",
    unitId: "unit",
    spaceId: "2C",
    completedAt: null,
    unit: { facilityId: "f", name: "Kitchen", facility: { timezone: "America/New_York" } },
    space: { name: "2C" },
    ...overrides,
  };
}

test("Work Order intake publishes the repair inside the transaction", async () => {
  const cases: Array<{ name: string; current: Record<string, unknown>; want: string }> = [
    { name: "still due", current: {}, want: "tech-A" },
    { name: "exact deadline", current: { dueAt: now }, want: "tech-A" },
    { name: "held", current: { status: "ON_HOLD" }, want: "tech-A" },
    { name: "vendor wait", current: { status: "WAITING_ON_VENDOR" }, want: "tech-A" },
    { name: "completed", current: { status: "COMPLETED", completedAt: now }, want: "" },
    { name: "cancelled", current: { status: "CANCELLED" }, want: "" },
    { name: "postponed", current: { dueAt: new Date("2026-12-15T18:00:00.000Z") }, want: "" },
    { name: "cleared", current: { dueAt: null }, want: "" },
    { name: "reassigned", current: { assignedEmployeeId: "tech-B" }, want: "tech-B" },
    { name: "priority without a deadline", current: { dueAt: null, priority: "CRITICAL", responseRequirement: "IMMEDIATE" }, want: "" },
  ];
  for (const item of cases) {
    const current = repair(item.current);
    const out: Array<{ assignee: string | null; occurrenceKey: string }> = [];
    const db = {
      repair: {
        findMany: async () => [
          {
            id: "cooler",
            status: "ASSIGNED",
            dueAt: noon,
            assignedEmployeeId: "tech-A",
            unit: { facilityId: "f" },
          },
        ],
      },
      notificationOutbox: { findMany: async () => [] },
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          repair: { findFirst: async () => current },
          $executeRawUnsafe: async () => {},
          notificationOutbox: {
            findUnique: async () => null,
            create: async ({ data }: { data: { payload: { assigneeEmployeeId: string | null; occurrenceKey: string } } }) => {
              out.push({ assignee: data.payload.assigneeEmployeeId, occurrenceKey: data.payload.occurrenceKey });
              return { id: "out-1" };
            },
          },
        }),
    };
    const result = await evaluateWorkOrderOverdue({ db: db as never, now, facilityIds: ["f"] });
    assert.equal(result.failures, 0, item.name);
    assert.equal(out.map((row) => row.assignee).join(), item.want, item.name);
    if (item.want) assert.equal(out[0]?.occurrenceKey, workOrderOccurrenceKey("cooler"));
    assert.equal(result.transitions, item.want ? 1 : 0, item.name);
  }
});

test("a duplicate Work Order intake does not add another transition", async () => {
  const current = repair();
  const prefix = `work-order-overdue:cooler:${noon.toISOString()}`;
  const seen = {
    repair: { findMany: async () => [{ id: "cooler", status: "ASSIGNED", dueAt: noon, assignedEmployeeId: "tech-A", unit: { facilityId: "f" } }] },
    notificationOutbox: { findMany: async () => [{ dedupeKey: prefix }] },
    $transaction: async () => {
      throw new Error("the scan should not open a second intake");
    },
  };
  const skipped = await evaluateWorkOrderOverdue({ db: seen as never, now, facilityIds: ["f"] });
  assert.equal(skipped.transitions, 0);
  assert.equal(skipped.failures, 0);

  const raced = {
    ...seen,
    notificationOutbox: { findMany: async () => [] },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        repair: { findFirst: async () => current },
        $executeRawUnsafe: async () => {},
        notificationOutbox: {
          findUnique: async () => ({ id: "winner" }),
          create: async () => {
            throw new Error("the losing intake must not insert");
          },
        },
      }),
  };
  const lost = await evaluateWorkOrderOverdue({ db: raced as never, now, facilityIds: ["f"] });
  assert.equal(lost.transitions, 0);
  assert.equal(lost.failures, 0);
});

function workOrderHarness(current = repair()) {
  const events = new Map<string, { id: string; processedAt: Date | null; payload: { assigneeEmployeeId?: string }; dedupeKey: string }>();
  const looked: string[] = [];
  const state = {
    current,
    thread: null as null | {
      id: string;
      occurredAt: Date;
      resolvedAt: Date | null;
      expiresAt: Date | null;
      createdAt: Date;
      sourceId?: string;
      priority?: string;
    },
  };
  const tx = {
    $queryRaw: async () => [],
    $executeRawUnsafe: async () => {},
    repair: {
      findFirst: async () => state.current,
    },
    department: { findFirst: async () => ({ id: "plant", name: "Plant", headEmployeeId: null }) },
    employee: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        looked.push(where.id);
        return { userId: null };
      },
    },
    notificationOutbox: {
      findUnique: async ({ where }: { where: { id?: string; facilityId_dedupeKey?: { dedupeKey: string } } }) => {
        if (where.id) return events.get(where.id) ?? null;
        return [...events.values()].find((row) => row.dedupeKey === where.facilityId_dedupeKey?.dedupeKey) ?? null;
      },
      create: async ({ data }: { data: { dedupeKey: string; payload: { assigneeEmployeeId?: string }; occurredAt: Date } }) => {
        const id = `e${events.size}`;
        events.set(id, { id, ...data, processedAt: null });
        return { id };
      },
      update: async ({ where, data }: { where: { id: string }; data: { processedAt?: Date } }) => {
        Object.assign(events.get(where.id) ?? {}, data);
      },
    },
    notification: {
      findUnique: async () => state.thread,
      create: async ({ data }: { data: { occurredAt: Date; sourceId: string; priority?: string } }) => {
        const createdAt = new Date("2026-12-15T17:10:00.000Z");
        state.thread = { id: "notice", ...data, createdAt, resolvedAt: null, expiresAt: null };
        return { id: "notice", createdAt };
      },
      update: async ({ data }: { data: { resolvedAt?: Date | null; expiresAt?: Date | null } }) => {
        if (state.thread) Object.assign(state.thread, data);
        return { id: state.thread?.id ?? "notice" };
      },
    },
    notificationRecipient: {
      findMany: async () => [],
      findUnique: async () => null,
      updateMany: async () => ({ count: 0 }),
    },
  };
  const db = {
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    notificationOutbox: { updateMany: async () => ({ count: 1 }) },
  };
  return { db, tx, events, state, looked };
}

test("a delayed Work Order opening uses the current assignee and drops a stale deadline", async () => {
  const open = workOrderHarness();
  const created = await enqueueWorkOrderOverdue(open.tx as never, {
    repairId: "cooler",
    dueAt: noon,
    assigneeEmployeeId: "tech-A",
    occurredAt: now,
    intake: "deadline",
  });
  assert.equal(created?.created, true);
  assert.equal(open.events.get(created!.id)?.payload.assigneeEmployeeId, "tech-A");
  open.state.current = repair({ assignedEmployeeId: "tech-B" });
  const applied = await processNotificationOutboxRow(open.db as never, { outboxId: created!.id });
  assert.equal(applied.outcome, "applied");
  assert.deepEqual(open.looked, ["tech-B"]);
  assert.equal(open.state.thread?.sourceId?.includes("work_order_overdue"), true);
  assert.equal(open.state.thread?.sourceId?.includes(workOrderOccurrenceKey("cooler")), false);

  const stale = workOrderHarness();
  const queued = await enqueueWorkOrderOverdue(stale.tx as never, {
    repairId: "cooler",
    dueAt: noon,
    assigneeEmployeeId: "tech-A",
    occurredAt: now,
    intake: "deadline",
  });
  stale.state.current = repair({ status: "COMPLETED", completedAt: now });
  const closed = await processNotificationOutboxRow(stale.db as never, { outboxId: queued!.id });
  assert.equal(closed.outcome, "resolve_noop");
  assert.equal(stale.state.thread, null);
  assert.deepEqual(stale.looked, []);
});

test("an older Work Order end does not close a newer overdue opening", async () => {
  const harness = workOrderHarness();
  harness.state.thread = {
    id: "notice",
    occurredAt: new Date("2026-12-15T17:31:00.000Z"),
    resolvedAt: null,
    expiresAt: null,
    createdAt: new Date("2026-12-15T17:31:00.000Z"),
    priority: "NEEDS_ATTENTION",
  };
  const ended = await enqueueWorkOrderOverdueEnded(harness.tx as never, {
    repairId: "cooler",
    historyEventId: "hist-1",
    occurredAt: new Date("2026-12-15T17:07:00.000Z"),
    endedReason: "deadline_moved",
  });
  const result = await processNotificationOutboxRow(harness.db as never, { outboxId: ended });
  assert.equal(result.outcome, "expire_noop");
  assert.equal(harness.state.thread.expiresAt, null);
  assert.equal(harness.state.thread.resolvedAt, null);
});
