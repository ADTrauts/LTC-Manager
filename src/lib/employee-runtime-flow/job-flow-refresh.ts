/**
 * The server owns time and authorization. A timer can withdraw an answer
 * and request a new snapshot. It can never make the old answer live again.
 */
export function watchJobFlowRefresh(
  snapshot: { observedMs: number; expiresMs: number } | null,
  expire: () => void,
  refresh: () => boolean,
  browser = window,
) {
  const page = browser.document;
  let timer: number | undefined;
  const check = () => {
    browser.clearTimeout(timer);
    expire();
    if (page.visibilityState !== "visible") return;
    const requested = refresh();
    if (snapshot) timer = browser.setTimeout(check, requested ? 60_000 : 5_000);
  };

  // An offline or background mount may have missed the original invalidation event.
  if (!browser.navigator.onLine || page.visibilityState !== "visible") expire();
  if (snapshot && page.visibilityState === "visible") {
    // Never let a slow tablet clock extend the interval the server gave us.
    const remaining = snapshot.expiresMs - Math.max(snapshot.observedMs, browser.Date.now());
    // Expire a late response immediately. Bound retries even on a fast device clock.
    if (remaining <= 0) {
      expire();
      timer = browser.setTimeout(check, 5_000);
    } else {
      timer = browser.setTimeout(check, remaining);
    }
  }
  page.addEventListener("visibilitychange", check);
  browser.addEventListener("online", check);
  browser.addEventListener("offline", expire);
  return () => {
    browser.clearTimeout(timer);
    page.removeEventListener("visibilitychange", check);
    browser.removeEventListener("online", check);
    browser.removeEventListener("offline", expire);
  };
}
