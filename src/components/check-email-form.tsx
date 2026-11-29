"use client";

import { useState } from "react";
import Link from "next/link";

import { requestEmailVerificationResend } from "@/lib/email-verification/resend-request";

export function CheckEmailForm({ initialEmail }: { initialEmail?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(formData: FormData) {
    setLoading(true);
    setError(null);
    const result = await requestEmailVerificationResend(String(formData.get("email") ?? ""));
    setLoading(false);
    if (!result.ok) {
      setNotice(null);
      setError(result.error);
      return;
    }
    setNotice(result.message);
  }

  return (
    <form
      action={onSubmit}
      className="w-full max-w-sm space-y-4 rounded-xl border border-[var(--border)] bg-white p-6 shadow-sm"
    >
      <h1 className="text-xl font-semibold text-[var(--foreground)]">Verify your email</h1>
      <p className="text-sm text-[var(--text-secondary)]">
        We sent a confirmation link to finish creating your Vssyl account. Didn&apos;t get it? Resend
        below. The new link replaces any older unused link.
      </p>
      <div className="space-y-2">
        <label htmlFor="email" className="block text-sm font-medium text-[var(--text-secondary)]">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={initialEmail ?? ""}
          className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm outline-none ring-[var(--brand-accent)] focus:ring-2"
        />
      </div>
      {error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-950" role="status">
          {notice}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={loading}
        className="w-full rounded-lg bg-teal-700 px-3 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? "Sending…" : notice ? "Send another link" : "Resend verification email"}
      </button>
      <Link href="/login" className="block text-center text-sm font-medium text-[var(--brand-accent)] underline">
        Back to sign in
      </Link>
    </form>
  );
}
