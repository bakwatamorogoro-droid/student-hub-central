// Applies an SQL file to a Supabase project through the Management API, for
// when there is a `sbp_` token but no database password.
//
//   SUPABASE_MANAGEMENT_TOKEN=sbp_... node scripts/apply-sql-via-api.ts <ref> neon.sql
//
// Statements are sent in batches (by size, not count) so one request carries a
// whole run of INSERTs. The batch that fails is printed in full before exiting.

import { readFile } from "node:fs/promises";
import { splitStatements } from "../src/lib/neonDump.ts";

const token = process.env.SUPABASE_MANAGEMENT_TOKEN;
const ref = process.argv[2];
const file = process.argv[3];
const BATCH_BYTES = 400_000;
const BATCH_STATEMENTS = 60;

if (!token || !ref || !file) {
  console.error(
    "Usage: SUPABASE_MANAGEMENT_TOKEN=sbp_... node scripts/apply-sql-via-api.ts <ref> <file.sql>",
  );
  process.exit(1);
}

const statements = splitStatements(await readFile(file, "utf8"))
  .map((s) => s.text.trim())
  .filter((text) => text.length > 0 && !/^--/.test(text));

const batches: string[] = [];
let current: string[] = [];
let bytes = 0;
for (const statement of statements) {
  if (
    current.length > 0 &&
    (bytes + statement.length > BATCH_BYTES || current.length >= BATCH_STATEMENTS)
  ) {
    batches.push(current.join("\n"));
    current = [];
    bytes = 0;
  }
  current.push(statement);
  bytes += statement.length;
}
if (current.length > 0) batches.push(current.join("\n"));

async function run(query: string) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 500)}`);
  return body;
}

let applied = 0;
for (const [i, batch] of batches.entries()) {
  try {
    await run(batch);
  } catch (err) {
    console.error(`\nBatch ${i + 1} of ${batches.length} failed: ${err.message}`);
    console.error("First statement in the failing batch:");
    console.error(batch.split("\n")[0].slice(0, 300));
    process.exit(1);
  }
  applied += batch.split(/;\s*$/m).length;
  console.log(`batch ${i + 1}/${batches.length} ok (${(batch.length / 1024).toFixed(0)} KB)`);
}

console.log(`\nApplied ${statements.length} statements from ${file} in ${batches.length} batches.`);
