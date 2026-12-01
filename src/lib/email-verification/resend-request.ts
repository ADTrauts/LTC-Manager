export const EMAIL_VERIFICATION_RESEND_NOTICE =
  "If this address still needs confirmation, we sent a new link. There is no waiting period — check your inbox and spam folder now. If you already confirmed it on another device, sign in.";

export async function requestEmailVerificationResend(
  email: string,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const trimmed = email.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter the email you used to create the account." };
  }

  try {
    const response = await fetch("/api/auth/email-verification/resend", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: trimmed }),
    });
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("Retry-After"));
      const minutes = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.max(1, Math.ceil(retryAfter / 60))
        : 15;
      return {
        ok: false,
        error: `Too many attempts. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      };
    }
    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: payload.error ?? "Could not resend verification email." };
    }
    return { ok: true, message: EMAIL_VERIFICATION_RESEND_NOTICE };
  } catch {
    return { ok: false, error: "Could not resend verification email. Check your connection and try again." };
  }
}
