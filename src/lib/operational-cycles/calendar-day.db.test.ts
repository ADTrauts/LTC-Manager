import assert from "node:assert/strict";
import test from "node:test";
import { resolveApplicableMenus } from "@/lib/menu-runtime-db";
import { composeOperationalReviewDay } from "@/lib/operational-review/compose-operational-review-day";
import { loadOperationalReviewDayFacts } from "@/lib/operational-review/load-operational-review-day-facts";
import { loadOperationalReviewRangeFacts } from "@/lib/operational-review/load-operational-review-range-facts";
import { prisma } from "@/lib/prisma";
import { loadRuntimeLocationState } from "@/lib/runtime-location-state/load";
import { loadCoverageSlotSnapshot } from "@/lib/scheduling/coverage-episodes/observe";
import { loadPlanningCoverageDay } from "@/lib/scheduling/coverage-expectations/load-planning-day";
import { loadAssignmentTemplatePreview } from "@/lib/scheduling/operational-assignments/load-assignment-template-preview";
import { planningAssignmentTemplates } from "@/lib/scheduling/operational-assignments/load-templates";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import { activateRetail } from "../../../tests/fixtures/calendar-activation";
import {
  calendarPreviewOperationalState,
  createCalendarPreviewFixture,
} from "../../../tests/fixtures/calendar-preview";
import { loadPublishedCyclesForDate } from "./load-published-cycles";

const url = process.env.VERIFY_DATABASE_URL;
if (url) {
  assertDisposableDatabaseUrl(url);
  // The employee and template loaders use the application's Prisma client.
  if (process.env.DATABASE_URL !== url)
    throw new Error("Runtime tests require the same disposable database.");
}

