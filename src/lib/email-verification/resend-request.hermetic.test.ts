import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { EMAIL_VERIFICATION_RESEND_NOTICE } from "./resend-request";

test("resend copy tells people there is no wait and to sign in if already confirmed", () => {
  assert.match(EMAIL_VERIFICATION_RESEND_NOTICE, /no waiting period/i);
  assert.match(EMAIL_VERIFICATION_RESEND_NOTICE, /already confirmed/i);
  assert.match(EMAIL_VERIFICATION_RESEND_NOTICE, /sign in/i);
  const login = readFileSync("src/components/login-form.tsx", "utf8");
  assert.match(login, /requestEmailVerificationResend/);
  assert.doesNotMatch(login, /href=\"\/check-email\"/);
  const form = readFileSync("src/components/check-email-form.tsx", "utf8");
  assert.match(form, /requestEmailVerificationResend/);
});
