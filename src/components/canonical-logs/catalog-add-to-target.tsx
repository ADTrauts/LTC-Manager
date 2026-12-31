"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { assignCanonicalLogToTargetsAction } from "@/app/(protected)/build/logs/actions";
import {
  CATALOG_UNASSIGN_NOTICE,
  catalogAssignmentReview,
  computeCatalogAssignDiff,
  type CatalogAssignKind,
  type CatalogAssignTargetRow,
  type CatalogAssignView,
} from "@/lib/canonical-logs/catalog-assign-model";

type Props = {
  view: CatalogAssignView;
};

const KIND_ORDER: CatalogAssignKind[] = [
  "SPACE",
  "ASSET",
  "UNIT",
  "DEPARTMENT",
];

export function CatalogAddToTarget({ view }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<CatalogAssignKind>("SPACE");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => initialSelected(view));
  const [review, setReview] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const launch = useRef<HTMLButtonElement>(null);
  const [initial, setInitial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const opener = launch.current;
    const modal = dialog.current;
    if (!open || !modal) return;
    modal.showModal();
    return () => {
      modal.close();
      opener?.focus();
    };
  }, [open]);
  useEffect(() => {
    if (open) title.current?.focus();
  }, [open, review]);

  const liveAssignments = useMemo(
    () =>
      view.categories.flatMap((c) =>
        c.targets
          .filter((t) => t.assigned && t.attachmentId)
          .map((t) => ({ key: t.key, attachmentId: t.attachmentId! })),
      ),
    [view],
  );

  const category = view.categories.find((c) => c.kind === kind) ?? view.categories[0] ??
    { kind: "SPACE" as const, label: "Rooms", targets: [] };
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = q
      ? category.targets.filter((t) =>
          `${t.label} ${t.groupLabel ?? ""} ${t.departmentName ?? ""}`.toLowerCase().includes(q),
        )
      : category.targets;
    return [...rows].sort((a, b) => {
      if (a.suggested !== b.suggested) return a.suggested ? -1 : 1;
      if (a.assigned !== b.assigned) return a.assigned ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
  }, [category.targets, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, CatalogAssignTargetRow[]>();
    for (const row of filtered) {
      const group = row.groupLabel ?? "";
      const list = map.get(group) ?? [];
      list.push(row);
      map.set(group, list);
    }
    return [...map.entries()];
  }, [filtered]);

  const diff = computeCatalogAssignDiff({
    selectedKeys: [...selected],
    liveAssignments,
  });

  const proposed = catalogAssignmentReview(view, diff);
  const stale = open && (initial !== JSON.stringify(view) || (review !== null && review !== proposed));
  const addKeys = new Set(diff.addKeys);
  const removed = new Set(diff.remove.map((item) => item.key));
  const changed = view.categories.flatMap((c) => c.targets
    .filter((t) => addKeys.has(t.key) || removed.has(t.key))
    .map((row) => ({ row, type: c.kind === "ASSET" ? "Equipment" : c.label })));

  function toggle(row: CatalogAssignTargetRow) {
    if (row.disabled && !row.assigned) return;
    setError(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(row.key)) next.delete(row.key);
      else next.add(row.key);
      return next;
    });
  }

  function selectSuggested() {
    setError(null);
    setSelected((prev) => {
      const next = new Set(prev);
      for (const row of filtered) {
        if (row.suggested && !row.disabled) next.add(row.key);
      }
      return next;
    });
  }

  function save() {
    if (pending || stale || !changed.length) return;
    setError(null);
    if (review === null) {
      setReview(proposed);
      return;
    }
    startTransition(async () => {
      try {
        const result = await assignCanonicalLogToTargetsAction({
          catalogStableKey: view.catalogStableKey, selectedKeys: [...selected], expectedReview: review,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setNotice(result.message);
        setOpen(false);
        router.refresh();
      } catch {
        setError("Save could not be confirmed. Reload assignments before trying again.");
      }
    });
  }

  return (
    <section id="add-to" className="records-ui space-y-2" data-testid="catalog-add-to-form">
      {notice ? (
        <p
          className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-800"
          role="status"
          data-testid="catalog-assign-notice"
        >
          {notice}
        </p>
      ) : null}
      <div className="records-panel space-y-3 p-5">
        <p className="records-kicker">Facility setup</p>
        <h2 className="text-lg font-semibold">Assign to a target</h2>
        <p className="text-sm">Choose individual rooms, equipment, units or departments. Each has its own schedule.</p>
        <p className="text-sm font-medium">{liveAssignments.length} currently assigned</p>
        <button type="button" ref={launch} disabled={pending || !view.categories.length}
          onClick={() => {
            setInitial(JSON.stringify(view));
            setSelected(initialSelected(view));
            setReview(null);
            setSearch("");
            setKind(view.categories[0]?.kind ?? "SPACE");
            setNotice(null);
            setError(null);
            setOpen(true);
          }}
          className="records-primary" data-testid="open-catalog-assign">
          Choose targets
        </button>
      </div>
      {open ? (
        <dialog ref={dialog}
          className="fixed inset-0 m-auto max-h-[94dvh] w-[min(54rem,94vw)] overflow-y-auto rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/45"
          onCancel={(event) => { event.preventDefault(); if (!pending) setOpen(false); }}
          aria-labelledby="catalog-assign-title" data-testid="catalog-assign-dialog">
          <div className="flex h-[min(42rem,93dvh)] min-h-[24rem] flex-col">
            <header className="border-b border-slate-200 px-4 py-3 sm:px-6">
              <p className="records-kicker">{review === null ? "1 / Choose targets" : "2 / Review changes"}</p>
              <h2 ref={title} tabIndex={-1} id="catalog-assign-title"
                className="mt-1 text-lg font-semibold outline-none">{view.catalogName}</h2>
              <p className="records-muted text-sm">Suggested schedule · {view.recommendedCadenceLabel}</p>
            </header>
            {stale ? (
              <p className="flex-1 p-5 text-sm" role="alert">Assignments changed. Close and reopen to check the latest selection.</p>
            ) : review !== null ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6">
                {diff.addKeys.length ? (
                  <p className="mb-2 rounded-lg bg-slate-50 p-3 text-sm">
                    New assignments · {view.effectiveLabel}
                  </p>
                ) : null}
                {diff.remove.length ? (
                  <p className="mb-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950" data-testid="catalog-unassign-copy">
                    {CATALOG_UNASSIGN_NOTICE}
                  </p>
                ) : null}
                <ul className="divide-y divide-slate-200">
                  {changed.map(({ row, type }) => (
                    <li key={row.key} className="grid grid-cols-[4rem_1fr] items-baseline gap-3 py-3 text-sm">
                      <strong className={removed.has(row.key) ? "text-red-800" : "text-teal-800"}>
                        {removed.has(row.key) ? "Remove" : "Add"}
                      </strong>
                      <div className="min-w-0 break-words">
                        <p className="font-semibold">{row.label}</p>
                        <p className="records-muted">{[type, row.groupLabel, row.departmentName].filter(Boolean).join(" · ")}</p>
                        {addKeys.has(row.key) ? <p>{row.proposedTiming || view.timingSummary}</p> : null}
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="records-muted mt-2 text-sm">Other targets keep their existing assignments.</p>
              </div>
            ) : (
            <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] sm:grid-cols-[11rem_minmax(0,1fr)] sm:grid-rows-1">
              <nav className="flex gap-1 overflow-auto border-b border-slate-200 bg-slate-50 p-2 sm:flex-col sm:border-b-0 sm:border-r"
                aria-label="Target type">
                {KIND_ORDER.filter((item) => view.categories.some((c) => c.kind === item)).map((item) => {
                  const cat = view.categories.find((c) => c.kind === item)!;
                  const assignedCount = cat.targets.filter((t) => selected.has(t.key)).length;
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        setKind(item);
                        setSearch("");
                      }}
                      aria-pressed={category.kind === item}
                      className={`min-h-14 shrink-0 rounded-lg px-3 text-left text-sm ${
                        category.kind === item
                          ? "bg-teal-100 font-semibold text-teal-950"
                          : "text-zinc-800 hover:bg-zinc-100"
                      }`}
                    >
                      {item === "ASSET" ? "Equipment" : cat.label}
                      <span className="block text-[11px] opacity-80">{assignedCount} selected</span>
                    </button>
                  );
                })}
              </nav>

              <div className="flex min-h-0 flex-col">
                <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-3 py-2">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={`Search ${category.label.toLowerCase()}`}
                    className="min-h-11 min-w-32 flex-1 rounded-md border border-zinc-300 px-3 text-sm"
                    aria-label={`Search ${category.label}`}
                  />
                  <button
                    type="button"
                    onClick={selectSuggested}
                    className="min-h-11 text-sm font-medium text-teal-800 underline underline-offset-2"
                  >
                    Select visible suggestions
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1">
                  {grouped.length === 0 ? (
                    <p className="text-sm text-zinc-600">No {category.label.toLowerCase()} match.</p>
                  ) : (
                    grouped.map(([group, rows]) => (
                      <div key={group || "all"} className="mb-2">
                        {group ? (
                          <p className="sticky top-0 bg-white py-0.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                            {group}
                          </p>
                        ) : null}
                        <ul>
                          {rows.map((row) => {
                            const checked = selected.has(row.key);
                            const locked = row.disabled && !row.assigned;
                            return (
                              <li key={row.key}>
                                <label
                                  className={`flex min-h-12 items-center gap-3 rounded-lg px-2 py-2 text-sm ${
                                    checked ? "bg-teal-50" : "hover:bg-slate-50"
                                  } ${
                                    locked ? "cursor-not-allowed text-zinc-400" : "text-zinc-900"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    className="h-5 w-5 shrink-0 accent-teal-700"
                                    checked={checked}
                                    disabled={locked}
                                    onChange={() => toggle(row)}
                                    aria-label={[row.label, row.groupLabel, row.departmentName, row.disabledReason].filter(Boolean).join(" · ")}
                                  />
                                  <span className="min-w-0 leading-snug">
                                    <span className="font-medium">{row.label}</span>
                                    <span className="records-muted block text-xs">
                                      {[row.departmentName, removed.has(row.key) ? "Will remove" : addKeys.has(row.key) ? "Will add" :
                                        row.assigned ? "Assigned" : row.suggested ? "Suggested" : null].filter(Boolean).join(" · ")}
                                    </span>
                                    {row.disabledReason && !row.assigned ? (
                                      <span className="ml-1 text-[11px] text-amber-800">
                                        {row.disabledReason}
                                      </span>
                                    ) : null}
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            )}
            <footer className="space-y-2 border-t border-slate-200 px-4 py-3 sm:px-6">
              {error ? <p className="text-sm text-red-800" role="alert">{error}</p> : null}
              <div className="flex flex-wrap items-center gap-2">
                {!stale ? (
                  <p className="mr-auto text-sm" role="status">
                    {diff.addKeys.length} to add · {diff.remove.length} to remove
                  </p>
                ) : null}
                <button type="button" disabled={pending} className="records-secondary"
                  onClick={() => setOpen(false)}>Cancel</button>
                {!stale && review !== null ? (
                  <button type="button" className="records-secondary" disabled={pending}
                    onClick={() => { setError(null); setReview(null); }}>Edit selection</button>
                ) : null}
                {!stale ? (
                  <button type="button" disabled={pending || !changed.length} onClick={save}
                    className="records-primary" data-testid="catalog-assign-save">
                    {pending ? "Saving…" : review !== null ? "Confirm changes" : "Review changes"}
                  </button>
                ) : null}
              </div>
            </footer>
          </div>
        </dialog>
      ) : null}
    </section>
  );
}

function initialSelected(view: CatalogAssignView): Set<string> {
  return new Set(
    view.categories.flatMap((c) => c.targets.filter((t) => t.assigned).map((t) => t.key)),
  );
}
