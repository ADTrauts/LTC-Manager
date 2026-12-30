"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import type { CatalogBrowseCard, CatalogBrowseFilterGroup } from "@/lib/canonical-logs/catalog-browse";
import { catalogBrowseFilterGroupLabel } from "@/lib/canonical-logs/catalog-browse";
import type { CatalogLogPurposeType } from "@prisma/client";

import { CatalogInstallButton } from "./catalog-install-button";

type Props = {
  cards: CatalogBrowseCard[];
  /** When set, cards marked suggested float first and show a gentle badge. */
  suggestedStableKeys?: readonly string[];
  /** Facility-wide installs. Primary verb is Install; Place is local. */
  installedStableKeys?: readonly string[];
  /**
   * Prefix for detail links; stableKey is appended (e.g. `/build/logs/catalog/`).
   * Must be a string — functions cannot cross the Server → Client Component boundary.
   */
  detailHrefPrefix: string;
  /**
   * Optional attach CTA prefix when already in a target context; stableKey is appended.
   * Prefer a full path template ending before the key, or include query start like
   * `/build/logs/attach?catalogStableKey=`.
   */
  attachHrefPrefix?: string;
  emptyMessage?: string;
};

const BROWSE_GROUPS: CatalogBrowseFilterGroup[] = [
  "ALL",
  "EQUIPMENT",
  "FOOD_SAFETY",
  "CLEANING_SANITATION",
  "GENERAL_OPERATIONS",
];

const PURPOSES: Array<CatalogLogPurposeType | "ALL"> = [
  "ALL",
  "LOG",
  "CHECKLIST",
  "INSPECTION",
  "PROCEDURE",
];