test(
  "one approval governs planning, suggestions, Run, Coverage episodes, menus and both Review readers",
  {
    skip: url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.",
  },
  async () => {
    const previous = process.env.CANONICAL_LOGS_ENABLED;
    process.env.CANONICAL_LOGS_ENABLED = "true";
    try {
      const f = await createCalendarPreviewFixture(prisma);
      const scope = { facilityId: f.facilityId, departmentId: f.departmentId };
      const input = { ...scope, serviceDateKey: f.dateKey };
      const baseline = planningAssignmentTemplates(await loadPlanningCoverageDay(prisma, input))[0];
      assert.equal(baseline.totalPositions, 4);
      const before = await calendarPreviewOperationalState(prisma, scope);
      const decision = await activateRetail(f);
      const day = await loadPlanningCoverageDay(prisma, input);
      assert.equal(day.cycles.has(f.ordinary.stableKey), false);
      assert.equal(day.cycles.get(f.alternate.stableKey)?.calendarApproval?.id, decision);
      const [template] = planningAssignmentTemplates(day);
      assert.notEqual(template.selectionRevision, baseline.selectionRevision);
      assert.equal(template.totalPositions, 3);
      const retail = template.items.find((item) => item.spaceId === f.retail.id)!;
      assert.equal(retail.requiredCount, 1);
      assert.equal(retail.cycleStableKey, f.alternate.stableKey);
      assert.equal(template.items.find((item) => item.unitId === f.resident.id)?.requiredCount, 2);
      const preview = await loadAssignmentTemplatePreview(
        { ...scope, serviceDate: f.dateKey, templateId: template.id },
        [],
        [],
      );
      assert.equal(preview.selectionRevision, template.selectionRevision);
      assert.equal(preview.totalRequired, 3);
      assert.deepEqual(
        preview.positions.filter((row) => row.spaceId === f.retail.id).map((row) => row.cycleStableKey),
        [f.alternate.stableKey],
      );
      const startsAt = new Date(retail.cycleStartsAt!);
      const endsAt = new Date(retail.cycleEndsAt!);
      assert.equal(endsAt.getTime() - startsAt.getTime(), 2 * 3600_000);
      const run = (now: Date) =>
        loadRuntimeLocationState({
          facilityId: f.facilityId,
          operationalDateKey: f.dateKey,
          now,
          spaceRef: { departmentId: f.departmentId, spaceId: f.retail.id },
        });
      assert.equal((await run(new Date(startsAt.getTime() - 1)))?.operation.state, "NONE");
      const during = await run(startsAt);
      assert.equal(during?.operation.current?.cycleStableKey, f.alternate.stableKey);
      assert.equal(during?.answers.cycle.open?.window.start, "11:00");
      assert.equal(during?.answers.cycle.open?.window.end, "13:00");
      assert.deepEqual(
        during?.coverage.slots.map((slot) => slot.requiredCount),
        [1],
      );
      assert.equal((await run(endsAt))?.operation.state, "NONE");
      const episodes = await loadCoverageSlotSnapshot(prisma, input);
      assert.deepEqual(
        [...episodes.values()].map((row) => row.cycleStableKey),
        [f.alternate.stableKey],
      );
      const menu = (cycleStableKey: string) =>
        resolveApplicableMenus({
          ...input,
          cycleStableKey,
          location: { spaceId: f.retail.id, unitId: null },
        });
      assert.ok(
        (await menu(f.ordinary.stableKey)).issues.some((issue) => issue.code === "CYCLE_NOT_OCCURRING"),
      );
      assert.ok(
        (await menu(f.alternate.stableKey)).issues.some((issue) => issue.code === "NO_APPLICABLE_MENU"),
      );
      const report = { ...scope, client: prisma, now: new Date(endsAt.getTime() + 2 * 86400_000) };
      const daily = await loadOperationalReviewDayFacts({ ...report, serviceDate: f.dateKey });
      const range = await loadOperationalReviewRangeFacts({
        ...report,
        startServiceDate: f.dateKey,
        endServiceDate: f.dateKey,
        keys: [f.dateKey],
      });
      for (const snapshot of [daily, range.factsByDate.get(f.dateKey)!]) {
        const review = composeOperationalReviewDay(snapshot);
        assert.deepEqual(
          review.coverage.slots.map((slot) => [slot.cycleStableKey, slot.requiredCount]),
          [[f.alternate.stableKey, 1]],
        );
      }
      const nextThursday = new Date(f.date.getTime() + 7 * 86400_000).toISOString().slice(0, 10);
      const ordinary = await loadPublishedCyclesForDate(f.facilityId, f.departmentId, nextThursday, prisma);
      assert.ok(ordinary.some((row) => row.id === f.ordinary.id));
      assert.ok(!ordinary.some((row) => row.id === f.alternate.id));
      assert.deepEqual(await calendarPreviewOperationalState(prisma, scope), before);

      // A later Facility change cannot transfer the saved exception to a new parent,
      // or quietly reinstate the original retail slot. Other periods continue.
      await prisma.unitSpace.update({ where: { id: f.retail.id }, data: { unitId: f.resident.id } });
      const moved = await loadPlanningCoverageDay(prisma, input);
      assert.equal(moved.cycles.has(f.alternate.stableKey), false);
      assert.equal(moved.cycles.has(f.ordinary.stableKey), false);
      assert.ok([...moved.cycles.values()].some((cycle) => cycle.label === "Resident lunch"));
      assert.equal(await prisma.departmentCalendarDecision.count({ where: scope }), 1);

      // A successor cannot inherit the former operator's approval or see their source labels.
      const successor = await prisma.organization.create({ data: { name: "Successor " + f.departmentId } });
      await prisma.departmentOperatorRelationship.create({
        data: { departmentId: f.departmentId, organizationId: successor.id, effectiveFrom: f.date },
      });
      await assert.rejects(loadPlanningCoverageDay(prisma, input), (error: unknown) =>
        error instanceof Error && /operator for this date has changed/i.test(error.message) &&
        !error.message.includes(f.alternate.label),
      );
    } finally {
      if (previous === undefined) delete process.env.CANONICAL_LOGS_ENABLED;
      else process.env.CANONICAL_LOGS_ENABLED = previous;
      await prisma.$disconnect();
    }
  },
);
