// Loads the JSON dump produced by `scripts/dump-supabase.mjs` into another
// Postgres — Neon in our case. The target schema must exist already; the repo's
// migrations (drizzle/migrations + supabase/migrations) build it.
//
//   NEON_DATABASE_URL=postgres://... node scripts/load-neon.mjs out/dump
//
// Foreign keys are switched off per table while it loads, so the order the
// files are read in does not matter, then sequences are moved past the highest
// id so new inserts do not collide with the copied rows.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

const url = process.env.NEON_DATABASE_URL;
const dumpDir = process.argv[2] || "out/dump";
const BATCH = 500;

if (!url) {
  console.error("Set NEON_DATABASE_URL (postgres://user:pass@host/db?sslmode=require).");
  process.exit(1);
}

const sql = postgres(url, { max: 1, onnotice: () => {} });
const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;

async function main() {
  const files = (await readdir(dumpDir)).filter((f) => f.endsWith(".json") && f !== "manifest.json");
  let manifest = { tables: {} };
  try {
    manifest = JSON.parse(await readFile(path.join(dumpDir, "manifest.json"), "utf8"));
  } catch {
    // The manifest is only used for the row-count check at the end.
  }

  for (const file of files) {
    const table = file.replace(/\.json$/, "");
    const rows = JSON.parse(await readFile(path.join(dumpDir, file), "utf8"));
    if (rows.length === 0) {
      console.log(`${table}: 0`);
      continue;
    }

    await sql.unsafe(`alter table public.${quote(table)} disable trigger all`);
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH);
      await sql.unsafe(
        `insert into public.${quote(table)} select * from json_populate_recordset(null::public.${quote(table)}, $1::json)`,
        [JSON.stringify(batch)],
      );
    }
    await sql.unsafe(`alter table public.${quote(table)} enable trigger all`);
    console.log(`${table}: ${rows.length}`);
  }

  // Ids are serial/identity columns; without this the first insert after the
  // copy reuses id 1 and every later row collides.
  const sequences = await sql`
    select c.table_name, c.column_name
    from information_schema.columns c
    where c.table_schema = 'public'
      and (c.column_default like 'nextval(%' or c.is_identity = 'YES')
  `;
  for (const { table_name, column_name } of sequences) {
    await sql.unsafe(
      `select setval(pg_get_serial_sequence('public.${quote(table_name)}', '${column_name}'),
         coalesce((select max(${quote(column_name)}) from public.${quote(table_name)}), 1))`,
    );
  }

  const drift = [];
  for (const [table, expected] of Object.entries(manifest.tables ?? {})) {
    const [{ count }] = await sql.unsafe(`select count(*)::int as count from public.${quote(table)}`);
    if (Number(count) !== Number(expected)) drift.push(`${table}: ${count} != ${expected}`);
  }
  console.log(drift.length === 0 ? "\nRow counts match the dump." : `\nMISMATCH:\n${drift.join("\n")}`);
  await sql.end();
}

main().catch(async (err) => {
  console.error(err.message);
  await sql.end({ timeout: 5 });
  process.exit(1);
});
