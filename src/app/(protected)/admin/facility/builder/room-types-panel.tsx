"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/design-system/Button";
import { EmptyState } from "@/components/design-system/EmptyState";
import { Select, TextInput } from "@/components/design-system/Field";
import { Drawer } from "@/components/drawer";
import { FACILITY_BASE_TYPES } from "@/lib/facility-builder/facility-base-types";
import type { FacilityRoomTypeView } from "@/lib/facility-builder/load-facility-hierarchy";
import {
  archiveFacilityRoomTypeAction,
  createFacilityRoomTypeAction,
  setFacilityRoomTypeDepartmentDefaultsAction,
  updateFacilityRoomTypeAction,
} from "./actions";

type DepartmentOption = { id: string; key: string; name: string };

type Props = {
  roomTypes: FacilityRoomTypeView[];
  departments: DepartmentOption[];
};

/**
 * Facility Room Type catalog — reusable room classifications for Structure,
 * plus optional department defaults for Rooms of each type.
 */
export function RoomTypesPanel({ roomTypes, departments }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  /** Optimistic default dept ids while a Room Type drawer save is in flight. */
  const [draftDefaultDepartmentIds, setDraftDefaultDepartmentIds] = useState<string[] | null>(
    null,
  );
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const activeTypes = roomTypes.filter((row) => row.isActive);
  const editing = editingId ? activeTypes.find((r) => r.id === editingId) ?? null : null;
  const editingDefaultIds =
    draftDefaultDepartmentIds ?? editing?.defaultDepartments.map((dept) => dept.id) ?? [];

  function openEditor(id: string) {
    setDraftDefaultDepartmentIds(null);
    setEditingId(id);
  }

  function closeEditor() {
    setDraftDefaultDepartmentIds(null);
    setEditingId(null);
  }

  function refreshAfter(action: () => Promise<void>) {
    setError(null);
    startTransition(async () => {
      try {
        await action();
        setMessage(null);
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Something went wrong.");
      }
    });
  }

  function toggleDefaultDepartment(departmentId: string, checked: boolean) {
    if (!editing) return;
    const selected = new Set(editingDefaultIds);
    if (checked) selected.add(departmentId);
    else selected.delete(departmentId);
    const departmentIds = [...selected];
    setDraftDefaultDepartmentIds(departmentIds);

    startTransition(async () => {
      try {
        setError(null);
        const result = await setFacilityRoomTypeDepartmentDefaultsAction({
          facilityRoomTypeId: editing.id,
          departmentIds,
        });
        setMessage({
          tone: "success",
          text:
            result.roomCount === 0
              ? "Department defaults saved. New rooms of this type will get these assignments."
              : `Department defaults saved and applied to ${result.roomCount} room${result.roomCount === 1 ? "" : "s"}.`,
        });
        router.refresh();
      } catch (err) {
        setDraftDefaultDepartmentIds(null);
        setError(err instanceof Error ? err.message : "Could not update department defaults.");
      }
    });
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4" data-testid="facility-room-types-panel">
      {message ? (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            message.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          {message.text}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          {error}
        </div>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-zinc-900">Room Types</h2>
          <p className="mt-0.5 text-sm text-zinc-600">
            Physical classifications for Rooms in this facility. Assign departments here to
            auto-assign every current and future Room of that type. A single Room can still
            uncheck a department in Structure. A Room Type does not automatically create Logs,
            milestones, Coverage, cleaning, or maintenance.
          </p>
        </div>
        <Button type="button" onClick={() => setCreateOpen(true)} data-testid="create-room-type-open">
          + Add Room Type
        </Button>
      </div>

      {activeTypes.length === 0 ? (
        <EmptyState
          title="No Room Types yet"
          description="Add physical categories such as Servery or Kitchen, then assign them to Rooms in Structure. Optionally check departments so every Room of that type is assigned automatically."
          action={
            <Button type="button" onClick={() => setCreateOpen(true)}>
              Add Room Type
            </Button>
          }
        />
      ) : (
        <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white" role="list">
          {activeTypes.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              data-testid="facility-room-type-row"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-900">{row.displayName}</p>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Base type: {row.baseTypeLabel}
                  {" · "}
                  {row.roomCount} {row.roomCount === 1 ? "Room" : "Rooms"}
                </p>
                {row.description ? (
                  <p className="mt-1 text-xs text-zinc-600">{row.description}</p>
                ) : null}
                <p className="mt-1 text-xs text-zinc-600" data-testid="facility-room-type-defaults">
                  {row.defaultDepartments.length === 0
                    ? "No department defaults"
                    : `Auto-assign: ${row.defaultDepartments.map((dept) => dept.name).join(", ")}`}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="compact"
                  onClick={() => openEditor(row.id)}
                >
                  Edit
                </Button>
                <form
                  action={async (formData) => {
                    setError(null);
                    const label = row.displayName;
                    const confirmText =
                      row.roomCount > 0
                        ? `"${label}" is used by ${row.roomCount} room(s). It will be archived, not deleted. Continue?`
                        : `Delete "${label}"? This cannot be undone.`;
                    if (!window.confirm(confirmText)) return;

                    startTransition(async () => {
                      try {
                        const result = await archiveFacilityRoomTypeAction(formData);
                        if (result.action === "archived") {
                          setMessage({
                            tone: "success",
                            text: `"${label}" was archived because ${result.roomCount} room(s) still use it.`,
                          });
                        } else if (result.action === "deleted") {
                          setMessage({
                            tone: "success",
                            text: `"${label}" was deleted.`,
                          });
                        } else if (result.action === "blocked") {
                          setMessage({
                            tone: "error",
                            text: `"${label}" could not be archived or deleted.`,
                          });
                        }
                        closeEditor();
                        router.refresh();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Archive/delete failed.");
                      }
                    });
                  }}
                >
                  <input type="hidden" name="id" value={row.id} />
                  <Button type="submit" variant="ghost" size="compact" disabled={isPending}>
                    {row.roomCount > 0 ? "Archive" : "Delete"}
                  </Button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Drawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add Room Type"
        size="md"
        data-testid="create-room-type-drawer"
      >
        <form
          className="space-y-3"
          action={async (formData) => {
            refreshAfter(async () => {
              await createFacilityRoomTypeAction(formData);
              setCreateOpen(false);
            });
          }}
        >
          <TextInput
            name="displayName"
            label="Name"
            required
            maxLength={80}
            placeholder="e.g. Servery, Kitchen, Office"
            data-testid="create-room-type-name"
          />
          <Select
            name="baseTypeKey"
            label="Base type"
            required
            defaultValue="guest_room"
            data-testid="create-room-type-base"
          >
            {FACILITY_BASE_TYPES.map((base) => (
              <option key={base.key} value={base.key}>
                {base.label}
              </option>
            ))}
          </Select>
          <TextInput
            name="description"
            label="Description"
            helper="Optional"
            maxLength={500}
            placeholder="Physical description (not operational rules)"
          />
          <Button type="submit" disabled={isPending} data-testid="create-room-type-submit">
            Add Room Type
          </Button>
        </form>
      </Drawer>

      <Drawer
        open={Boolean(editing)}
        onClose={closeEditor}
        title={editing ? `Edit ${editing.displayName}` : "Edit Room Type"}
        size="md"
        data-testid="edit-room-type-drawer"
      >
        {editing ? (
          <div className="space-y-6">
            <form
              className="space-y-3"
              action={async (formData) => {
                refreshAfter(async () => {
                  await updateFacilityRoomTypeAction(formData);
                  closeEditor();
                });
              }}
            >
              <input type="hidden" name="id" value={editing.id} />
              <TextInput
                name="displayName"
                label="Name"
                required
                maxLength={80}
                defaultValue={editing.displayName}
              />
              <Select
                name="baseTypeKey"
                label="Base type"
                required
                defaultValue={editing.baseTypeKey}
              >
                {FACILITY_BASE_TYPES.map((base) => (
                  <option key={base.key} value={base.key}>
                    {base.label}
                  </option>
                ))}
              </Select>
              <TextInput
                name="description"
                label="Description"
                helper="Optional"
                maxLength={500}
                defaultValue={editing.description ?? ""}
              />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={isPending}>
                  Save
                </Button>
                <Button type="button" variant="secondary" onClick={closeEditor}>
                  Cancel
                </Button>
              </div>
            </form>

            <section
              className="space-y-3 border-t border-zinc-200 pt-4"
              data-testid="room-type-department-defaults"
            >
              <div>
                <h3 className="text-sm font-semibold text-zinc-900">Auto-assign departments</h3>
                <p className="mt-1 text-xs text-zinc-600">
                  Checked departments are assigned to every current Room of this type and to
                  Rooms created later. To leave one Room out, open that Room in Structure and
                  uncheck the department there.
                </p>
              </div>
              {departments.length === 0 ? (
                <p className="text-sm text-zinc-500">No departments are available in this facility.</p>
              ) : (
                <ul className="space-y-2" role="list">
                  {departments.map((dept) => {
                    const checked = editingDefaultIds.includes(dept.id);
                    return (
                      <li key={dept.id}>
                        <label className="flex cursor-pointer items-center gap-2 text-sm text-zinc-800">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-400"
                            checked={checked}
                            disabled={isPending}
                            data-testid={`room-type-default-dept-${dept.key}`}
                            onChange={(event) =>
                              toggleDefaultDepartment(dept.id, event.target.checked)
                            }
                          />
                          <span>{dept.name}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
