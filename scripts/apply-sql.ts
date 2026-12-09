// Runs an SQL file against Neon, one statement at a time, in a transaction.
// Used when `psql` is not installed — Neon's own SQL editor chokes on large
// dumps, this does not.
//
//   NEON_DATABASE_URL=postgres://... node scripts/apply-sql.ts neon.sql

import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { splitStatements } from "../src/lib/neonDump.ts";

const url = process.env.NEON_DATABASE_URL;
const file = process.argv[2];

if (!url || !file) {
  console.error("Usage: NEON_DATABASE_URL=postgres://... node scripts/apply-sql.ts <file.sql>");
  process.exit(1);
}

const text = await readFile(file, "utf8");
const statements = splitStatements(text).filter((s) => s.text.trim() && !s.copy);
const sql = postgres(url, { max: 1, onnotice: () => {} });

let done = 0;
try {
  await sql.begin(async (tx) => {
    for (const statement of statements) {
      try {
        await tx.unsafe(statement.text);
      } catch (err) {
        console.error(`\nFailed at statement ${done + 1} of ${statements.length}:`);
        console.error(statement.text.replace(/\s+/g, " ").slice(0, 300));
        throw err;
      }
      done++;
      if (done % 50 === 0) console.log(`${done}/${statements.length}`);
    }
  });
  console.log(`Applied ${done} statements from ${file}.`);
} finally {
  await sql.end({ timeout: 5 });
}
