import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { prisma } from "@/lib/prisma";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import { requireAssignmentEligibility, recordAssignmentEligibilityOverride } from "@/lib/employee-operational-qualifications/assignment-eligibility";
import { replaceEmployeeOperationalQualifications } from "@/lib/employee-operational-qualifications/replace";
import { applyAssignmentTemplate } from "./apply-assignment-template";
import { resolveAssignmentWindow } from "./responsibility-window";
import { loadAssignmentBoardSnapshot } from "./load-assignment-board-snapshot";
import { loadDailyAssignmentBoard } from "./load-daily-assignment-board";
import { buildAssignmentFulfillmentSummary } from "./build-assignment-fulfillment";
import { loadPlanningCoverageDay } from "../coverage-expectations/load-planning-day";
import { planningAssignmentTemplates } from "./load-templates";
import { buildDietaryCoverageSummary } from "./build-coverage-summary";
import { loadAssignmentTemplatePreview } from "./load-assignment-template-preview";
import { requireAssignmentLocationScope, resolveAssignmentLocationWrites } from "./location-scope";
import type { TemplatePreviewPosition } from "./template-types";
import { loadRuntimeLocationStates } from "@/lib/runtime-location-state";

const url = process.env.VERIFY_DATABASE_URL;
if (url) {
  assertDisposableDatabaseUrl(url);
  if (url !== process.env.DATABASE_URL) throw new Error("Assignment tests require matching disposable database URLs.");
}

