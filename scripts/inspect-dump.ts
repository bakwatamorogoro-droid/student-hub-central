// Reads a Supabase dump and prints a summary — no data, just shape.
//
//   node scripts/inspect-dump.ts backup.sql
//
// Useful when the file cannot be shared: the output says which schemas are in
// it, what each table holds, and whether it carries schema or only data.

import { readFile } from "node:fs/promises";
import { splitStatements, stripLeadingComments } from "../src/lib/neonDump.ts";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/inspect-dump.ts <dump.sql>");
  process.exit(1);
}

const text = await readFile(file, "utf8");
if (text.startsWith("PGDMP")) {
  console.log("Custom-format dump (PGDMP). Expand it with pg_restore first:");
  console.log("  pg_restore --no-owner --no-privileges -f backup.sql backup.dump");
  process.exit(0);
}

const tokens = splitStatements(text);
const schemas = new Set<string>();
const tables = new Map<string, number>();
const counts = { policies: 0, roles: 0, grants: 0, owners: 0, rlsSwitches: 0 };
const extensions = new Set<string>();
let schemaObjects = 0;

for (const token of tokens) {
  const stmt = stripLeadingComments(token.text);
  const table = stmt.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?\."?(\w+)"?/i);
  if (table) {
    schemas.add(table[1].toLowerCase());
    tables.set(`${table[1]}.${table[2]}`, 0);
    schemaObjects++;
  }
  const index = stmt.match(
    /^(?:CREATE\s+(?:UNIQUE\s+)?INDEX|ALTER\s+TABLE)[\s\S]*?\bON\s+"?(\w+)"?\."?(\w+)"?/i,
  );
  if (index && !/^CREATE\s+TABLE/i.test(stmt)) {
    schemas.add(index[1].toLowerCase());
    schemaObjects++;
  }
  const copy = token.copy && stmt.match(/^COPY\s+"?(\w+)"?\."?(\w+)"?/i);
  if (copy) {
    schemas.add(copy[1].toLowerCase());
    const key = `${copy[1]}.${copy[2]}`;
    tables.set(key, (tables.get(key) ?? 0) + token.copy!.filter((l) => l !== "").length);
  }
  if (/ROW\s+LEVEL\s+SECURITY/i.test(stmt)) counts.rlsSwitches++;
  if (/^CREATE\s+POLICY/i.test(stmt)) counts.policies++;
  if (/^(CREATE|ALTER)\s+ROLE/i.test(stmt)) counts.roles++;
  if (/^(GRANT|REVOKE)/i.test(stmt)) counts.grants++;
  if (/\bOWNER\s+TO\b/i.test(stmt)) counts.owners++;
  const ext = stmt.match(/^CREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([\w-]+)"?/i);
  if (ext) extensions.add(ext[1].toLowerCase());
}

const total = [...tables.values()].reduce((a, b) => a + b, 0);
console.log(
  `File: ${file} (${(text.length / 1024 / 1024).toFixed(1)} MB, ${tokens.length} statements)`,
);
console.log(`Schemas present: ${[...schemas].sort().join(", ") || "none"}`);
console.log(`Tables created: ${schemaObjects} (in ${[...schemas].sort().join(", ")})`);
console.log(`Rows copied: ${total}`);
console.log("");
console.log("Tables (rows):");
for (const [name, rows] of [...tables].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${name.padEnd(34)} ${String(rows).padStart(7)}`);
}
console.log("");
console.log(
  `Policies: ${counts.policies} · RLS switches: ${counts.rlsSwitches} · Roles: ${counts.roles} · Grants: ${counts.grants} · Owners: ${counts.owners}`,
);
console.log(`Extensions: ${[...extensions].join(", ") || "none"}`);
console.log("");
console.log(
  total === 0
    ? "No data found — this looks like a schema-only dump."
    : schemaObjects === 0
      ? "No CREATE TABLE found — this looks like a data-only dump; the schema must come from migrations."
      : "Schema and data are both present.",
);
