import { PrismaClient } from "@prisma/client";

// The release guide identifies this staging branch. Its Neon endpoint is recorded in
// docs/architecture/PRELAUNCH_CANONICAL_BASELINE_2026-11-11.md.
const database = "vssyl_canonical_prelaunch_20261111";
const endpoint = "ep-aged-credit-b8olkuky";
const region = "c-14.us-east-1.aws.neon.tech";
const branch = "br-aged-river-b8b7c2a1";
const connectionOptions = new Set([
  "sslmode", "channel_binding", "pgbouncer", "connection_limit", "pool_timeout",
  "connect_timeout", "socket_timeout", "statement_cache_size", "schema", "application_name",
]);

// Check the target before connecting. Unknown URL options could redirect the connection.
export function isStagingTarget(value, pooled) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const host = `${endpoint}${pooled ? "-pooler" : ""}.${region}`;
  return ["postgresql:", "postgres:"].includes(url.protocol) && url.hostname === host &&
    (!url.port || url.port === "5432") && url.pathname === `/${database}` &&
    [...url.searchParams.keys()].every(key => connectionOptions.has(key));
}

async function verifyConnection(value, pooled) {
  if (!isStagingTarget(value, pooled)) return "target-unverified";
  const client = new PrismaClient({ datasources: { db: { url: value } }, log: [] });
  try {
    // Some Neon configurations omit the branch setting. The verified endpoint
    // already identifies the branch. If the server supplies it too, require agreement.
    const [identity] = await client.$queryRaw`
      SELECT current_database() AS database, current_setting('neon.branch_id', true) AS branch
    `;
    return identity?.database === database && (!identity.branch || identity.branch === branch)
      ? "staging" : "identity-mismatch";
  } finally {
    await client.$disconnect();
  }
}

export async function reportPreviewDatabase(env) {
  // Report only fixed result strings. Driver errors can contain connection details.
  const [pooled, direct] = await Promise.all([
    verifyConnection(env.DATABASE_URL, true).catch(() => "connection-unverified"),
    verifyConnection(env.DIRECT_URL, false).catch(() => "connection-unverified"),
  ]);
  console.log(`verify-preview-database: pooled=${pooled} direct=${direct}`);
}
