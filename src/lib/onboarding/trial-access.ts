export const SETUP_TRIAL_MS = 7 * 24 * 60 * 60 * 1000;

export const BILLING_TRIAL_ENDED_CODE = "BILLING_TRIAL_ENDED";

export const BILLING_TRIAL_ENDED_MESSAGE =
  "Billing setup is required before this facility can be used. Your data is still saved.";

type TrialBillingStatus = string | null;

/** An open trial keeps trial-installed Departments usable. A paid or suspended subscription does not. */
export function trialAccessOpen(input: {
  trialEndsAt: Date | null;
  billingStatus: TrialBillingStatus;
  now: Date;
}): boolean {
  if (!input.trialEndsAt || input.now.getTime() >= input.trialEndsAt.getTime()) return false;
  return !["PAST_DUE", "CANCELED", "UNPAID", "PAUSED"].includes(input.billingStatus ?? "");
}

/**
 * After the one trial ends, the customer app stays on Billing until a subscription
 * is ACTIVE. PAST_DUE keeps the existing retain-access rule.
 */
export function customerTrialLockApplies(input: {
  trialEndsAt: Date | null;
  billingStatus: TrialBillingStatus;
  now: Date;
}): boolean {
  if (!input.trialEndsAt || input.now.getTime() < input.trialEndsAt.getTime()) return false;
  return input.billingStatus !== "ACTIVE" && input.billingStatus !== "PAST_DUE";
}

export function trialLockAllowsPath(pathname: string): boolean {
  return pathname === "/admin/billing" || pathname.startsWith("/admin/billing/") ||
    pathname.startsWith("/api/billing/") || pathname.startsWith("/api/auth/") ||
    pathname === "/access" || pathname.startsWith("/access/");
}
