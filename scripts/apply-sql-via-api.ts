// Applies an SQL file to a Supabase project through the Management API, for
// when there is a `sbp_` token but no database password.
//
//   SUPABASE_MANAGEMENT_TOKEN=sbp_... node scripts/apply-sql-via-api.ts <ref> neon.sql
//
// Statements are sent in batches (by size, not count) so one request carries a
// whole run of INSERTs. The batch that fails is printed in full before exiting.

import { readFile } from "node:fs/promises";
import { splitStatements, stripLeadingComments } from "../src/lib/neonDump.ts";

const token = process.env.SUPABASE_MANAGEMENT_TOKEN;
const ref = process.argv[2];
const file = process.argv[3];
const BATCH_BYTES = 60_000;
const BATCH_STATEMENTS = 60;

if (!token || !ref || !file) {
  console.error(
    "Usage: SUPABASE_MANAGEMENT_TOKEN=sbp_... node scripts/apply-sql-via-api.ts <ref> <file.sql>",
  );
  process.exit(1);
}

/**
 * A single wide INSERT (answers, base64 signatures) can be megabytes, and the
 * Management API rejects oversized bodies with 413. Split it on tuple
 * boundaries so each piece stays small.
 */
function splitInsert(stmt: string, maxBytes: number): string[] {
  const body = stripLeadingComments(stmt);
  const header = body.match(/^INSERT\s+INTO\s+[\s\S]*?\s+VALUES\s*/i);
  if (!header) return [stmt];
  const prefix = header[0];
  const rest = body.slice(prefix.length);
  const tuples: string[] = [];
  let depth = 0;
  let inString = false;
  let start = -1;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (inString) {
      if (ch === "'") {
        if (rest[i + 1] === "'") {
          i++;
          continue;
        }
        inString = false;
      }
      continue;
    }
    if (ch === "'") inString = true;
    else if (ch === "(") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0 && start >= 0) tuples.push(rest.slice(start, i + 1));
    }
  }
  if (tuples.length < 2) return [stmt];
  const out: string[] = [];
  let current: string[] = [];
  let size = prefix.length;
  for (const tuple of tuples) {
    if (current.length > 0 && size + tuple.length + 2 > maxBytes) {
      out.push(prefix + current.join(",\n") + ";");
      current = [];
      size = prefix.length;
    }
    current.push(tuple);
    size += tuple.length + 2;
  }
  if (current.length > 0) out.push(prefix + current.join(",\n") + ";");
  return out;
}

const MAX_STATEMENT_BYTES = 60_000;
const statements = splitStatements(await readFile(file, "utf8"))
  .map((s) => s.text.trim())
  .filter((text) => stripLeadingComments(text).length > 0)
  .flatMap((text) =>
    text.length > MAX_STATEMENT_BYTES ? splitInsert(text, MAX_STATEMENT_BYTES) : [text],
  );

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
  let lastError: unknown;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      const body = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 500)}`);
      return body;
    } catch (err) {
      lastError = err;
      const retryable = !/^4\d\d /.test(String((err as Error).message));
      if (!retryable || attempt === 4) break;
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  throw lastError;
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