export function CatalogBrowseClient({
  cards,
  suggestedStableKeys = [],
  installedStableKeys = [],
  detailHrefPrefix,
  attachHrefPrefix,
  emptyMessage = "No Catalog Logs are published yet. Apply Catalog seeds or publish definitions.",
}: Props) {
  const [search, setSearch] = useState("");
  const [browseGroup, setBrowseGroup] = useState<CatalogBrowseFilterGroup>("ALL");
  const [purpose, setPurpose] = useState<CatalogLogPurposeType | "ALL">("ALL");
  const [view, setView] = useState<"cards" | "list">("cards");
  const suggested = useMemo(() => new Set(suggestedStableKeys), [suggestedStableKeys]);
  const installed = useMemo(() => new Set(installedStableKeys), [installedStableKeys]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = cards.filter((c) => {
      if (browseGroup !== "ALL") {
        if (browseGroup === "EQUIPMENT" && c.category !== "EQUIPMENT") return false;
        if (
          browseGroup === "FOOD_SAFETY" &&
          c.category !== "FOOD_SAFETY" &&
          c.category !== "TEMPERATURE"
        ) {
          return false;
        }
        if (
          browseGroup === "CLEANING_SANITATION" &&
          c.category !== "CLEANING" &&
          c.category !== "SANITATION"
        ) {
          return false;
        }
        if (
          browseGroup === "GENERAL_OPERATIONS" &&
          c.category !== "OPENING_CLOSING" &&
          c.category !== "COMPLIANCE" &&
          c.category !== "OTHER"
        ) {
          return false;
        }
      }
      if (purpose !== "ALL" && c.purposeType !== purpose) return false;
      if (!q) return true;
      const hay =
        `${c.name} ${c.description} ${c.categoryLabel} ${c.fieldSummary} ${c.suggestedForLabels.join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
    return [...rows].sort((a, b) => {
      const as = suggested.has(a.stableKey) ? 0 : 1;
      const bs = suggested.has(b.stableKey) ? 0 : 1;
      if (as !== bs) return as - bs;
      return a.name.localeCompare(b.name);
    });
  }, [cards, search, browseGroup, purpose, suggested]);

  if (cards.length === 0) {
    return (
      <div
        className="rounded-md border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-950"
        data-testid="catalog-empty"
        role="status"
      >
        <p className="font-medium">Catalog unavailable</p>
        <p className="mt-1 text-xs">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="records-ui space-y-4" data-testid="catalog-browse">
      <div className="records-panel flex flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-end">
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs font-medium text-zinc-600">
          Search
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Catalog Logs"
            className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900"
            data-testid="catalog-search"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600">
          Category
          <select
            value={browseGroup}
            onChange={(e) => setBrowseGroup(e.target.value as CatalogBrowseFilterGroup)}
            className="min-h-11 rounded-md border border-zinc-300 bg-white px-2 text-sm"
            data-testid="catalog-filter-category"
          >
            {BROWSE_GROUPS.map((c) => (
              <option key={c} value={c}>
                {catalogBrowseFilterGroupLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600">
          Purpose
          <select
            value={purpose}
            onChange={(e) => setPurpose(e.target.value as CatalogLogPurposeType | "ALL")}
            className="min-h-11 rounded-md border border-zinc-300 bg-white px-2 text-sm"
            data-testid="catalog-filter-purpose"
          >
            {PURPOSES.map((p) => (
              <option key={p} value={p}>
                {p === "ALL"
                  ? "All purposes"
                  : p === "CHECKLIST"
                    ? "Checklist"
                    : p === "INSPECTION"
                      ? "Inspection"
                      : p === "PROCEDURE"
                        ? "Procedure"
                        : "Log"}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-1" role="group" aria-label="Catalog layout">
          <button
            type="button"
            aria-pressed={view === "cards"}
            onClick={() => setView("cards")}
            className={`min-h-11 rounded-md px-3 text-xs font-medium ${
              view === "cards" ? "bg-teal-700 text-white" : "border border-zinc-300 text-zinc-800"
            }`}
            data-testid="catalog-view-cards"
          >
            Cards
          </button>
          <button
            type="button"
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
            className={`min-h-11 rounded-md px-3 text-xs font-medium ${
              view === "list" ? "bg-teal-700 text-white" : "border border-zinc-300 text-zinc-800"
            }`}
            data-testid="catalog-view-list"
          >
            List
          </button>
        </div>
      </div>

      <p className="records-muted text-sm" role="status">{filtered.length} of {cards.length} forms</p>
      <ul
        className={
          view === "cards"
            ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4"
            : "records-panel divide-y divide-slate-200"
        }
        role="list"
      >
        {filtered.map((card) => {
          const isSuggested = suggested.has(card.stableKey);
          const isInstalled = installed.has(card.stableKey);
          return (
            <li
              key={card.id}
              className={
                view === "cards"
                  ? "records-panel flex flex-col justify-between gap-4 p-5"
                  : "flex flex-wrap items-center justify-between gap-3 p-4"
              }
              data-testid="catalog-card"
              data-stable-key={card.stableKey}
              data-suggested={isSuggested ? "true" : "false"}
              data-installed={isInstalled ? "true" : "false"}
            >
              <div className={view === "cards" ? "min-w-0 space-y-2" : "min-w-0 flex-1 basis-56 space-y-2"}>
                <p className="records-kicker">{card.purposeLabel} · {card.categoryLabel}</p>
                <h3 className="text-lg font-semibold leading-snug">{card.name}</h3>
                {card.description ? <p className="records-muted text-sm">{card.description}</p> : null}
                {card.fieldSummary ? (
                  <p className="text-xs text-zinc-600">{card.fieldSummary}</p>
                ) : null}
                <p className="text-xs text-zinc-700">
                  Suggested schedule · <span className="font-medium">{card.recommendedCadenceLabel}</span>
                </p>
                {card.suggestedForLabels.length > 0 ? (
                  <p className="text-xs text-zinc-500">
                    Suggested for {card.suggestedForLabels.join(" · ")}
                  </p>
                ) : null}
                {isSuggested ? (
                  <p className="text-xs font-medium text-zinc-800" data-testid="catalog-suggested-badge">
                    Suggested for this asset
                  </p>
                ) : null}
                {isInstalled ? (
                  <p className="w-fit rounded-md bg-teal-50 px-2 py-1 text-xs font-semibold text-teal-900" data-testid="catalog-installed-badge">
                    Installed on this facility
                  </p>
                ) : null}
                <p className="records-muted text-xs">
                  Version {card.version} · {card.maintainedByLtcCorp ? "Vssyl catalog" : "Private form"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  href={`${detailHrefPrefix}${card.stableKey}`}
                  className="records-secondary"
                >
                  View details
                </Link>
                {attachHrefPrefix ? (
                  <Link
                    href={`${attachHrefPrefix}${card.stableKey}`}
                    className="records-primary"
                    data-testid="catalog-add-to-target"
                  >
                    Place on this target
                  </Link>
                ) : isInstalled ? (
                  <Link
                    href={`/build/logs/catalog/${card.stableKey}#add-to`}
                    className="records-primary"
                    data-testid="catalog-add-to"
                  >
                    Place…<span className="sr-only"> {card.name}</span>
                  </Link>
                ) : (
                  <CatalogInstallButton catalogStableKey={card.stableKey} />
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {filtered.length === 0 ? (
        <p className="text-sm text-zinc-500" role="status">
          No forms match these filters.{" "}
          <button type="button" className="min-h-11 text-teal-800 underline"
            onClick={() => { setSearch(""); setBrowseGroup("ALL"); setPurpose("ALL"); }}>Clear filters</button>
        </p>
      ) : null}
    </div>
  );
}
