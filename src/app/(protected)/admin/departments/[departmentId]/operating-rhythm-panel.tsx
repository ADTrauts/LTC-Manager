"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { DepartmentAdminActionForm } from "@/app/(protected)/admin/departments/[departmentId]/action-form";
import { CycleEditorFields } from "@/app/(protected)/admin/departments/[departmentId]/cycles-builder-controls";
import {
  applyProductCycleStarterAction,
  makeOperatingRhythmLiveAction,
  updateCycleDraftAction,
} from "@/app/(protected)/admin/departments/[departmentId]/cycle-actions";
import { OperatingDayColumn } from "@/app/(protected)/admin/departments/[departmentId]/operating-day-column";
import { Button } from "@/components/design-system/Button";
import { KeyTimeGroupsEditor } from "@/components/operational-cycles/room-picker";
import type {
  OperatingRhythmChildView,
  OperatingRhythmRootView,
} from "@/lib/department-administration/operating-rhythm";
import type { ResolvedCycleStarter } from "@/lib/department-products/cycle-starter";
import type { CycleBuilderCatalog } from "@/lib/operational-cycles/load-cycle-builder";
import { formatCycleClock } from "@/lib/operational-cycles/cycle-display";
import type { DayColumnInput, PlacedDaySegment } from "@/lib/operational-cycles/day-column-layout";
import {
  appendKeyPointDraftFields,
  appendPeriodDraftFields,
  findKeyPointChild,
  findKeyTimeGroup,
  keyPointColumnId,
  replaceKeyTimeGroupDue,
  resolveRhythmSelection,
  rootColumnId,
} from "@/lib/operational-cycles/operating-rhythm-draft";

type Props = {
  departmentId: string;
  starter: ResolvedCycleStarter | null;
  starterWouldCreate: number;
  roots: OperatingRhythmRootView[];
  catalog: CycleBuilderCatalog;
  canManage: boolean;
  canPublish: boolean;
  showMeal: boolean;
  todayKey: string;
  nextDayKey: string;
  allowImmediateTesting: boolean;
};