test("canonical Assignment eligibility and published Space Coverage", { skip: url ? false : "set VERIFY_DATABASE_URL" }, async t => {
  const tag = randomBytes(5).toString("hex");
  try {
    const organization = await prisma.organization.create({ data: { name: `Assignment ${tag}` } });
    const facility = await prisma.facility.create({ data: { organizationId: organization.id, displayName: `Assignment ${tag}`, timezone: "America/New_York" } });
    const foreign = await prisma.facility.create({ data: { organizationId: organization.id, displayName: `Foreign ${tag}` } });
    const department = await prisma.department.create({ data: { facilityId: facility.id, key: "DIETARY", name: "Food and Nutrition" } });
    const evs = await prisma.department.create({ data: { facilityId: facility.id, key: "EVS", name: "Environmental Services" } });
    const unit = await prisma.unit.create({ data: { facilityId: facility.id, name: "Assigned neighborhood", unitType: "SERVERY", hierarchyRole: "NEIGHBORHOOD" } });
    const unrelatedUnit = await prisma.unit.create({ data: { facilityId: facility.id, name: "Unrelated neighborhood", unitType: "SERVERY", hierarchyRole: "NEIGHBORHOOD" } });
    const target = await prisma.unitSpace.create({ data: { facilityId: facility.id, unitId: unit.id, name: "Explicit Space", spaceType: "SERVICE_AREA", responsibilities: { create: { departmentId: department.id } } } });
    const sibling = await prisma.unitSpace.create({ data: { facilityId: facility.id, unitId: unit.id, name: "Sibling Space", spaceType: "SERVICE_AREA", responsibilities: { create: { departmentId: department.id } } } });
    const employee = await prisma.employee.create({ data: { facilityId: facility.id, primaryDepartmentId: department.id, roleType: "STAFF", firstName: "Qualified", lastName: tag } });
    const unqualified = await prisma.employee.create({ data: { facilityId: facility.id, primaryDepartmentId: department.id, roleType: "STAFF", firstName: "Unqualified", lastName: tag } });
    const wrongDepartment = await prisma.employee.create({ data: { facilityId: facility.id, primaryDepartmentId: evs.id, roleType: "STAFF", firstName: "Other", lastName: tag } });
    const foreignEmployee = await prisma.employee.create({ data: { facilityId: foreign.id, roleType: "STAFF", firstName: "Foreign", lastName: tag } });
    const eligibility = { facilityId: facility.id, departmentId: department.id, employeeId: employee.id, roleKey: "COOK", canOverride: false };

    await t.test("titles and membership do not grant eligibility; explicit qualifications do", async () => {
      await assert.rejects(requireAssignmentEligibility(prisma, eligibility), /not eligible/);
      await replaceEmployeeOperationalQualifications(prisma, { ...eligibility, roleKeys: ["COOK"] });
      assert.equal(await requireAssignmentEligibility(prisma, eligibility), null);
      await assert.rejects(requireAssignmentEligibility(prisma, { ...eligibility, roleKey: "WORK_ORDER_RESPONSE" }), /registry/);
      await assert.rejects(requireAssignmentEligibility(prisma, { ...eligibility, employeeId: wrongDepartment.id, canOverride: true, exceptionReason: "Override" }), /active employee/);
      await assert.rejects(requireAssignmentEligibility(prisma, { ...eligibility, employeeId: foreignEmployee.id, canOverride: true, exceptionReason: "Override" }), /active employee/);
    });
    await t.test("authorized eligibility exceptions append history without qualifying the employee", async () => {
      const input = { ...eligibility, employeeId: unqualified.id, exceptionReason: "Supervisor reviewed the temporary placement" };
      await assert.rejects(requireAssignmentEligibility(prisma, input), /authority/);
      const reason = await requireAssignmentEligibility(prisma, { ...input, canOverride: true });
      const assignment = await prisma.operationalAssignment.create({ data: { facilityId: facility.id, departmentId: department.id, employeeId: unqualified.id, unitId: unit.id, serviceDate: new Date("2026-11-11T00:00:00Z"), roleKey: "COOK", roleLabel: "Cook" } });
      for (const message of [reason, "Second explicit authorization"]) await recordAssignmentEligibilityOverride(prisma, { ...input, assignmentId: assignment.id, actorUserId: null, actorRole: "SUPERVISOR", reason: message });
      assert.equal(await prisma.operationalAssignmentEvent.count({ where: { assignmentId: assignment.id, eventType: "OVERRIDE" } }), 2);
      assert.equal(await prisma.employeeOperationalRoleQualification.count({ where: { employeeId: unqualified.id } }), 0);
    });
    await t.test("location writes require active responsible places in this Facility", async () => {
      const scope = { facilityId: facility.id, departmentId: department.id, unitId: unit.id, spaceIds: [] };
      await requireAssignmentLocationScope(prisma, scope);
      await assert.rejects(requireAssignmentLocationScope(prisma, { ...scope, unitId: null }), /Choose a Unit/);
      await assert.rejects(requireAssignmentLocationScope(prisma, { ...scope, unitId: unrelatedUnit.id }), /responsible/);
      await assert.rejects(resolveAssignmentLocationWrites(prisma, { ...scope, departmentId: evs.id, unitSpaceIds: [target.id] }), /not assigned/);
      await assert.rejects(resolveAssignmentLocationWrites(prisma, { ...scope, facilityId: foreign.id, unitSpaceIds: [target.id] }), /not found/);
      await prisma.unit.update({ where: { id: unit.id }, data: { isActive: false } });
      await assert.rejects(resolveAssignmentLocationWrites(prisma, { ...scope, unitSpaceIds: [target.id] }), /inactive/);
      await prisma.unit.update({ where: { id: unit.id }, data: { isActive: true } });
    });

    const template = await prisma.operationalAssignmentTemplate.create({ data: { facilityId: facility.id, departmentId: department.id, stableKey: tag, name: "Published Space need", status: "PUBLISHED", effectiveFrom: new Date("2026-11-10T00:00:00Z"), items: { create: { roleKey: "COOK", roleLabel: "Stale title is not authority", spaceId: target.id, startsAtLocal: "07:00", endsAtLocal: "15:00", requiredCount: 2, notes: "Prepare the service station and record completion." } } }, include: { items: true } });
    const position: TemplatePreviewPosition = { itemId: template.items[0].id, roleKey: "WORK_ORDER_RESPONSE", roleLabel: "Forged", unitId: unrelatedUnit.id, unitName: null, startsAtLocal: null, endsAtLocal: null, notes: null, positionIndex: 0, assignedEmployeeId: null, assignedEmployeeName: null, existingAssignmentId: null, suggestedEmployeeId: employee.id, suggestedEmployeeName: null, suggestedReason: null };
    const apply = (positions = [position], serviceDate = "2026-11-10", departmentId = department.id) => applyAssignmentTemplate({ facilityId: facility.id, departmentId, departmentKey: "DIETARY", serviceDate, positions, createdByUserId: null });
    await t.test("application rejects draft, future, foreign Department and unqualified placement", async () => {
      assert.equal((await apply([position], "2026-11-09")).created, 0);
      assert.equal((await apply([position], "2026-11-10", evs.id)).created, 0);
      assert.equal((await apply([{ ...position, suggestedEmployeeId: unqualified.id }])).created, 0);
      await prisma.operationalAssignmentTemplate.update({ where: { id: template.id }, data: { status: "DRAFT" } });
      assert.equal((await apply()).created, 0);
      await prisma.operationalAssignmentTemplate.update({ where: { id: template.id }, data: { status: "PUBLISHED" } });
    });
    await t.test("published apply persists the real role, Space, facility-local window and plan; retry is idempotent", async () => {
      const result = await apply(); assert.equal(result.created, 1, result.warnings.join(" "));
      assert.equal((await apply()).created, 0);
      const assignment = await prisma.operationalAssignment.findFirstOrThrow({ where: { employeeId: employee.id, templateItemId: template.items[0].id }, include: { locations: true, plan: true } });
      assert.equal(assignment.roleKey, "COOK"); assert.equal(assignment.roleLabel, "Cook");
      assert.deepEqual(assignment.locations.map(row => row.unitSpaceId), [target.id]);
      assert.equal(assignment.unitId, unit.id); assert.equal(assignment.notes, template.items[0].notes);
      assert.equal(assignment.startsAt?.toISOString(), "2026-11-10T12:00:00.000Z");
      assert.equal(assignment.endsAt?.toISOString(), "2026-11-10T20:00:00.000Z");
      assert.equal(assignment.plan?.status, "DRAFT");
      const summary = await buildDietaryCoverageSummary(prisma, { facilityId: facility.id, departmentId: department.id, serviceDateKey: "2026-11-10", planStatus: "CONFIRMED", assignments: [{ id: assignment.id, unitId: assignment.unitId, unitName: unit.name, roleKey: assignment.roleKey, status: assignment.status, startsAt: assignment.startsAt, endsAt: assignment.endsAt, coveredSpaceIds: assignment.locations.map(row => row.unitSpaceId) }], scheduledEmployeeIds: [employee.id], assignedEmployeeIds: [employee.id], callOffEmployeeIds: [], facilityTimezone: "America/New_York" });
      assert.equal(summary.rows.length, 1); assert.equal(summary.rows[0].spaceId, target.id);
      assert.equal(summary.rows[0].filledCount, 1); assert.equal(summary.rows[0].state, "AT_RISK");
      assert(!summary.rows.some(row => row.spaceId === sibling.id));
      const preview = await loadAssignmentTemplatePreview({ templateId: template.id, facilityId: facility.id, departmentId: evs.id, serviceDate: "2026-11-10" }, [], []);
      assert.equal(preview.positions.length, 0);
    });
    await t.test("a commit between Assignment and plan reads appears only on the next Coverage board", async () => {
      const requestedDate = "2026-11-12";
      const date = new Date(requestedDate);
      const scope = { facilityId: facility.id, departmentId: department.id };
      const params = { ...scope, departmentKey: "DIETARY" as const, requestedDate };
      const worker = await prisma.employee.create({ data: { facilityId: facility.id, primaryDepartmentId: department.id,
        roleType: "STAFF", firstName: "Snapshot", lastName: tag } });
      const plan = await prisma.operationalAssignmentPlan.create({
        data: { ...scope, serviceDate: date, status: "CONFIRMED" },
      });
      const shift = await prisma.scheduleEntry.create({
        data: { date, employeeId: worker.id, departmentId: department.id, shift: "FULL_DAY",
          plannedStart: "07:00", plannedEnd: "15:00" },
      });
      const assignment = await prisma.operationalAssignment.create({
        data: { ...scope, serviceDate: date, employeeId: worker.id, planId: plan.id,
          unitId: unit.id, roleKey: "COOK", roleLabel: "Cook", templateItemId: template.items[0].id,
          locations: { create: { unitSpaceId: target.id, unitId: unit.id } } },
      });

      // Commit on another connection after the reader has the old Assignment, before it
      // reads the plan and call-offs. No sleeps or production-only test switches.
      let commits = 0;
      const reader = prisma.$extends({ query: { operationalAssignment: {
        async findMany({ args, query }) {
          const rows = await query(args);
          await prisma.$transaction([
            prisma.operationalAssignment.update({ where: { id: assignment.id }, data: { status: "COMPLETED" } }),
            prisma.operationalAssignmentPlan.update({ where: { id: plan.id }, data: { status: "REOPENED" } }),
            prisma.scheduleEntry.update({ where: { id: shift.id }, data: { calledOffAt: new Date(), callOffReason: "Absent" } }),
          ]);
          commits++;
          return rows;
        },
      } } });
      async function read(client: typeof prisma) {
        const { board, planView, coverageDay, selectedDateIso, facilityTimezone } =
          await loadAssignmentBoardSnapshot(client, params);
        assert(planView && coverageDay);
        assert.equal(selectedDateIso, requestedDate);
        const snapshot = { ...scope, timezone: facilityTimezone, loadedAt: "Board load" };
        const summary = await buildDietaryCoverageSummary(prisma, {
          ...scope, day: coverageDay, serviceDateKey: selectedDateIso, planStatus: planView.status,
          boardExplanation: { snapshot, plan: planView },
          assignments: board.assignments.map(a => ({ ...a, coveredSpaceIds: a.spaceIds })),
          scheduledEmployeeIds: [], assignedEmployeeIds: [], callOffEmployeeIds: [],
        });
        const row = summary.rows.find(r => r.templateItemId === template.items[0].id && r.spaceId === target.id);
        assert(row);
        return { status: board.assignments.find(a => a.id === assignment.id)?.status, plan: planView.status,
          calledOff: coverageDay.isCalledOff(worker.id, null, null), count: row.filledCount, reason: row.explanation };
      }
      const before = await read(prisma);
      assert.deepEqual(before, { status: "PLANNED", plan: "CONFIRMED", calledOff: false, count: 1,
        reason: "The plan needs 2 people. It is short by 1. A scheduled shift alone cannot fill the gap." });
      const during = await read(reader as unknown as typeof prisma);
      assert.equal(commits, 1);
      assert.deepEqual(during, before);
      assert.deepEqual(await read(prisma), { status: "COMPLETED", plan: "REOPENED", calledOff: true, count: 0,
        reason: "No planned or active Assignment counts toward this need. A scheduled shift alone cannot fill it." });
    });

    await t.test("dated Coverage, board preview and application share scoped needs and reject superseded previews atomically", async () => {
      const monday = "2027-02-15";
      const tuesday = "2027-02-16";
      const common = { facilityId: facility.id, departmentId: department.id };
      const date = new Date(`${monday}T00:00:00Z`);
      const cycle = await prisma.departmentOperationalCycle.create({ data: { ...common,
        stableKey: `monday-${tag}`, label: "Monday opening", cycleType: "SERVICE", status: "PUBLISHED",
        startLocal: "07:00", endLocal: "09:00", effectiveFrom: date, applicableDaysOfWeek: [1],
        locationMode: "EXPLICIT_UNITS", locations: { create: { spaceId: target.id } },
      } });
      const needs = await prisma.operationalAssignmentTemplate.create({ data: { ...common,
        stableKey: `opening-${tag}`, name: "Opening", status: "PUBLISHED", effectiveFrom: date,
        items: { create: [
          { roleKey: "COOK", roleLabel: "Cook", spaceId: target.id, requiredCount: 2, applicableOperationalCycleStableKeys: [cycle.stableKey] },
          { roleKey: "COOK", roleLabel: "Cook", spaceId: sibling.id, requiredCount: 2, applicableOperationalCycleStableKeys: [cycle.stableKey] },
          { roleKey: "COOK", roleLabel: "Cook", spaceId: sibling.id, requiredCount: 1, applicableOperationalCycleStableKeys: [] },
        ] },
      }, include: { items: true } });
      const bound = needs.items.find(item => item.spaceId === target.id)!;
      const unbound = needs.items.find(item => !item.applicableOperationalCycleStableKeys.length)!;
      const previewFor = (serviceDate: string) => loadAssignmentTemplatePreview({ ...common, templateId: needs.id, serviceDate }, [], []);
      const check = async (serviceDate: string, expected: string[]) => {
        const summary = await buildDietaryCoverageSummary(prisma, { ...common, serviceDateKey: serviceDate,
          planStatus: null, assignments: [], scheduledEmployeeIds: [], assignedEmployeeIds: [], callOffEmployeeIds: [] });
        const ids = new Set(needs.items.map(item => item.id));
        const rows = summary.rows.filter(slot => slot.templateItemId && ids.has(slot.templateItemId.split(":")[0]));
        const projected = rows.flatMap(row => Array<string>(row.requiredCount).fill(row.templateItemId!)).sort();
        const preview = await previewFor(serviceDate);
        const positions = preview.positions.map(p => p.cycleStableKey ? `${p.itemId}:${p.cycleStableKey}` : p.itemId).sort();
        assert.deepEqual(positions, expected.sort());
        assert.deepEqual(projected, positions);
        return preview;
      };
      const before = await check(monday, [unbound.id, ...Array<string>(2).fill(`${bound.id}:${cycle.stableKey}`)]);
      await check(tuesday, [unbound.id]);
      const positions = before.positions.map(p => ({ ...p, suggestedEmployeeId: employee.id }));
      await prisma.departmentOperationalCycle.update({ where: { id: cycle.id }, data: { applicableDaysOfWeek: [2] } });
      const stale = await applyAssignmentTemplate({ ...common, departmentKey: "DIETARY", serviceDate: monday,
        templateId: needs.id, expectedSelection: before.selectionRevision, positions, createdByUserId: null });
      assert.equal(stale.created, 0);
      assert.match(stale.warnings.join(" "), /changed|review/i);
      const unchanged = await prisma.operationalAssignment.count({ where: { ...common, serviceDate: date } });
      assert.equal(unchanged, 0);
      const other = await check(tuesday, [unbound.id, ...Array<string>(2).fill(`${bound.id}:${cycle.stableKey}`)]);
      const position = other.positions.find(p => p.itemId === bound.id)!;
      const request = { ...common, departmentKey: "DIETARY", serviceDate: tuesday, templateId: needs.id,
        expectedSelection: other.selectionRevision, positions: [{ ...position, suggestedEmployeeId: employee.id }], createdByUserId: null };
      const concurrent = await Promise.all([applyAssignmentTemplate(request), applyAssignmentTemplate(request)]);
      assert.deepEqual(concurrent.map(row => row.created).sort(), [0, 1]);
      for (const result of concurrent) assert.deepEqual(result.warnings, []);
      assert.equal((await applyAssignmentTemplate(request)).created, 0);
      assert.equal(await prisma.operationalAssignment.count({ where: { ...common, templateItemId: bound.id } }), 1);
      const placement = await prisma.operationalAssignment.findFirstOrThrow({ where: { ...common, templateItemId: bound.id } });
      assert.equal(placement.startsAt?.toISOString(), "2027-02-16T12:00:00.000Z");
      assert.equal(placement.endsAt?.toISOString(), "2027-02-16T14:00:00.000Z");

      await prisma.scheduleEntry.create({ data: { departmentId: department.id, employeeId: employee.id,
        date: new Date("2027-02-16T00:00:00Z"), shift: "FULL_DAY", plannedStart: "07:00", plannedEnd: "09:00", calledOffAt: date } });
      const afterCallOff = await applyAssignmentTemplate(request);
      assert.equal(afterCallOff.created, 0);
      assert.match(afterCallOff.warnings.join(" "), /called off/);
      const afterSummary = await buildDietaryCoverageSummary(prisma, { ...common, serviceDateKey: tuesday,
        planStatus: "CONFIRMED", assignments: [{ id: placement.id, employeeId: employee.id, unitId: unit.id, unitName: unit.name,
          roleKey: placement.roleKey, status: placement.status, coveredSpaceIds: [target.id], startsAt: placement.startsAt, endsAt: placement.endsAt }],
        scheduledEmployeeIds: [], assignedEmployeeIds: [employee.id], callOffEmployeeIds: [employee.id] });
      assert.equal(afterSummary.rows.find(row => row.templateItemId === `${bound.id}:${cycle.stableKey}`)?.filledCount, 0);
    });

    await t.test("Unit positions share the room-by-room Coverage count in preview, fulfillment and apply", async () => {
      const serviceDate = "2028-03-20";
      const date = new Date(serviceDate);
      const scope = { facilityId: facility.id, departmentId: department.id };
      const cycle = await prisma.departmentOperationalCycle.create({ data: { ...scope,
        stableKey: `rooms-${tag}`, label: "Opening", nodeKind: "PERIOD", cycleType: "SERVICE", status: "PUBLISHED",
        effectiveFrom: date, applicableDaysOfWeek: [1], startLocal: "07:00", endLocal: "09:00",
        locationMode: "EXPLICIT_UNITS", locations: { create: { spaceId: target.id } },
      } });
      const need = await prisma.operationalAssignmentTemplate.create({ data: { ...scope,
        stableKey: `unit-rooms-${tag}`, name: "Unit opening", status: "PUBLISHED", effectiveFrom: date,
        items: { create: { unitId: unit.id, roleKey: "COOK", roleLabel: "Cook", requiredCount: 1,
          applicableOperationalCycleStableKeys: [cycle.stableKey] } },
      }, include: { items: true } });
      const params = { ...scope, departmentKey: "DIETARY" as const, serviceDate, templateId: need.id };
      await prisma.scheduleEntry.create({ data: { employeeId: employee.id, departmentId: department.id,
        date, shift: "FULL_DAY", plannedStart: "07:00", plannedEnd: "09:00" } });

      async function readBoard() {
        const board = await loadDailyAssignmentBoard(params);
        const day = await loadPlanningCoverageDay(prisma, { ...scope, serviceDateKey: serviceDate });
        const summary = await buildDietaryCoverageSummary(prisma, { ...scope, day, serviceDateKey: serviceDate,
          planStatus: "CONFIRMED", assignments: board.assignments.map(a => ({ ...a, coveredSpaceIds: a.spaceIds })),
          scheduledEmployeeIds: [], assignedEmployeeIds: [], callOffEmployeeIds: [] });
        const counts = summary.rows.filter(row => row.templateItemId === `${need.items[0].id}:${cycle.stableKey}`)
          .map(row => row.filledCount).sort((a, b) => a - b);
        const templates = planningAssignmentTemplates(day).filter(t => t.id === need.id);
        const fulfillment = buildAssignmentFulfillmentSummary({ templates, assignments: board.assignments,
          scheduledEmployeeCount: board.employees.length, serviceDate });
        assert(fulfillment.available);
        const preview = await loadAssignmentTemplatePreview(params, board.employees, board.assignments);
        assert.equal(preview.totalRequired, 1);
        assert.equal(fulfillment.requiredPositions, 1);
        const filled = Math.min(1, ...counts);
        assert.equal(preview.alreadyFilled, filled);
        assert.equal(fulfillment.filledPositions, filled);
        assert.equal(preview.positions[0].suggestedEmployeeId, filled ? null : employee.id);
        return { counts, preview };
      }

      const submit = (preview: Awaited<ReturnType<typeof readBoard>>["preview"]) =>
        applyAssignmentTemplate({ ...params, expectedSelection: preview.selectionRevision,
          positions: preview.positions, createdByUserId: null });
      async function staffRoom(spaceId: string) {
        const worker = await prisma.employee.create({ data: { facilityId: facility.id, primaryDepartmentId: department.id,
          roleType: "STAFF", firstName: "Room cook", lastName: tag } });
        return prisma.operationalAssignment.create({ data: { ...scope, employeeId: worker.id,
          serviceDate: date, unitId: unit.id, roleKey: "COOK", roleLabel: "Cook",
          locations: { create: { unitSpaceId: spaceId, unitId: unit.id } } } });
      }

      const empty = await readBoard();
      assert.deepEqual(empty.counts, [0]);
      await staffRoom(target.id);
      const singleRoom = await readBoard();
      assert.deepEqual(singleRoom.counts, [1]);
      assert.equal((await submit(empty.preview)).created, 0);

      await prisma.departmentOperationalCycle.update({ where: { id: cycle.id },
        data: { locations: { create: { spaceId: sibling.id } } } });
      const partial = await readBoard();
      assert.deepEqual(partial.counts, [0, 1]);
      const coverageForSibling = await staffRoom(sibling.id);
      const bothRooms = await readBoard();
      assert.deepEqual(bothRooms.counts, [1, 1]);
      assert.equal(bothRooms.preview.positions[0].assignedEmployeeId, null);
      assert.equal((await submit(partial.preview)).created, 0);
      assert.equal(await prisma.operationalAssignment.count({ where: { templateItemId: need.items[0].id } }), 0);

      await prisma.operationalAssignment.update({ where: { id: coverageForSibling.id }, data: { status: "CANCELLED" } });
      assert.equal((await submit(partial.preview)).created, 1);
      const placement = await prisma.operationalAssignment.findFirstOrThrow({ where: { templateItemId: need.items[0].id },
        include: { locations: true } });
      assert.equal(placement.unitId, unit.id);
      assert.deepEqual(placement.locations, []);
      assert.deepEqual((await readBoard()).counts, [1, 2]);
    });

    await t.test("Coverage suggests and applies the available cook across adjacent-date overlaps and exact handoffs", async () => {
      const scope = { facilityId: facility.id, departmentId: department.id };
      const relief = await prisma.employee.create({ data: {
        facilityId: facility.id, primaryDepartmentId: department.id, roleType: "STAFF", firstName: "Relief", lastName: tag,
      } });
      await replaceEmployeeOperationalQualifications(prisma, { ...scope, employeeId: relief.id, roleKeys: ["COOK"] });

      const cases = [
        { date: "2030-01-05", dutyDate: "2030-01-04", dutyStart: "22:00", dutyEnd: "06:00", start: "05:00", end: "07:00", expected: relief.id },
        { date: "2030-01-12", dutyDate: "2030-01-11", dutyStart: "22:00", dutyEnd: "06:00", start: "06:00", end: "07:00", expected: employee.id },
        { date: "2030-01-19", dutyDate: "2030-01-20", dutyStart: "05:00", dutyEnd: "07:00", start: "22:00", end: "06:00", expected: relief.id },
        { date: "2030-01-26", dutyDate: "2030-01-26", dutyStart: "03:00", dutyEnd: "05:00", start: "05:00", end: "07:00", expected: employee.id },
      ];
      for (const row of cases) {
        const serviceDate = new Date(row.date);
        const need = await prisma.operationalAssignmentTemplate.create({ data: {
          ...scope, stableKey: `handoff-${tag}-${row.date}`, name: "Opening cook", status: "PUBLISHED",
          effectiveFrom: serviceDate, effectiveTo: serviceDate,
          items: { create: { roleKey: "COOK", roleLabel: "Cook", requiredCount: 1, spaceId: target.id,
            startsAtLocal: row.start, endsAtLocal: row.end } },
        } });
        for (const cook of [employee, relief]) {
          await prisma.scheduleEntry.create({ data: { departmentId: department.id, employeeId: cook.id,
            date: serviceDate, shift: "FULL_DAY", plannedStart: row.start, plannedEnd: row.end } });
        }
        // The candidate's next-day commitment in another Department is still a facility-wide conflict.
        const otherDepartment = row.dutyDate > row.date;
        const duty = resolveAssignmentWindow(row.dutyDate, row.dutyStart, row.dutyEnd, "America/New_York");
        await prisma.operationalAssignment.create({ data: { facilityId: facility.id,
          departmentId: otherDepartment ? evs.id : department.id, employeeId: employee.id, unitId: unit.id,
          serviceDate: new Date(row.dutyDate), roleKey: otherDepartment ? "CLEANING_ROUND" : "SERVER",
          roleLabel: otherDepartment ? "Cleaning Round" : "Server", ...duty } });
        const params = { ...scope, departmentKey: "DIETARY" as const, serviceDate: row.date, templateId: need.id };
        const board = await loadDailyAssignmentBoard(params);
        // Deliberately offer the cook with the existing duty before the relief cook.
        const candidates = board.employees.sort((a, b) => a.firstName.localeCompare(b.firstName));
        assert.deepEqual(candidates.map(cook => cook.id), [employee.id, relief.id]);
        const preview = await loadAssignmentTemplatePreview(params, candidates, board.assignments);
        assert.equal(preview.positions.length, 1);
        assert.equal(preview.positions[0].suggestedEmployeeId, row.expected, row.date);
        const applied = await applyAssignmentTemplate({ ...params, expectedSelection: preview.selectionRevision,
          positions: preview.positions, createdByUserId: null });
        assert.equal(applied.created, 1, applied.warnings.join(" "));
        const placements = await prisma.operationalAssignment.findMany({
          where: { ...scope, serviceDate, source: "COVERAGE" }, select: { employeeId: true },
        });
        assert.deepEqual(placements, [{ employeeId: row.expected }], row.date);
      }
    });

    await t.test("a directly responsible Unit without child Spaces retains its published Unit need", async () => {
      const serviceDate = "2028-01-10";
      const direct = await prisma.unit.create({ data: { facilityId: facility.id, name: "Direct Unit", unitType: "SERVERY",
        departmentResponsibilities: { create: { departmentId: department.id } } } });
      const need = await prisma.operationalAssignmentTemplate.create({ data: { facilityId: facility.id, departmentId: department.id,
        stableKey: `direct-${tag}`, name: "Direct Unit need", status: "PUBLISHED", effectiveFrom: new Date(serviceDate),
        items: { create: { roleKey: "COOK", roleLabel: "Cook", requiredCount: 1, unitId: direct.id } } } });
      const params = { facilityId: facility.id, departmentId: department.id, templateId: need.id, serviceDate };
      const preview = await loadAssignmentTemplatePreview(params, [], []);
      assert.equal(preview.totalRequired, 1);
      assert.equal(preview.positions[0].unitId, direct.id);
      const applied = await applyAssignmentTemplate({ ...params, departmentKey: "DIETARY", expectedSelection: preview.selectionRevision,
        positions: [{ ...preview.positions[0], suggestedEmployeeId: employee.id }], createdByUserId: null });
      assert.equal(applied.created, 1, applied.warnings.join(" "));
      const saved = await prisma.operationalAssignment.findFirstOrThrow({ where: { templateItemId: preview.positions[0].itemId } });
      assert.equal(saved.unitId, direct.id);
      assert.equal(saved.startsAt, null);
    });
    await t.test("unusable published hours leave the preview available for review and create no plan or Assignment", async () => {
      const serviceDate = "2026-03-08";
      const date = new Date(serviceDate);
      const common = { facilityId: facility.id, departmentId: department.id };
      const period = await prisma.departmentOperationalCycle.create({ data: {
        ...common, stableKey: `gap-${tag}`, label: "Early service", cycleType: "SERVICE", status: "PUBLISHED",
        effectiveFrom: date, applicableDaysOfWeek: [0], startLocal: "01:30", endLocal: "04:00",
        locationMode: "EXPLICIT_UNITS", locations: { create: { spaceId: target.id } },
      } });
      const need = await prisma.operationalAssignmentTemplate.create({ data: {
        ...common, stableKey: `gap-need-${tag}`, name: "Early Sunday", status: "PUBLISHED", effectiveFrom: date,
        items: { create: { roleKey: "COOK", roleLabel: "Cook", requiredCount: 1, spaceId: target.id,
          applicableOperationalCycleStableKeys: [period.stableKey] } },
      } });
      const params = { ...common, templateId: need.id, serviceDate };
      const first = await loadAssignmentTemplatePreview(params, [], []);
      assert.equal(first.totalRequired, 1);
      const position = { ...first.positions[0], suggestedEmployeeId: employee.id };
      // In New York the missing 02:30 resolves after 03:00 on this date.
      await prisma.departmentOperationalCycle.update({ where: { id: period.id }, data: { startLocal: "02:30", endLocal: "03:00" } });
      const changed = await loadAssignmentTemplatePreview(params, [], []);
      assert.deepEqual(changed.positions, []);
      assert.equal(changed.selectionRevision, undefined);
      assert.match(changed.warnings.join(" "), /published hours for Cook in Early Sunday/);
      const result = await applyAssignmentTemplate({ ...params, departmentKey: "DIETARY", createdByUserId: null, positions: [position] });
      assert.equal(result.created, 0);
      assert.match(result.warnings.join(" "), /valid start time before its end/);
      assert.equal(await prisma.operationalAssignment.count({ where: { ...common, serviceDate: date } }), 0);
      assert.equal(await prisma.operationalAssignmentPlan.count({ where: { ...common, serviceDate: date } }), 0);
    });

    await t.test("real RLS counts a person once when multiple persisted Assignment rows match", async () => {
      await prisma.departmentOperationalCycle.create({ data: { facilityId: facility.id, departmentId: department.id,
        stableKey: `assignment-count-${tag}`, label: "Explicit active Cycle", nodeKind: "PERIOD", cycleType: "SERVICE", status: "PUBLISHED",
        effectiveFrom: new Date("2026-11-01T00:00:00Z"), publishedAt: new Date("2026-11-01T00:00:00Z"), startLocal: "00:00", endLocal: "23:59",
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6], locationMode: "EXPLICIT_UNITS", locations: { create: { spaceId: target.id } } } });
      const assignment = await prisma.operationalAssignment.findFirstOrThrow({ where: { employeeId: employee.id,
        serviceDate: new Date("2026-11-10T00:00:00Z"), templateItemId: template.items[0].id } });
      await prisma.operationalAssignmentPlan.update({ where: { id: assignment.planId! }, data: { status: "CONFIRMED" } });
      await prisma.operationalAssignment.create({ data: { facilityId: facility.id, departmentId: department.id,
        employeeId: employee.id, serviceDate: assignment.serviceDate, planId: assignment.planId, roleKey: "COOK", roleLabel: "Cook",
        startsAt: assignment.startsAt, endsAt: assignment.endsAt, unitId: assignment.unitId,
        locations: { create: { unitSpaceId: target.id, unitId: unit.id } } } });
      const result = await loadRuntimeLocationStates({ facilityId: facility.id,
        spaceRefs: [{ departmentId: department.id, spaceId: target.id }], now: new Date("2026-11-10T17:00:00Z") });
      const slot = result.states[0]?.coverage.slots.find(row => row.templateStableKey === template.stableKey);
      assert(slot); assert.equal(slot.filledCount, 1); assert.equal(slot.state, "AT_RISK");
      assert.equal(slot.assignmentIds.length, 2);
    });
  } finally { await prisma.$disconnect(); }
});
