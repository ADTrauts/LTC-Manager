"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/design-system/Button";
import { GlobalUserNavLinks } from "@/components/global-user-menu";
import { CUSTOMER_SUPPORT_HREF } from "@/lib/customer-support";
import { AppIcons } from "@/lib/design-system";
import { FOCUS_RING_CLASS } from "@/lib/design-system/focus";
import { completeBrowserSignOut } from "@/lib/notifications/browser-push-client";
import { clearAllOfflineData, clearForSignOut, loadAllCommands } from "@/lib/offline/local-store";
import type { SpaceScope } from "@/lib/offline/space/contract";
import type { PendingPinWork as PendingWork } from "@/lib/offline/space/pin-handoff";

type AccountMenuProps = {
  showUnbind: boolean;
  /** Display label for the menu trigger. */
  menuLabel?: string;
  /** User-authenticated sessions only. PIN must not see My Access. */
  showMyAccess?: boolean;
  /** Compact header: avatar only. Rail: include the name. */
  compactTrigger?: boolean;
  /** Rail account sits at the bottom — open upward. */
  menuAlign?: "down" | "up";
};

async function postLogoutAndRedirect(form: HTMLFormElement, pending?: PendingWork) {
  const action = form.getAttribute("action") || "/api/auth/logout";
  await completeBrowserSignOut(action, "/login", pending);
}

function lockSpaceContext() {
  for(const key of Object.keys(sessionStorage))if(key.startsWith("vssyl-space/1/"))sessionStorage.removeItem(key);
  localStorage.setItem("vssyl-space-generation",crypto.randomUUID());
  window.dispatchEvent(new CustomEvent("space-offline-locked",{detail:"Signed out. Pending intent remains encrypted."}));
}
async function prepareStandardSignOut(form: HTMLFormElement, pending?: PendingWork) {
  // Once the worker chooses to leave, seal keys before any asynchronous cleanup.
  lockSpaceContext();
  await clearForSignOut().catch(()=>{});
  await postLogoutAndRedirect(form, pending);
}
async function prepareFullSignOut(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const form=event.currentTarget;
  try {
    const asset="/space-offline-store.js";
    const space=await import(/* webpackIgnore: true */ asset);
    const pending=await space.pendingCount()+(await loadAllCommands()).filter(c=>!["ACCEPTED","ALREADY_ACCEPTED"].includes(c.queueState)).length;
    if(!window.confirm(`Sign out and unbind this device? This permanently removes ${pending} pending offline actions (canonical and legacy) from this tablet and clears its Facility/Unit binding.`))return;
    lockSpaceContext();
    await space.clearAll();
    await clearAllOfflineData();
  } catch {
    window.alert("Could not inspect or clear pending offline data. Full unbind was stopped; standard sign-out remains available.");
    return;
  }
  await postLogoutAndRedirect(form);
}

type Preparation = {
  id: string;
  meta: { actorRef: string; scope: SpaceScope };
  commands: { id: string; status: string }[];
};

type Warning = "sync" | "recover" | "other" | "busy" | "unknown";

type WorkNotice = { mode: Warning; pending: PendingWork };

function currentIdentity() {
  return document.querySelector<HTMLElement>("[data-space-identity]")?.dataset.spaceIdentity;
}