export function OperatingRhythmPanel({
  departmentId,
  starter,
  starterWouldCreate,
  roots,
  catalog,
  canManage,
  canPublish,
  showMeal,
  todayKey,
  nextDayKey,
  allowImmediateTesting,
}: Props) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingKeyPointId, setEditingKeyPointId] = useState<string | null>(null);
  const [selectionFallback, setSelectionFallback] = useState<{
    cycleId: string;
    spaceIds: string[];
    dueLocal?: string;
  } | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const lastFocusId = useRef<string | null>(null);
  const draftCount = roots.reduce(
    (count, root) =>
      count + (root.draftCycleId ? 1 : 0) + root.children.filter((child) => child.status === "DRAFT").length,
    0,
  );
  const showStarter = Boolean(canManage && starter && starterWouldCreate > 0);
  const inputs = dayInputs(roots, canManage, catalog);
  const resolvedSelectedId = resolveRhythmSelection(roots, selectedId, selectionFallback);
  const selectedRoot =
    roots.find((root) => rootColumnId(root) === resolvedSelectedId) ??
    roots.find((root) =>
      root.children.some(
        (child) => child.cycleId === resolvedSelectedId || resolvedSelectedId?.startsWith(`${child.cycleId}:`),
      ),
    ) ??
    null;
  const selectedChild =
    selectedRoot?.children.find(
      (child) => child.cycleId === resolvedSelectedId || resolvedSelectedId?.startsWith(`${child.cycleId}:`),
    ) ?? null;
  const selectedGroup =
    selectedChild && resolvedSelectedId
      ? findKeyTimeGroup(selectedChild, resolvedSelectedId)
      : null;

  useEffect(() => {
    if (!resolvedSelectedId) {
      if (lastFocusId.current) {
        document.querySelector<HTMLElement>(`[data-item="${lastFocusId.current}"] .od-hit`)?.focus();
        lastFocusId.current = null;
      }
      return;
    }
    lastFocusId.current = resolvedSelectedId;
    editorRef.current?.scrollIntoView({ block: "nearest" });
    const firstField = editorRef.current?.querySelector<HTMLElement>("input,select,textarea,button");
    firstField?.focus();
  }, [resolvedSelectedId]);

  function selectItem(id: string) {
    setSelectedId(id);
    const child = findKeyPointChild(roots, id);
    const group = child ? findKeyTimeGroup(child, id) : null;
    setSelectionFallback(
      child && group
        ? { cycleId: child.cycleId, spaceIds: [...group.group.spaceIds], dueLocal: group.group.dueLocal }
        : null,
    );
    if (child) setEditingKeyPointId(child.cycleId);
  }

  async function commitTime(
    segment: PlacedDaySegment,
    startLocal: string,
    endLocal: string | null,
  ): Promise<{ ok: boolean; message: string }> {
    const form = new FormData();
    form.set("departmentId", departmentId);
    if (segment.kind === "cycle") {
      const root = roots.find((item) => rootColumnId(item) === segment.id);
      if (!root?.draftCycleId) return { ok: false, message: "This period is live. Create a draft before moving it." };
      appendPeriodDraftFields(form, {
        cycleId: root.draftCycleId,
        label: root.label,
        description: root.draftDescription,
        cycleType: root.draftCycleType,
        startLocal,
        endLocal: endLocal ?? root.windowEndLocal ?? "",
        days: root.draftDays,
        effectiveFrom: root.draftEffectiveFrom ?? nextDayKey,
        effectiveTo: root.draftEffectiveTo,
        parentStableKey: null,
        locationMode: root.draftLocationMode,
        unitIds: root.draftUnitIds,
        spaceIds: root.draftSpaceIds,
        inherit: false,
        mealType: root.mealType,
        overnight:
          segment.endMinute != null
            ? segment.endMinute - segment.startMinute >= 24 * 60 ||
              Boolean(endLocal && startLocal && (endLocal === startLocal || endLocal < startLocal))
            : root.draftOvernight,
        expectedMilestones: root.draftExpectedMilestones,
        milestoneTimes: root.draftMilestoneTimes,
      });
    } else if (segment.kind === "phase") {
      const child = roots.flatMap((root) => root.children).find((item) => item.cycleId === segment.id);
      if (!child || child.status !== "DRAFT") {
        return { ok: false, message: "This phase is live. Create a draft before moving it." };
      }
      appendPeriodDraftFields(form, {
        cycleId: child.cycleId,
        label: child.label,
        description: child.description,
        cycleType: child.cycleType,
        startLocal,
        endLocal: endLocal ?? child.endLocal ?? "",
        days: child.applicableDaysOfWeek,
        effectiveFrom: child.effectiveFrom ?? nextDayKey,
        effectiveTo: child.effectiveTo,
        parentStableKey: child.parentStableKey,
        locationMode: child.locationMode,
        unitIds: child.unitIds,
        spaceIds: child.spaceIds,
        inherit: child.locationInheritFromParent,
        mealType: child.mealType,
        overnight:
          segment.endMinute != null
            ? segment.endMinute - segment.startMinute >= 24 * 60 ||
              Boolean(endLocal && startLocal && (endLocal === startLocal || endLocal < startLocal))
            : child.overnight,
        expectedMilestones: child.expectedMilestones,
        milestoneTimes: child.milestoneTimes,
      });
    } else {
      const child = findKeyPointChild(roots, segment.id);
      const match = child ? findKeyTimeGroup(child, segment.id, segment.groupIndex) : null;
      if (!child || child.status !== "DRAFT" || !match) {
        return { ok: false, message: "This key point is live. Create a draft before moving it." };
      }
      const groups = replaceKeyTimeGroupDue(child.keyTimeGroups, { id: match.group.id, index: match.index }, startLocal);
      appendKeyPointDraftFields(form, child, groups, nextDayKey);
    }
    try {
      const result = await updateCycleDraftAction(form);
      if (result.ok) router.refresh();
      return {
        ok: result.ok,
        message: result.ok
          ? "Draft times saved. Run is unchanged until you make the operating rhythm live."
          : [result.message, ...(result.errors ?? [])].filter(Boolean).join(" "),
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "The draft times could not be saved.",
      };
    }
  }

  return (
    <section
      className="space-y-3 rounded-lg border border-zinc-200 bg-white px-4 py-4"
      data-testid="operating-rhythm-panel"
    >
      <div>
        <h2 className="text-base font-semibold text-zinc-900">Operating Rhythm</h2>
        <p className="mt-1 text-sm text-zinc-600">
          Operational Cycles, one level of Phases, and Key Points. Planned times stay on the Cycle.
          Adjusting today happens in Run.
        </p>
      </div>

      {showStarter && starter ? (
        <div className="space-y-3 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-3" data-testid="cycle-starter-offer">
          <p className="text-sm font-medium text-zinc-900">{starter.actionLabel}</p>
          <p className="text-xs text-zinc-600">{starter.explanation}</p>
          {starter.preview.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-3" data-testid="cycle-starter-preview">
              {starter.preview.map((root) => (
                <div key={root.stableKey} className="text-sm text-zinc-700">
                  <p className="font-medium text-zinc-900">{root.label}</p>
                  {root.children.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-xs text-zinc-600">
                      {root.children.map((child) => (
                        <li key={child.stableKey}>· {child.label}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          <DepartmentAdminActionForm action={applyProductCycleStarterAction}>
            <input type="hidden" name="departmentId" value={departmentId} />
            <input type="hidden" name="effectiveFrom" value={nextDayKey} />
            <Button type="submit" size="compact" data-testid="apply-cycle-starter">
              {starter.actionLabel}
            </Button>
          </DepartmentAdminActionForm>
        </div>
      ) : null}

      {roots.length === 0 && !showStarter ? (
        <p className="text-sm text-zinc-500" data-testid="operating-rhythm-empty">
          {starter
            ? "No operating periods yet."
            : "This Department Product does not use a Vssyl operating rhythm."}
        </p>
      ) : null}

      {roots.length > 0 ? (
        <OperatingDayColumn
          inputs={inputs}
          todayKey={todayKey}
          selectedId={resolvedSelectedId}
          onSelect={selectItem}
          onCommit={commitTime}
          onWeekdayChange={() => {
            setSelectedId(null);
            setSelectionFallback(null);
            setEditingKeyPointId(null);
          }}
        />
      ) : null}

      {selectedRoot ? (
        <div ref={editorRef} className="rounded-md border border-zinc-200 px-3 py-2.5" data-testid="operating-rhythm-editor">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold text-zinc-900">
              {selectedChild ? `${selectedRoot.label} → ${selectedChild.label}` : selectedRoot.label}
              {selectedGroup ? ` · ${formatCycleClock(selectedGroup.group.dueLocal)}` : ""}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="compact"
              onClick={() => {
                setSelectedId(null);
                setSelectionFallback(null);
                setEditingKeyPointId(null);
              }}
            >
              Close
            </Button>
          </div>
          {selectedRoot.liveWindow ? (
            <p className="text-xs text-zinc-600" data-testid="rhythm-live">
              Live {selectedRoot.liveWindow}
            </p>
          ) : selectedRoot.draftCycleId ? (
            <p className="text-xs text-zinc-500">Draft — not used in Run</p>
          ) : selectedRoot.scheduledEffectiveFrom ? (
            <p className="text-xs text-zinc-500">Scheduled — not used in Run yet</p>
          ) : (
            <p className="text-xs text-zinc-500">Draft — not used in Run</p>
          )}
          {selectedChild ? (
            <p className="text-xs text-zinc-600">
              {selectedChild.status === "DRAFT"
                ? "Draft — not used in Run"
                : selectedChild.effectiveFrom && selectedChild.effectiveFrom > todayKey
                  ? "Scheduled"
                  : "Live"}
              {selectedChild.window ? ` · ${selectedChild.window}` : ""}
            </p>
          ) : null}
          {selectedRoot.draftWindow && selectedRoot.liveWindow ? (
            <p className="text-xs text-amber-800" data-testid="rhythm-draft-changes">
              Draft changes {selectedRoot.draftWindow}
            </p>
          ) : null}
          {selectedRoot.scheduledEffectiveFrom ? (
            <p className="text-xs text-zinc-500">Scheduled for {selectedRoot.scheduledEffectiveFrom}</p>
          ) : null}
          {resolvedSelectedId === rootColumnId(selectedRoot) && selectedRoot.draftCycleId && canManage ? (
            <DepartmentAdminActionForm
              key={`root-form-${draftRevision(selectedRoot)}`}
              action={updateCycleDraftAction}
              className="mt-3 space-y-3 border-t border-zinc-100 pt-3"
              onSuccess={() => router.refresh()}
            >
              <input type="hidden" name="departmentId" value={departmentId} />
              <input type="hidden" name="cycleId" value={selectedRoot.draftCycleId} />
              <CycleEditorFields
                key={`root-fields-${draftRevision(selectedRoot)}`}
                idPrefix={`rhythm-edit-${selectedRoot.stableKey}`}
                showMeal={showMeal}
                compactCreate
                catalog={{
                  locations: catalog.locations,
                  roomTypes: catalog.roomTypes,
                }}
                defaults={{
                  label: selectedRoot.label,
                  startLocal: selectedRoot.draftStartLocal,
                  endLocal: selectedRoot.draftEndLocal,
                  applicableDaysOfWeek: selectedRoot.draftDays,
                  effectiveFrom: selectedRoot.draftEffectiveFrom ?? nextDayKey,
                  effectiveTo: selectedRoot.draftEffectiveTo,
                  description: selectedRoot.draftDescription,
                  overnight: selectedRoot.draftOvernight,
                  cycleType: selectedRoot.draftCycleType,
                  locationMode: selectedRoot.draftLocationMode,
                  unitIds: selectedRoot.draftUnitIds,
                  spaceIds: selectedRoot.draftSpaceIds,
                  parentStableKey: null,
                  mealType: showMeal ? selectedRoot.mealType : null,
                  expectedMilestones: selectedRoot.draftExpectedMilestones,
                  milestoneTimes: selectedRoot.draftMilestoneTimes,
                }}
              />
              <Button type="submit" size="compact">
                Save period
              </Button>
            </DepartmentAdminActionForm>
          ) : null}
          {selectedChild &&
          selectedChild.nodeKind === "PERIOD" &&
          canManage &&
          selectedChild.status === "DRAFT" &&
          resolvedSelectedId === selectedChild.cycleId ? (
            <DepartmentAdminActionForm
              key={`phase-form-${childRevision(selectedChild)}`}
              action={updateCycleDraftAction}
              className="mt-3 space-y-3 border-t border-zinc-100 pt-3"
              onSuccess={() => router.refresh()}
            >
              <input type="hidden" name="departmentId" value={departmentId} />
              <input type="hidden" name="cycleId" value={selectedChild.cycleId} />
              <CycleEditorFields
                key={`phase-fields-${childRevision(selectedChild)}`}
                idPrefix={`rhythm-edit-${selectedChild.stableKey}`}
                showMeal={showMeal}
                compactCreate
                catalog={{
                  locations: catalog.locations,
                  roomTypes: catalog.roomTypes,
                }}
                parentOptions={roots.map((root) => ({
                  stableKey: root.stableKey,
                  label: root.label,
                  displayPath: root.label,
                }))}
                defaults={{
                  label: selectedChild.label,
                  startLocal: selectedChild.startLocal,
                  endLocal: selectedChild.endLocal,
                  applicableDaysOfWeek: selectedChild.applicableDaysOfWeek,
                  effectiveFrom: selectedChild.effectiveFrom ?? nextDayKey,
                  effectiveTo: selectedChild.effectiveTo,
                  description: selectedChild.description,
                  overnight: selectedChild.overnight,
                  cycleType: selectedChild.cycleType,
                  locationMode: selectedChild.locationMode,
                  unitIds: selectedChild.unitIds,
                  spaceIds: selectedChild.spaceIds,
                  parentStableKey: selectedChild.parentStableKey,
                  locationInheritFromParent: selectedChild.locationInheritFromParent,
                  mealType: showMeal ? selectedChild.mealType : null,
                  expectedMilestones: selectedChild.expectedMilestones,
                  milestoneTimes: selectedChild.milestoneTimes,
                }}
              />
              <Button type="submit" size="compact">
                Save phase
              </Button>
            </DepartmentAdminActionForm>
          ) : null}
          {selectedChild && selectedChild.nodeKind === "KEY_TIME" ? (
            <div className="mt-3" data-testid="operating-rhythm-key-point">
              <KeyPointLocations
                key={`key-point-${selectedChild.cycleId}-${selectedGroup?.group.id ?? selectedGroup?.index ?? "none"}-${selectedGroup?.group.dueLocal ?? ""}`}
                rootLabel={selectedRoot.label}
                child={selectedChild}
                departmentId={departmentId}
                catalog={catalog}
                canManage={canManage}
                nextDayKey={nextDayKey}
                open={editingKeyPointId === selectedChild.cycleId}
                onToggle={() =>
                  setEditingKeyPointId((current) =>
                    current === selectedChild.cycleId ? null : selectedChild.cycleId,
                  )
                }
                onSaved={() => {
                  setEditingKeyPointId(null);
                  router.refresh();
                }}
              />
            </div>
          ) : null}
          {selectedChild &&
          selectedChild.nodeKind === "PERIOD" &&
          canManage &&
          selectedChild.status === "DRAFT" &&
          selectedChild.cycleType === "SERVICE" &&
          !selectedChild.mealType ? (
            <ServicePhaseMeal
              key={`meal-${childRevision(selectedChild)}`}
              child={selectedChild}
              departmentId={departmentId}
              suggestedMeal={selectedRoot.mealType}
              nextDayKey={nextDayKey}
            />
          ) : null}
        </div>
      ) : null}

      {canPublish && draftCount > 0 ? (
        <DepartmentAdminActionForm
          action={makeOperatingRhythmLiveAction}
          className="space-y-2 border-t border-zinc-100 pt-3"
        >
          <input type="hidden" name="departmentId" value={departmentId} />
          <p className="text-xs text-zinc-600">
            Make operating rhythm live so Run can use these periods. If a live rhythm already
            exists, changes take effect tomorrow.
          </p>
          {allowImmediateTesting ? (
            <label className="flex items-center gap-2 text-xs text-zinc-600">
              <input type="checkbox" name="activationMode" value="immediate" />
              <input type="hidden" name="confirmImmediate" value="1" />
              Make live today (testing)
            </label>
          ) : null}
          <Button type="submit" data-testid="make-operating-rhythm-live">
            Make operating rhythm live
          </Button>
        </DepartmentAdminActionForm>
      ) : null}
    </section>
  );
}

function draftRevision(root: OperatingRhythmRootView): string {
  return JSON.stringify({
    id: root.draftCycleId,
    label: root.label,
    type: root.draftCycleType,
    effectiveFrom: root.draftEffectiveFrom,
    start: root.draftStartLocal,
    end: root.draftEndLocal,
    days: root.draftDays,
    spaces: root.draftSpaceIds,
    units: root.draftUnitIds,
    meal: root.mealType,
    milestones: root.draftExpectedMilestones,
    times: root.draftMilestoneTimes,
    description: root.draftDescription,
    overnight: root.draftOvernight,
    locationMode: root.draftLocationMode,
    effectiveTo: root.draftEffectiveTo,
  });
}

function childRevision(child: OperatingRhythmChildView): string {
  return JSON.stringify({
    id: child.cycleId,
    label: child.label,
    parentStableKey: child.parentStableKey,
    inherit: child.locationInheritFromParent,
    locationMode: child.locationMode,
    effectiveFrom: child.effectiveFrom,
    effectiveTo: child.effectiveTo,
    start: child.startLocal,
    end: child.endLocal,
    days: child.applicableDaysOfWeek,
    spaces: child.spaceIds,
    units: child.unitIds,
    meal: child.mealType,
    milestones: child.expectedMilestones,
    times: child.milestoneTimes,
    description: child.description,
    overnight: child.overnight,
    type: child.cycleType,
    groups: child.keyTimeGroups,
  });
}

function roomNames(catalog: CycleBuilderCatalog, spaceIds: readonly string[]): string {
  return spaceIds
    .map((spaceId) => catalog.locations.find((location) => location.id === spaceId)?.name ?? "Saved location")
    .join(", ");
}

function dayInputs(
  roots: readonly OperatingRhythmRootView[],
  canManage: boolean,
  catalog: CycleBuilderCatalog,
): DayColumnInput[] {
  const inputs: DayColumnInput[] = [];
  for (const root of roots) {
    if (!root.windowStartLocal || !root.windowEndLocal) continue;
    const id = rootColumnId(root);
    inputs.push({
      id,
      parentId: null,
      kind: "cycle",
      label: root.label,
      startLocal: root.windowStartLocal,
      endLocal: root.windowEndLocal,
      overnight: root.windowOvernight,
      days: root.daysOfWeek,
      editable: Boolean(canManage && root.draftCycleId),
      attention: false,
      mealType: root.mealType,
    });
    for (const child of root.children) {
      if (child.nodeKind === "PERIOD" && child.startLocal && child.endLocal) {
        inputs.push({
          id: child.cycleId,
          parentId: id,
          kind: "phase",
          label: child.label,
          startLocal: child.startLocal,
          endLocal: child.endLocal,
          overnight: child.overnight,
          days: child.applicableDaysOfWeek,
          editable: canManage && child.status === "DRAFT",
          attention: false,
          mealType: child.mealType ?? root.mealType,
        });
      }
      if (child.nodeKind === "KEY_TIME") {
        child.keyTimeGroups.forEach((group, index) => {
          if (!group.dueLocal) return;
          const sameTime = child.keyTimeGroups.filter((other) => other.dueLocal === group.dueLocal);
          const rooms =
            child.keyPointGrain === "LOCATION"
              ? group.spaceIds.length === 0
                ? "No locations yet"
                : sameTime.length > 1
                  ? roomNames(catalog, group.spaceIds)
                  : `${group.spaceIds.length} location${group.spaceIds.length === 1 ? "" : "s"}`
              : null;
          inputs.push({
            id: keyPointColumnId(child, group, index),
            parentId: id,
            kind: "keypoint",
            label: child.label,
            startLocal: group.dueLocal,
            endLocal: null,
            overnight: false,
            days: child.applicableDaysOfWeek,
            editable: canManage && child.status === "DRAFT",
            attention: child.keyPointGrain === "LOCATION" && group.spaceIds.length === 0,
            groupIndex: index,
            mealType: child.mealType ?? root.mealType,
            detail: rooms,
          });
        });
      }
    }
  }
  return inputs;
}

function locationName(catalog: CycleBuilderCatalog, spaceId: string): string {
  return catalog.locations.find((location) => location.id === spaceId)?.name ?? "Saved location";
}

function ServicePhaseMeal({
  child,
  departmentId,
  suggestedMeal,
  nextDayKey,
}: {
  child: OperatingRhythmChildView;
  departmentId: string;
  suggestedMeal: string | null;
  nextDayKey: string;
}) {
  return (
    <DepartmentAdminActionForm action={updateCycleDraftAction} className="mt-2 space-y-2">
      <input type="hidden" name="departmentId" value={departmentId} />
      <input type="hidden" name="cycleId" value={child.cycleId} />
      <input type="hidden" name="label" value={child.label} />
      <input type="hidden" name="description" value={child.description ?? ""} />
      <input type="hidden" name="cycleType" value="SERVICE" />
      <input type="hidden" name="nodeKind" value="PERIOD" />
      <input type="hidden" name="startLocal" value={child.startLocal ?? ""} />
      <input type="hidden" name="endLocal" value={child.endLocal ?? ""} />
      <input
        type="hidden"
        name="applicableDaysOfWeek"
        value={child.applicableDaysOfWeek.join(",")}
      />
      <input type="hidden" name="effectiveFrom" value={child.effectiveFrom ?? nextDayKey} />
      <input type="hidden" name="parentStableKey" value={child.parentStableKey ?? ""} />
      <input type="hidden" name="locationMode" value={child.locationMode} />
      <input type="hidden" name="unitIds" value={child.unitIds.join(",")} />
      <input type="hidden" name="spaceIds" value={child.spaceIds.join(",")} />
      <input type="hidden" name="overnight" value={String(child.overnight)} />
      <input type="hidden" name="effectiveTo" value={child.effectiveTo ?? ""} />
      <input
        type="hidden"
        name="locationInheritFromParent"
        value={child.locationInheritFromParent ? "true" : "false"}
      />
      <input type="hidden" name="expectedMilestones" value={child.expectedMilestones.join(",")} />
      <input
        type="hidden"
        name="serviceStartTimes"
        value={JSON.stringify(
          child.milestoneTimes.map((time) => ({
            unitId: time.unitId,
            milestone: time.milestone,
            configuredTime: time.configuredTime,
          })),
        )}
      />
      <label className="block text-xs font-medium text-zinc-700">
        Meal
        <select
          name="mealType"
          defaultValue={suggestedMeal ?? ""}
          className="mt-1 block rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm"
          data-testid="service-phase-meal"
          required
        >
          <option value="" disabled>
            Choose a meal
          </option>
          <option value="BREAKFAST">Breakfast</option>
          <option value="LUNCH">Lunch</option>
          <option value="DINNER">Dinner</option>
        </select>
      </label>
      <p className="text-[11px] text-zinc-500">
        Choose the meal before publishing this Service phase.
      </p>
      <Button type="submit" size="compact" data-testid="save-service-phase-meal">
        Save meal
      </Button>
    </DepartmentAdminActionForm>
  );
}

function KeyPointLocations({
  rootLabel,
  child,
  departmentId,
  catalog,
  canManage,
  nextDayKey,
  open,
  onToggle,
  onSaved,
}: {
  rootLabel: string;
  child: OperatingRhythmChildView;
  departmentId: string;
  catalog: CycleBuilderCatalog;
  canManage: boolean;
  nextDayKey: string;
  open: boolean;
  onToggle: () => void;
  onSaved: () => void;
}) {
  const groupSignature = JSON.stringify(child.keyTimeGroups);
  const [groups, setGroups] = useState(child.keyTimeGroups);
  const [seenSignature, setSeenSignature] = useState(groupSignature);
  if (seenSignature !== groupSignature) {
    setSeenSignature(groupSignature);
    setGroups(child.keyTimeGroups);
  }
  const editable = canManage && child.status === "DRAFT";
  const shown = open ? groups : child.keyTimeGroups;
  const locationScoped = child.keyPointGrain === "LOCATION";
  const missingRooms = locationScoped && shown.some((group) => group.spaceIds.length === 0);

  return (
    <div className="rounded-md bg-zinc-50 px-2 py-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium text-zinc-800">
            {rootLabel} → {child.label}
          </p>
          {shown.length === 0 ? (
            <p className="text-zinc-500">No due-time group yet.</p>
          ) : (
            <ul className="mt-1 space-y-0.5" data-testid="key-point-location-summary">
              {shown.map((group) => (
                <li key={`${child.stableKey}-${group.dueLocal}`}>
                  {formatCycleClock(group.dueLocal) || group.dueLocal || "Due time"}
                  {locationScoped ? (
                    group.spaceIds.length === 0
                      ? " · No locations yet"
                      : ` · ${group.spaceIds.map((spaceId) => locationName(catalog, spaceId)).join(", ")}`
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {editable && missingRooms ? (
            <p className="mt-1 text-amber-800">
              Review cannot schedule this Key Point until each due-time group has a location.
            </p>
          ) : null}
        </div>
        {editable ? (
          <Button
            type="button"
            variant="secondary"
            size="compact"
            onClick={() => {
              setGroups(child.keyTimeGroups);
              onToggle();
            }}
            data-testid="edit-key-point-locations"
          >
            {open ? "Close editor" : locationScoped ? "Edit locations" : "Edit time"}
          </Button>
        ) : null}
      </div>
      {open && editable ? (
        <DepartmentAdminActionForm
          action={updateCycleDraftAction}
          className="mt-2 space-y-2"
          onSuccess={onSaved}
        >
          <input type="hidden" name="departmentId" value={departmentId} />
          <input type="hidden" name="cycleId" value={child.cycleId} />
          <input type="hidden" name="label" value={child.label} />
          <input type="hidden" name="description" value={child.description ?? ""} />
          <input type="hidden" name="cycleType" value={child.cycleType} />
          <input type="hidden" name="nodeKind" value="KEY_TIME" />
          <input
            type="hidden"
            name="applicableDaysOfWeek"
            value={child.applicableDaysOfWeek.join(",")}
          />
          <input type="hidden" name="effectiveFrom" value={child.effectiveFrom ?? nextDayKey} />
          <input type="hidden" name="effectiveTo" value={child.effectiveTo ?? ""} />
          <input type="hidden" name="parentStableKey" value={child.parentStableKey ?? ""} />
          <input type="hidden" name="locationMode" value={child.locationMode} />
          <input type="hidden" name="unitIds" value={child.unitIds.join(",")} />
          <input type="hidden" name="spaceIds" value={child.spaceIds.join(",")} />
          <input type="hidden" name="overnight" value={child.overnight ? "true" : "false"} />
          <input
            type="hidden"
            name="locationInheritFromParent"
            value={child.locationInheritFromParent ? "true" : "false"}
          />
          <input type="hidden" name="expectedMilestones" value={child.expectedMilestones.join(",")} />
          {child.mealType ? <input type="hidden" name="mealType" value={child.mealType} /> : <input type="hidden" name="mealType" value="" />}
          <KeyTimeGroupsEditor
            locations={catalog.locations}
            groups={groups}
            onChange={setGroups}
            roomTypes={catalog.roomTypes}
            locationScoped={locationScoped}
          />
          <Button type="submit" size="compact" data-testid="save-key-point-locations">
            {locationScoped ? "Save locations" : "Save time"}
          </Button>
        </DepartmentAdminActionForm>
      ) : null}
    </div>
  );
}
