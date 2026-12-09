// Dumps every table in the `public` schema to one JSON file per table.
//
// It goes through the Supabase Management API (no database password needed):
//   SUPABASE_MANAGEMENT_TOKEN=sbp_... SUPABASE_PROJECT_REF=abcdefgh \
//     node scripts/dump-supabase.mjs out/dump
//
// The result is what `scripts/load-neon.mjs` reads. Files are written in pages
// so a table larger than one API response still comes out whole.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const token = process.env.SUPABASE_MANAGEMENT_TOKEN;
const ref = process.env.SUPABASE_PROJECT_REF;
const outDir = process.argv[2] || "out/dump";
const PAGE = 500;

if (!token || !ref) {
  console.error("Set SUPABASE_MANAGEMENT_TOKEN and SUPABASE_PROJECT_REF.");
  process.exit(1);
}

async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 300)}`);
  return JSON.parse(body);
}

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;

async function main() {
  await mkdir(outDir, { recursive: true });

  const tables = await sql(
    "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name",
  );
  const manifest = { project: ref, dumpedAt: new Date().toISOString(), tables: {} };

  for (const { table_name: table } of tables) {
    const rows = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = await sql(
        `select to_jsonb(t) as row from public.${quote(table)} t order by t.ctid limit ${PAGE} offset ${offset}`,
      );
      rows.push(...page.map((r) => r.row));
      if (page.length < PAGE) break;
    }
    await writeFile(path.join(outDir, `${table}.json`), JSON.stringify(rows));
    manifest.tables[table] = rows.length;
    console.log(`${table}: ${rows.length}`);
  }

  await writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`\nWrote ${Object.keys(manifest.tables).length} tables to ${outDir}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
