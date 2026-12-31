type RoomChoice = {
  spaceId: string;
  displayLabel: string;
  parentUnitLabel?: string | null;
};

function labelKey(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

function roomLabel(row: RoomChoice): string {
  const name = row.displayLabel.trim() || "Unnamed room";
  const parent = row.parentUnitLabel?.trim();
  if (!parent) return name;
  const roomKey = labelKey(name);
  const parentKey = labelKey(parent);
  if (roomKey.startsWith(parentKey) && /^(?:$|\s*[/·›–—]|\s+-\s+)/.test(roomKey.slice(parentKey.length))) {
    return name;
  }
  return `${parent} / ${name}`;
}

/** Current navigation context for already authorized rooms. Never change recorded place names. */
export function roomChoiceLabels(rows: readonly RoomChoice[]): Map<string, string> {
  // A range can contain the same space once per day. Prefer a row with parent context.
  const rooms = new Map<string, RoomChoice>();
  for (const row of rows) {
    const prior = rooms.get(row.spaceId);
    if (!prior || (!prior.parentUnitLabel?.trim() && row.parentUnitLabel?.trim())) {
      rooms.set(row.spaceId, row);
    }
  }

  const labels = new Map<string, string>();
  const used = new Set<string>();
  const duplicates = new Set<string>();
  for (const [spaceId, room] of rooms) {
    const label = roomLabel(room);
    const key = labelKey(label);
    if (used.has(key)) duplicates.add(key);
    used.add(key);
    labels.set(spaceId, label);
  }

  // Match Log Book's short reference only for names still tied. Sorting makes even
  // equal ID tails deterministic, independent of the order days or records arrived.
  if (duplicates.size) {
    for (const id of [...labels.keys()].sort()) {
      const label = labels.get(id)!;
      if (!duplicates.has(labelKey(label))) continue;
      const base = `${label} · ${id.slice(-6)}`;
      let choice = base;
      let index = 2;
      while (used.has(labelKey(choice))) choice = `${base} (${index++})`;
      used.add(labelKey(choice));
      labels.set(id, choice);
    }
  }
  return labels;
}
