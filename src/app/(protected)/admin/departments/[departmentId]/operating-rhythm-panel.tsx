"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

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
  const draftCount = roots.filter((root) => root.draftCycleId).length;
  const showStarter = Boolean(canManage && starter && starterWouldCreate > 0);
  const inputs = dayInputs(roots, canManage);
  const selectedRoot =
    roots.find((root) => rootColumnId(root) === selectedId) ??
    roots.find((root) =>
      root.children.some(
        (child) => child.cycleId === selectedId || selectedId?.startsWith(`${child.cycleId}:`),
      ),
    ) ??
    null;
  const selectedChild =
    selectedRoot?.children.find(
      (child) => child.cycleId === selectedId || selectedId?.startsWith(`${child.cycleId}:`),
    ) ?? null;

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
      fillPeriodForm(form, {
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
        overnight: draggedPastMidnight(segment),
        inherit: false,
        mealType: root.mealType,
        expectedMilestones: root.draftExpectedMilestones,
        milestoneTimes: root.draftMilestoneTimes,
      });
    } else if (segment.kind === "phase") {
      const child = roots.flatMap((root) => root.children).find((item) => item.cycleId === segment.id);
      if (!child || child.status !== "DRAFT") {
        return { ok: false, message: "This phase is live. Create a draft before moving it." };
      }
      fillPeriodForm(form, {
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
        overnight: draggedPastMidnight(segment),
        inherit: child.locationInheritFromParent,
        mealType: child.mealType,
        expectedMilestones: child.expectedMilestones,
        milestoneTimes: child.milestoneTimes,
      });
    } else {
      const child = roots
        .flatMap((root) => root.children)
        .find((item) => segment.id.startsWith(`${item.cycleId}:`));
      if (!child || child.status !== "DRAFT" || segment.groupIndex == null) {
        return { ok: false, message: "This key point is live. Create a draft before moving it." };
      }
      const groups = child.keyTimeGroups.map((group, index) =>
        index === segment.groupIndex ? { ...group, dueLocal: startLocal } : group,
      );
      form.set("cycleId", child.cycleId);
      form.set("label", child.label);
      form.set("description", child.description ?? "");
      form.set("cycleType", child.cycleType);
      form.set("nodeKind", "KEY_TIME");
      form.set("applicableDaysOfWeek", child.applicableDaysOfWeek.join(","));
      form.set("effectiveFrom", child.effectiveFrom ?? nextDayKey);
      form.set("effectiveTo", child.effectiveTo ?? "");
      form.set("parentStableKey", child.parentStableKey ?? "");
      form.set("locationMode", "EXPLICIT_UNITS");
      form.set("locationInheritFromParent", child.locationInheritFromParent ? "true" : "false");
      form.set("overnight", "false");
      form.set("keyTimeGroups", JSON.stringify(groups));
    }
    const result = await updateCycleDraftAction(form);
    if (result.ok) router.refresh();
    return {
      ok: result.ok,
      message: result.ok ? (result.message ?? "Draft times saved.") : result.message,
    };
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
          selectedId={selectedId}
          onSelect={setSelectedId}
          onCommit={commitTime}
        />
      ) : null}

      {selectedRoot ? (
        <div className="rounded-md border border-zinc-200 px-3 py-2.5">
          <p className="text-sm font-semibold text-zinc-900">
            {selectedChild ? `${selectedRoot.label} → ${selectedChild.label}` : selectedRoot.label}
          </p>
          {selectedRoot.liveWindow ? (
            <p className="text-xs text-zinc-600" data-testid="rhythm-live">
              Live {selectedRoot.liveWindow}
            </p>
          ) : (
            <p className="text-xs text-zinc-500">Draft — not used in Run</p>
          )}
          {selectedRoot.draftWindow && selectedRoot.liveWindow ? (
            <p className="text-xs text-amber-800" data-testid="rhythm-draft-changes">
              Draft changes {selectedRoot.draftWindow}
            </p>
          ) : null}
          {selectedRoot.scheduledEffectiveFrom ? (
            <p className="text-xs text-zinc-500">Scheduled for {selectedRoot.scheduledEffectiveFrom}</p>
          ) : null}
          {selectedId === rootColumnId(selectedRoot) && selectedRoot.draftCycleId ? (
            <DepartmentAdminActionForm
              action={updateCycleDraftAction}
              className="mt-3 space-y-3 border-t border-zinc-100 pt-3"
              onSuccess={() => router.refresh()}
            >
              <input type="hidden" name="departmentId" value={departmentId} />
              <input type="hidden" name="cycleId" value={selectedRoot.draftCycleId} />
              <CycleEditorFields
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
                }}
              />
              <Button type="submit" size="compact">
                Save period
              </Button>
            </DepartmentAdminActionForm>
          ) : null}
          {selectedChild && selectedChild.nodeKind === "KEY_TIME" ? (
            <div className="mt-3" data-testid="operating-rhythm-key-point">
              <KeyPointLocations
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

function rootColumnId(root: OperatingRhythmRootView): string {
  return root.draftCycleId ?? `live:${root.stableKey}`;
}

function dayInputs(roots: readonly OperatingRhythmRootView[], canManage: boolean): DayColumnInput[] {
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
        });
      }
      if (child.nodeKind === "KEY_TIME") {
        child.keyTimeGroups.forEach((group, index) => {
          if (!group.dueLocal) return;
          inputs.push({
            id: `${child.cycleId}:${index}`,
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
          });
        });
      }
    }
  }
  return inputs;
}

