import type { Prisma } from "@prisma/client";
import { roomChoiceLabels } from "@/lib/operational-review/room-choice-labels";

export type RoomReader = Pick<Prisma.TransactionClient, "unitSpace">;

// Caller supplies only IDs observed in authorized, period-scoped history.
// A room may since have moved to another department or been retired.
async function currentRooms(
  client: RoomReader, facilityId: string, departmentIds: string[], spaceIds: string[],
) {
  if (!spaceIds.length || !departmentIds.length) return [];
  const rooms = await client.unitSpace.findMany({
    where: {
      facilityId, isActive: true, id: { in: spaceIds },
      responsibilities: { some: { departmentId: { in: departmentIds } } },
      OR: [{ unitId: null }, { unit: { facilityId } }],
    },
    select: { id: true, name: true, unit: { select: { name: true, facilityId: true } } },
  });
  return rooms.map(room => ({
    spaceId: room.id,
    displayLabel: room.name,
    parentUnitLabel: room.unit?.facilityId === facilityId ? room.unit.name : null,
  }));
}

export async function logBookRoomChoices(
  client: RoomReader, facilityId: string, departmentId: string, observed: ReadonlyMap<string, string>,
) {
  const rooms = await currentRooms(client, facilityId, [departmentId], [...observed.keys()]);
  const current = new Map(rooms.map(room => [room.spaceId, room]));
  // A saved choice remains searchable even without access to its current room.
  return roomChoiceLabels([...observed].map(([spaceId, saved]) =>
    current.get(spaceId) ?? { spaceId, displayLabel: saved },
  ));
}

/** Current export context only. A query parameter alone cannot authorize a name lookup. */
export async function selectedRoomLabel(
  client: RoomReader, facilityId: string, spaceId: string,
  matches: readonly { departmentId: string; spaceId: string | null }[],
): Promise<string | null> {
  const departmentIds = new Set(matches.filter(row => row.spaceId === spaceId).map(row => row.departmentId));
  const rooms = await currentRooms(client, facilityId, [...departmentIds], [spaceId]);
  return roomChoiceLabels(rooms).get(spaceId) ?? null;
}
