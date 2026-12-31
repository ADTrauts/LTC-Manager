import { NextResponse } from "next/server";
import { z } from "zod";

import { getAppSession } from "@/lib/auth";
import { readOfflineBody } from "@/lib/offline/space/body";
import { prisma } from "@/lib/prisma";
import { observeDevice, ownDevices, revokeOtherDevices } from "@/lib/session-revocation/device-sessions";
import { validateSessionAuthority } from "@/lib/session-revocation/session-version";

const action = z.union([
  z.object({ id: z.string().uuid() }).strict(),
  z.object({ others: z.literal(true) }).strict(),
]);

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request) {
  const session = await getAppSession();
  if (!session?.deviceSessionId) return reply({ error: "Sign in again." }, 401);
  try {
    const current = await observeDevice(prisma, session, request.headers.get("user-agent") ?? "");
    if (!current) return reply({ error: "Sign in again." }, 401);
    const actorRef = current.actorRef;
    if (new URL(request.url).searchParams.get("status") === "1") return reply({ actorRef, id: current.id });
    const devices = await ownDevices(prisma, session, current.id);
    if (!devices.some(d => d.current && !d.revokedAt)) return reply({ error: "Sign in again." }, 401);
    return reply({ actorRef, devices });
  } catch {
    return reply({ error: "Could not check devices." }, 503);
  }
}

export async function POST(request: Request) {
  const session = await getAppSession();
  if (!session?.deviceSessionId) return reply({ error: "Sign in again." }, 401);
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return reply({ error: "Use My Devices to sign out." }, 403);
  }
  const parsed = action.safeParse(await readOfflineBody(request, 1024).then(raw => JSON.parse(raw)).catch(() => null));
  if (!parsed.success) return reply({ error: "Choose a device." }, 400);
  const target = "id" in parsed.data ? parsed.data.id : undefined;
  const expected = request.headers.get("x-vssyl-current-device");
  try {
    return await prisma.$transaction(async tx => {
      if (!(await validateSessionAuthority(session, tx)).valid) return reply({ error: "Sign in again." }, 401);
      const current = await tx.deviceSession.findUnique({ where: { sessionKey: session.deviceSessionId! } });
      if (!current || current.id !== expected) return reply({ error: "Refresh My Devices." }, 409);
      const ok = await revokeOtherDevices(tx, session, current.id, target);
      return ok ? reply({ ok: true }) : reply({ error: "Device unavailable." }, 404);
    }, { isolationLevel: "Serializable" });
  } catch {
    return reply({ error: "Refresh My Devices and try again." }, 503);
  }
}
