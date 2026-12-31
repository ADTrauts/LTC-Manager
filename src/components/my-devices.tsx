"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/design-system/Button";
import { AppIcons, FOCUS_RING_CLASS } from "@/lib/design-system";

type Device = {
  id: string;
  label: string;
  unitName: string | null;
  current: boolean;
  signedInAt: string;
  lastActiveAt: string;
  revokedAt: string | null;
};
type List = { actorRef: string; devices: Device[] };
type Selection = Device | "others";

const endpoint = "/api/auth/devices";

function facilityActor() {
  const identity = document.querySelector<HTMLElement>("[data-space-identity]")?.dataset.spaceIdentity;
  return identity?.split(":").slice(0, 2).join(":");
}

function deviceName(device: Device) {
  return [device.unitName, device.label].filter(Boolean).join(" · ");
}

function localTime(value: string) {
  return new Date(value).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

export function MyDevices({ actor }: { actor?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const request = useRef<AbortController | null>(null);
  const [list, setList] = useState<List | null>(null);
  const devices = list?.devices;
  const [selection, setSelection] = useState<Selection | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const current = devices?.find(d => d.current);
  const count = devices?.filter(d => !d.revokedAt).length;

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    const expected = actor ?? facilityActor();
    try {
      const response = await fetch(endpoint, {
        credentials: "same-origin", cache: "no-store", signal: controller.signal, redirect: "error",
      });
      if (!response.ok) {
        if (response.status === 401) window.dispatchEvent(new Event("vssyl-recheck-device"));
        throw new Error();
      }
      const data: List = await response.json();
      if (request.current !== controller) return;
      if (!expected || data.actorRef !== expected || expected !== (actor ?? facilityActor())) {
        window.dispatchEvent(new Event("vssyl-recheck-device"));
        throw new Error();
      }
      if (!data.devices?.some(d => d.current && !d.revokedAt)) throw new Error();
      setList(data);
    } catch {
      if (request.current !== controller) return;
      setList(null);
      setSelection(null);
      setNotice("We couldn’t check your devices. Check your connection and try again.");
    } finally {
      window.clearTimeout(timeout);
    }
  }, [actor]);

  useEffect(() => {
    function reload() {
      if (document.hidden) {
        request.current?.abort();
        request.current = null;
        setList(null);
        setSelection(null);
        return;
      }
      setNotice("");
      void load();
    }
    reload();
    document.addEventListener("visibilitychange", reload);
    window.addEventListener("online", reload);
    return () => {
      request.current?.abort();
      request.current = null;
      document.removeEventListener("visibilitychange", reload);
      window.removeEventListener("online", reload);
    };
  }, [load]);

  async function revoke() {
    if (!current || !selection || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error",
        headers: { "content-type": "application/json", "x-vssyl-current-device": current.id },
        body: JSON.stringify(selection === "others" ? { others: true } : { id: selection.id }),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error();
      setNotice("Sign-out requested. This device stays signed in.");
    } catch {
      setNotice("Couldn’t confirm sign-out. Check the device list before trying again.");
    }
    setSelection(null);
    await load();
    setBusy(false);
  }

  const active = devices?.filter(d => !d.current && !d.revokedAt) ?? [];
  const remaining = devices?.filter(d => !d.current) ?? [];
  const CancelIcon = AppIcons.blocked;
  return (
    <>
      <button type="button" data-testid="account-menu-my-devices"
        aria-haspopup="dialog" className={`flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 ${FOCUS_RING_CLASS}`}
        onClick={() => {
          if (devices) setNotice("");
          dialog.current?.showModal();
        }}>
        My Devices
        {count ? <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs tabular-nums">{count}</span> : null}
      </button>
      <dialog ref={dialog} data-testid="my-devices-dialog" aria-labelledby={title}
        onClose={() => setSelection(null)}
        className="m-auto max-h-[85dvh] w-[min(30rem,calc(100vw-2rem))] overflow-y-auto rounded-xl bg-white p-5 text-left text-sm font-normal text-zinc-900 shadow-xl backdrop:bg-slate-950/40">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 id={title} className="text-lg font-semibold">My Devices</h2>
          <Button data-testid="my-devices-close" variant="ghost" aria-label="Close My Devices"
            onClick={() => dialog.current?.close()}><CancelIcon aria-hidden className="size-5" /></Button>
        </div>
        <p role="status" className="mb-4 leading-5 text-zinc-600">
          {notice || (!devices ? "Checking your devices…" :
            `Signed in with ${list?.actorRef.startsWith("employee:") ? "PIN" : "email"} on ${count} ${count === 1 ? "device" : "devices"}.`)}
        </p>
        {!devices && notice ? (
          <Button variant="secondary" onClick={() => { setNotice(""); void load(); }}>Try again</Button>
        ) : null}
        {selection ? (
          <div role="group" aria-label="Confirm sign-out">
            <h3 className="font-semibold [overflow-wrap:anywhere]">
              {selection === "others" ? "Sign out of all other devices?" : `Sign out of ${deviceName(selection)}?`}
            </h3>
            <p className="mt-2 leading-6 text-zinc-600">Offline devices will lock when they reconnect. Saved work stays on the original device for review.</p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button variant="secondary" disabled={busy} data-testid="my-devices-cancel" onClick={() => setSelection(null)}>Cancel</Button>
              <Button variant="destructive" loading={busy} data-testid="my-devices-confirm" onClick={() => void revoke()}>Confirm sign-out</Button>
            </div>
          </div>
        ) : current ? (
          <>
            <div data-testid="my-devices-current" className="rounded-lg bg-teal-50 px-3 py-3 text-teal-950">
              <p className="font-semibold [overflow-wrap:anywhere]">{deviceName(current)}</p>
              <p className="mt-1 text-xs">This device · Signed in {localTime(current.signedInAt)}</p>
            </div>
            <ul className="divide-y divide-zinc-200">
              {remaining.map(device => (
                <li key={device.id} data-testid="my-devices-remote" data-device-id={device.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0 flex-1 basis-44">
                    <p className="font-medium [overflow-wrap:anywhere]">{deviceName(device)}</p>
                    <p className="mt-1 text-xs text-zinc-600">Last seen {localTime(device.lastActiveAt)}</p>
                    <p className="mt-1 text-xs text-zinc-600">Signed in {localTime(device.signedInAt)}</p>
                  </div>
                  {device.revokedAt ? (
                    <span data-testid="my-devices-pending" className="text-xs font-medium text-amber-800">Sign-out pending</span>
                  ) : (
                    <Button variant="secondary" data-testid="my-devices-sign-out" disabled={busy}
                      aria-label={`Sign out of ${deviceName(device)}`} onClick={() => setSelection(device)}>Sign out</Button>
                  )}
                </li>
              ))}
            </ul>
            {active.length ? (
              <Button className="mt-2 w-full" variant="secondary" disabled={busy} data-testid="my-devices-others"
                onClick={() => setSelection("others")}>Sign out of all other devices</Button>
            ) : null}
          </>
        ) : null}
      </dialog>
    </>
  );
}
