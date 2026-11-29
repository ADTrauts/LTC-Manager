#!/usr/bin/env node
/**
 * Production build with a clean NODE_ENV.
 *
 * Callers that export NODE_ENV=development must not break `next build`. This wrapper
 * unsets NODE_ENV before invoking the build so Next.js can set production correctly.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const env = { ...process.env };
delete env.NODE_ENV;

if (env.VERCEL_ENV === "preview") {
  const { reportPreviewDatabase } = await import("./lib/preview-database.mjs");
  await reportPreviewDatabase(env);
}

// Webpack is required here: Turbopack production builds on this host stall at
// "Creating an optimized production build" while waiting on Google Fonts sockets.
console.log("verify-build: running next build --webpack with NODE_ENV unset (Next sets production)");
const result = spawnSync("npx", ["next", "build", "--webpack"], { cwd: ROOT, env, stdio: "inherit" });
if (result.status !== 0) {
  console.error(`verify-build: FAIL — exit ${result.status ?? 1}`);
  process.exit(result.status ?? 1);
}
console.log("verify-build: PASS");