function fillPeriodForm(
  form: FormData,
  input: {
    cycleId: string;
    label: string;
    description: string | null;
    cycleType: string;
    startLocal: string;
    endLocal: string;
    days: readonly number[];
    effectiveFrom: string;
    effectiveTo: string | null;
    parentStableKey: string | null;
    locationMode: string;
    unitIds: readonly string[];
    spaceIds: readonly string[];
    overnight: boolean;
    inherit: boolean;
    mealType: string | null;
    expectedMilestones: readonly string[];
    milestoneTimes: ReadonlyArray<{ unitId: string; configuredTime: string }>;
  },
) {
  form.set("cycleId", input.cycleId);
  form.set("label", input.label);
  form.set("description", input.description ?? "");
  form.set("cycleType", input.cycleType);
  form.set("nodeKind", "PERIOD");
  form.set("startLocal", input.startLocal);
  form.set("endLocal", input.endLocal);
  form.set("applicableDaysOfWeek", input.days.join(","));
  form.set("effectiveFrom", input.effectiveFrom);
  form.set("effectiveTo", input.effectiveTo ?? "");
  form.set("parentStableKey", input.parentStableKey ?? "");
  form.set("locationMode", input.locationMode);
  form.set("unitIds", input.unitIds.join(","));
  form.set("spaceIds", input.spaceIds.join(","));
  form.set("overnight", String(input.overnight));
  form.set("locationInheritFromParent", input.inherit ? "true" : "false");
  form.set("expectedMilestones", input.expectedMilestones.join(","));
  form.set(
    "serviceStartTimes",
    JSON.stringify(
      input.milestoneTimes.map((time) => ({
        unitId: time.unitId,
        configuredTime: time.configuredTime,
      })),
    ),
  );
  if (input.mealType) form.set("mealType", input.mealType);
}

function draggedPastMidnight(segment: PlacedDaySegment): boolean {
  if (segment.endMinute == null) return false;
  return segment.endMinute >= 24 * 60;
}

function locationName(catalog: CycleBuilderCatalog, spaceId: string): string {
  return catalog.locations.find((location) => location.id === spaceId)?.name ?? "Saved location";
}

function mealLabel(mealType: string): string {
  if (mealType === "BREAKFAST") return "Breakfast";
  if (mealType === "LUNCH") return "Lunch";
  if (mealType === "DINNER") return "Dinner";
  return mealType;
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
  const [groups, setGroups] = useState(child.keyTimeGroups);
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
          <input type="hidden" name="parentStableKey" value={child.parentStableKey ?? ""} />
          <input type="hidden" name="locationMode" value="EXPLICIT_UNITS" />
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
