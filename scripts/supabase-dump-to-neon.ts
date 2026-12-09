// Rewrites a Supabase `pg_dump` so a plain Postgres (Neon) can take it.
//
//   node scripts/supabase-dump-to-neon.ts backup.sql
//   node scripts/supabase-dump-to-neon.ts backup.sql neon.sql
//
// Writes `neon.sql` next to the input plus a `.report.txt` listing every
// statement that was dropped and why, so nothing disappears silently.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { sanitizeSupabaseDump, summariseRemoved } from "../src/lib/neonDump.ts";

const input = process.argv[2];
if (!input) {
  console.error("Usage: node scripts/supabase-dump-to-neon.ts <supabase-dump.sql> [out.sql]");
  process.exit(1);
}

const target = process.argv.includes("--supabase") ? "supabase" : "postgres";
const output =
  process.argv[3] && !process.argv[3].startsWith("--")
    ? process.argv[3]
    : input.replace(/\.sql$/i, "") + ".neon.sql";
const raw = await readFile(input, "utf8");

if (raw.startsWith("PGDMP")) {
  console.error(
    "This is a custom-format dump, not plain SQL. Convert it first:\n" +
      "  pg_restore --no-owner --no-privileges --schema-only -f schema.sql " +
      path.basename(input) +
      "\n  pg_restore --no-owner --no-privileges --data-only -f data.sql " +
      path.basename(input) +
      "\n  (pg_restore ships with postgresql-client; then run this script on both files)",
  );
  process.exit(2);
}

const { sql, removed, insertedBlocks } = sanitizeSupabaseDump(raw, target);
await writeFile(output, sql);

const counts = summariseRemoved(removed);
const lines = [
  `Input:  ${input} (target: ${target})`,
  `Output: ${output}`,
  `COPY blocks turned into INSERTs: ${insertedBlocks}`,
  "",
  "Dropped statements:",
  ...counts.map(([kind, n]) => `  ${String(n).padStart(4)}  ${kind}`),
  "",
  "Examples:",
  ...counts.map(([kind]) => `  ${kind}: ${removed.find((r) => r.kind === kind)?.head ?? ""}`),
];
await writeFile(`${output}.report.txt`, lines.join("\n"));

console.log(lines.join("\n"));
console.log(`\nNow run: psql "$NEON_DATABASE_URL" -v ON_ERROR_STOP=1 -f ${output}`);