// Read only the signed-in employee's queue metadata. Device-wide counts belong
// to administrator unbinding. No command is decrypted or submitted here.
async function inspectPinWork(identity: string): Promise<WorkNotice | null> {
  const [kind, id, scope, facilityId] = identity.split(":");
  if (kind !== "employee" || !id || scope !== "facility" || !facilityId) return { mode: "unknown", pending: [] };
  const asset = "/space-offline-store.js";
  const store = await import(/* webpackIgnore: true */ asset);
  const rows: Preparation[] = await store.envelopes();
  const panel = document.getElementById("canonical-space-offline");
  const own = rows
    .filter(row => row.meta.actorRef === `employee:${id}` && row.meta.scope.facilityId === facilityId)
    .map(row => ({ id: row.id, meta: row.meta, commands: row.commands.filter(c => !["committed", "reused"].includes(c.status)) }))
    .filter(row => row.commands.length);
  // Only IDs are sent if the worker confirms. The server also enforces the bound unit.
  const pending = own.map(row => ({ issuanceId: row.id, commandIds: row.commands.map(c => c.id) }));
  if (panel?.getAttribute("aria-busy") === "true") return { mode: "busy", pending };
  if (!own.length) return null;
  if (!navigator.onLine || !panel?.dataset.spaceOffline) return { mode: "other", pending };
  const room: { actorRef: string; scope: SpaceScope } = JSON.parse(panel.dataset.spaceOffline);
  const here = own.filter(({ meta }) => meta.actorRef === room.actorRef &&
    meta.scope.unitId === room.scope.unitId && meta.scope.spaceId === room.scope.spaceId &&
    meta.scope.departmentId === room.scope.departmentId && meta.scope.facilityId === room.scope.facilityId);
  if (!here.length) return { mode: "other", pending };
  const active = here.find(row => row.id === store.activeId());
  if (active?.commands.some(c => ["pending", "unknown", "failed"].includes(c.status)) &&
      reviewControl("sync")) return { mode: "sync", pending };
  return { mode: reviewControl("recover") ? "recover" : "other", pending };
}

function reviewControl(mode: Warning) {
  if (!navigator.onLine || (mode !== "sync" && mode !== "recover")) return null;
  const name = mode === "sync" ? "space-offline-sync" : "space-offline-recovery";
  return document.querySelector<HTMLButtonElement>(
    `#canonical-space-offline:not([aria-busy="true"]) [data-testid="${name}"]:enabled:not([hidden])`,
  );
}

const guidance: Record<Warning, string> = {
  sync: "Review and sync this room’s work before signing out. Check the result, then sign out when you’re ready.",
  recover: "Return to this room’s offline controls to review saved work. You may need to sign in again with your PIN.",
  other: "Reconnect and open the original room to review your saved actions. Use the same PIN on this device.",
  busy: "An offline action is still in progress. Stay signed in to check its result.",
  unknown: "We couldn’t check your offline work. Stay signed in to check the room before leaving.",
};

const MENU_ITEM_CLASS = `block w-full px-3 py-2 text-left text-sm font-medium text-zinc-700 hover:bg-zinc-50 ${FOCUS_RING_CLASS}`;

/**
 * Identity / account menu. Mode switching lives in ShellModeNav.
 * Destructive device unbind is visually demoted below ordinary account actions.
 */
