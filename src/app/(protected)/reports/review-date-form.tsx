import type { AuditRecordSlot } from "@/lib/audit/audit-records";
import type { LocationFilterOption } from "@/lib/operational-review/present-operational-review-day";
import { Button } from "@/components/design-system/Button";
import { Select, TextInput } from "@/components/design-system/Field";
import { FilterPanel } from "@/components/design-system/FilterPanel";

export function ReviewDateForm({
  start,
  end,
  todayKey,
  spaceId,
  locationOptions,
  testId,
  definition = "",
  auditSlots = null,
  assetId = null,
}: {
  start: string;
  end: string;
  todayKey: string;
  spaceId: string | null;
  locationOptions: readonly LocationFilterOption[];
  testId: string;
  definition?: string;
  auditSlots?: readonly AuditRecordSlot[] | null;
  assetId?: string | null;
}) {
  // Derive choices only from this department and date interval. Keep a stale selection narrow.
  const forms = new Map<string, string>();
  const assets = new Map<string, string>();
  for (const slot of auditSlots ?? []) {
    forms.set(slot.catalogStableKey, slot.catalogLabel || slot.definitionLabel);
    if (slot.assetId) assets.set(slot.assetId, slot.assetLabel || `Equipment · ${slot.assetId.slice(-6)}`);
  }
  function choices(labels: Map<string, string>, selected: string | null, fallback: string) {
    const seen = new Set<string>(), duplicate = new Set<string>();
    for (const label of labels.values()) {
      if (seen.has(label)) duplicate.add(label);
      seen.add(label);
    }
    if (selected && !labels.has(selected)) labels.set(selected, fallback);
    return [...labels].map(([id, label]) => ({
      id, label: duplicate.has(label) ? `${label} · ${id}` : label,
    })).sort((a, b) => a.label.localeCompare(b.label));
  }
  const formChoices = choices(forms, definition, "Selected form · no checks found");
  const assetChoices = choices(assets, assetId, "Selected equipment · no checks found");
  const unmatchedSpace =
    spaceId && !locationOptions.some((location) => location.spaceId === spaceId) ? spaceId : null;
  return (
    <form className="grid min-w-0 gap-3" method="get" action="/reports" data-testid={testId}>
      <div className="grid min-w-0 grid-cols-2 items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <TextInput label="Start service date" type="date" name="start" defaultValue={start} max={todayKey} />
        <TextInput label="End service date" type="date" name="end" defaultValue={end} max={todayKey} />
        <Button type="submit" className="col-span-2 md:col-span-1">Apply</Button>
      </div>
      <FilterPanel summary={[
        spaceId ? locationOptions.find((location) => location.spaceId === spaceId)?.displayLabel ?? "Selected location" : null,
        definition && formChoices.find((choice) => choice.id === definition)?.label,
        assetId && assetChoices.find((choice) => choice.id === assetId)?.label,
      ].filter(Boolean).join(" · ") || "All locations"}>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
        {locationOptions.length > 0 || unmatchedSpace ? (
          <Select label="Location" name="spaceId" defaultValue={spaceId ?? ""}>
            <option value="">All locations</option>
            {unmatchedSpace ? <option value={unmatchedSpace}>Selected location</option> : null}
            {locationOptions.map((location) => (
              <option key={location.spaceId} value={location.spaceId}>
                {location.displayLabel}
              </option>
            ))}
          </Select>
        ) : null}
        {assetChoices.length ? (
          <Select label="Equipment" name="assetId" defaultValue={assetId ?? ""}>
            <option value="">All equipment</option>
            {assetChoices.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </Select>
        ) : null}
        {formChoices.length ? (
          <Select label="Scheduled form" name="definition" defaultValue={definition}>
            <option value="">All scheduled forms</option>
            {formChoices.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </Select>
        ) : null}
        </div>
        {formChoices.length > 0 ? (
          <p className="text-xs text-zinc-600">Choose a form to see its checks and downloads. Choose either a room or equipment for a specific assignment.</p>
        ) : null}
      </FilterPanel>
    </form>
  );
}