export function AccountMenu({
  showUnbind,
  menuLabel = "Menu",
  showMyAccess = false,
  compactTrigger = false,
  menuAlign = "down",
}: AccountMenuProps) {
  const rootRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [checking, setChecking] = useState(false);
  const [warning, setWarning] = useState<WorkNotice & { identity: string; form: HTMLFormElement } | null>(null);

  useEffect(() => {
    if (warning && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [warning]);

  async function requestSignOut(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checking || warning) return;
    const form = event.currentTarget;
    const identity = currentIdentity();
    if (!identity?.startsWith("employee:")) return prepareStandardSignOut(form);
    setChecking(true);
    // A blocked IndexedDB open must never trap the employee on a shared device.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const fallback: WorkNotice = { mode: "unknown", pending: [] };
      const notice = await Promise.race([
        inspectPinWork(identity).catch(() => fallback),
        new Promise<WorkNotice>(resolve => { timer = setTimeout(() => resolve(fallback), 1500); }),
      ]);
      if (!form.isConnected || !rootRef.current?.open || currentIdentity() !== identity) return;
      if (notice) setWarning({ ...notice, identity, form });
      else await prepareStandardSignOut(form);
    } finally {
      clearTimeout(timer);
      setChecking(false);
    }
  }

  const UserIcon = AppIcons.user;
  const SignOutIcon = AppIcons.signOut;

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      const root = rootRef.current;
      if (!root) return;
      const target = event.target;
      if (target instanceof Node && root.contains(target)) return;
      setOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || dialog.current?.open) return;
      setOpen(false);
    }

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <details
      ref={rootRef}
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
      className="group relative flex"
      data-testid="account-menu"
    >
      <summary
        data-testid="account-menu-trigger"
        className={`flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 ${FOCUS_RING_CLASS} [&::-webkit-details-marker]:hidden sm:px-3`}
        aria-label={`Account menu for ${menuLabel}`}
        title={menuLabel}
      >
        <UserIcon className="h-4 w-4 shrink-0 opacity-70" aria-hidden />
        {compactTrigger ? (
          <span className="sr-only">{menuLabel}</span>
        ) : (
          <>
            <span className="truncate">{menuLabel}</span>
            <AppIcons.chevronDown className="h-4 w-4 shrink-0 opacity-70" aria-hidden />
          </>
        )}
      </summary>
      <div
        className={`absolute right-0 z-50 max-w-[calc(100vw-1.5rem)] min-w-[15rem] rounded-md border border-zinc-200 bg-white py-1 shadow-lg ring-1 ring-black/5 ${
          menuAlign === "up" ? "bottom-full mb-1" : "top-full mt-1"
        }`}
        data-testid="account-menu-panel"
      >
        <p className="px-3 pb-1 pt-2 text-sm font-semibold text-zinc-900">{menuLabel}</p>
        {showMyAccess ? <GlobalUserNavLinks onNavigate={() => setOpen(false)} /> : null}
        <Link
          href={CUSTOMER_SUPPORT_HREF}
          className={MENU_ITEM_CLASS}
          data-testid="account-menu-help"
          onClick={() => setOpen(false)}
        >
          Help & Support
        </Link>
        <form action="/api/auth/logout" method="post" onSubmit={(e) => void requestSignOut(e)}>
          <button type="submit" disabled={checking} aria-busy={checking} className={MENU_ITEM_CLASS} data-testid="account-menu-sign-out">
            <span className="inline-flex items-center gap-2">
              <SignOutIcon className="h-4 w-4 shrink-0 opacity-70" aria-hidden />
              Sign out
            </span>
          </button>
        </form>
        {warning ? (
          <dialog
            ref={dialog}
            aria-labelledby={titleId}
            aria-describedby={`${titleId}-help`}
            data-testid="pin-sign-out-warning"
            onClose={() => setWarning(null)}
            className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl bg-white p-5 text-left text-zinc-900 shadow-xl backdrop:bg-slate-950/40"
          >
            <h2 id={titleId} className="text-lg font-semibold">
              {warning.mode === "unknown" || warning.mode === "busy" ? "Check before signing out" : "Work still needs review"}
            </h2>
            <div id={`${titleId}-help`} className="mt-2 space-y-2 text-sm leading-6 text-zinc-700">
              <p>{guidance[warning.mode]}</p>
              <p>Signing out locks saved actions on this device. To finish, sign back in with your PIN and review them in the original room.</p>
            </div>
            <div className="mt-5 grid gap-2">
              {warning.mode === "sync" || warning.mode === "recover" ? (
                <Button variant="accent" data-testid="pin-sign-out-review" onClick={() => {
                  const target = reviewControl(warning.mode);
                  if (!target || currentIdentity() !== warning.identity) {
                    setWarning({ ...warning, mode: "unknown" });
                    return;
                  }
                  // The live panel owns reconciliation, results and explicit retries.
                  dialog.current?.close();
                  setOpen(false);
                  target.scrollIntoView({ block: "center" });
                  target.focus();
                }}>
                  {warning.mode === "sync" ? "Review and sync" : "Review saved work"}
                </Button>
              ) : null}
              <Button variant="secondary" data-testid="pin-sign-out-cancel" onClick={() => dialog.current?.close()}>
                Stay signed in
              </Button>
              <Button variant="ghost" data-testid="pin-sign-out-anyway" onClick={() => {
                dialog.current?.close();
                if (currentIdentity() === warning.identity) void prepareStandardSignOut(warning.form, warning.pending);
              }}>
                Sign out anyway
              </Button>
            </div>
          </dialog>
        ) : null}
        {showUnbind ? (
          <form
            action="/api/auth/logout-full"
            method="post"
            onSubmit={(e) => { void prepareFullSignOut(e); }}
          >
            <button
              type="submit"
              className={`mt-1 block w-full border-t border-zinc-100 px-3 py-2.5 text-left text-xs font-medium text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800 ${FOCUS_RING_CLASS}`}
              data-testid="account-menu-unbind"
              title="Clears session, facility binding, and unit lock on this browser"
            >
              Unbind this device
            </button>
          </form>
        ) : null}
      </div>
    </details>
  );
}
