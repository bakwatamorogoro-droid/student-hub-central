/**
 * Rewrites a `pg_dump` taken from Supabase so it can be restored into a plain
 * Postgres such as Neon.
 *
 * A Supabase dump is tied to Supabase the platform, not to our tables:
 *   - it creates and grants to `anon`, `authenticated`, `service_role`,
 *     `supabase_admin`, roles Neon does not have;
 *   - it sets `OWNER TO` on every object;
 *   - it creates the `auth`, `storage`, `extensions`, `realtime`, … schemas and
 *     extensions Neon does not ship (`pg_graphql`, `pg_net`, `pgsodium`,
 *     `pg_cron`);
 *   - it enables RLS with 77 policies that call `auth.uid()`. Neon has no
 *     GoTrue, so those functions do not exist and, worse, an RLS table with no
 *     usable policy denies every row.
 *
 * Everything in `public` is kept. `COPY … FROM stdin` blocks are turned into
 * `INSERT`s so the result runs through `psql`, the Neon SQL editor, or the
 * `postgres` driver alike.
 */

const SUPABASE_SCHEMAS = [
  "auth",
  "storage",
  "extensions",
  "graphql",
  "graphql_public",
  "realtime",
  "supabase_migrations",
  "supabase_functions",
  "vault",
  "net",
  "pgbouncer",
];

/** Extensions Neon provides; the rest are Supabase-only. */
const KEPT_EXTENSIONS = [
  "plpgsql",
  "pgcrypto",
  "uuid-ossp",
  "citext",
  "pg_trgm",
  "btree_gin",
  "btree_gist",
  "hstore",
  "unaccent",
  "tablefunc",
];

const KEPT_SCHEMA = new Set(SUPABASE_SCHEMAS);
const INSERT_BATCH = 200;

export type RemovedStatement = { kind: string; head: string };

/**
 * "postgres" strips everything Supabase-specific (Neon and other plain
 * Postgres). "supabase" keeps policies, RLS switches and grants, because a
 * Supabase project has `auth.uid()` and the `anon`/`authenticated` roles that
 * make them work — only the objects Supabase already owns are dropped.
 */
export type DumpMode = "postgres" | "supabase";

const head = (stmt: string) => stmt.replace(/\s+/g, " ").trim().slice(0, 120);

/**
 * `pg_dump` puts `-- Name: …; Type: …` above every object, so a statement
 * rarely starts with its keyword. Classification has to look past those.
 */
export function stripLeadingComments(text: string): string {
  let out = text.trimStart();
  for (;;) {
    if (out.startsWith("--")) {
      const end = out.indexOf("\n");
      if (end === -1) return "";
      out = out.slice(end + 1).trimStart();
      continue;
    }
    if (out.startsWith("/*")) {
      const end = out.indexOf("*/");
      if (end === -1) return "";
      out = out.slice(end + 2).trimStart();
      continue;
    }
    return out;
  }
}

const schemaOf = (name: string) => {
  const clean = name.replace(/"/g, "");
  const dot = clean.indexOf(".");
  return dot === -1 ? "" : clean.slice(0, dot).toLowerCase();
};

/** Why a statement must not run on Neon, or null when it is fine. */
function dropReason(stmt: string, mode: DumpMode = "postgres"): string | null {
  const s = stripLeadingComments(stmt);

  if (
    mode === "supabase"
      ? /^(CREATE|DROP)\s+ROLE\b/i.test(s)
      : /^(CREATE|ALTER|DROP)\s+ROLE\b/i.test(s)
  )
    return "role";
  if (/^(GRANT|REVOKE)\b/i.test(s)) return mode === "postgres" ? "privilege" : null;
  if (/\bOWNER\s+TO\b/i.test(s)) return "owner";
  if (/^ALTER\s+DEFAULT\s+PRIVILEGES/i.test(s)) return mode === "postgres" ? "privilege" : null;
  if (/^(CREATE|ALTER|DROP)\s+EVENT\s+TRIGGER/i.test(s)) return "event trigger";
  if (/^SET\s+transaction_timeout/i.test(s)) return "pg17-only setting";

  const extension = s.match(/^CREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([\w-]+)"?/i);
  if (extension && !KEPT_EXTENSIONS.includes(extension[1].toLowerCase())) {
    return `extension ${extension[1]}`;
  }
  if (/^COMMENT\s+ON\s+EXTENSION/i.test(s)) return "extension comment";

  const schemaDecl = s.match(/^CREATE\s+SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([\w]+)"?/i);
  if (schemaDecl && KEPT_SCHEMA.has(schemaDecl[1].toLowerCase())) return "supabase schema";

  if (mode === "postgres") {
    if (/\b(ENABLE|DISABLE|FORCE)\s+ROW\s+LEVEL\s+SECURITY\b/i.test(s)) return "row level security";
    if (/^(CREATE|ALTER|DROP)\s+POLICY\b/i.test(s)) return "policy";
  }
  if (mode === "postgres" && /\bauth\.(uid|role|jwt|email)\(\)/i.test(s)) return "auth function";

  // Objects inside a schema Neon does not have, e.g. `CREATE TABLE auth.users`.
  const object = s.match(
    /^(?:CREATE(?:\s+OR\s+REPLACE)?|ALTER|DROP|COMMENT\s+ON|TRUNCATE)\s+(?:\w+\s+){0,4}?(?:IF\s+(?:NOT\s+)?EXISTS\s+)?"?([\w]+)"?\."?([\w]+)"?/i,
  );
  if (object && KEPT_SCHEMA.has(object[1].toLowerCase())) return "supabase object";

  // A trigger or function that calls into a Supabase schema by name.
  if (mode === "postgres") {
    const callsSupabase = SUPABASE_SCHEMAS.some((name) =>
      new RegExp(`\\b${name}\\.[\\w"]`, "i").test(s.replace(/^SET\s+/i, "")),
    );
    if (callsSupabase && !/^INSERT|^UPDATE|^DELETE|^SELECT/i.test(s)) return "supabase reference";
  }

  return null;
}

/** `\N` is NULL, `\t` a tab, `\n` a newline, `\\` a backslash; the rest is literal. */
function copyField(raw: string): string | null {
  if (raw === "\\N") return null;
  return raw
    .replace(/\\(\\|t|n|r|b|f|v)/g, (_, c: string) => {
      const map: Record<string, string> = {
        "\\": "\\",
        t: "\t",
        n: "\n",
        r: "\r",
        b: "\b",
        f: "\f",
        v: "\v",
      };
      return map[c] ?? c;
    })
    .replace(/\\x([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

const literal = (value: string | null) =>
  value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`;

/** `COPY public.students (a, b) FROM stdin;` + its data → a run of INSERTs. */
function copyToInserts(statement: string, data: string[]): string | null {
  const header = stripLeadingComments(statement).match(
    /^COPY\s+"?([\w]+)"?\."?([\w]+)"?\s*(\(([^)]*)\))?\s*FROM\s+stdin\s*;?$/i,
  );
  if (!header) return null;
  const [, schema, table, , columns] = header;
  const target = `"${schema}"."${table}"`;
  const cols = columns
    ? ` (${columns
        .split(",")
        .map((c) => {
          const name = c.trim();
          return name.startsWith('"') ? name : `"${name}"`;
        })
        .join(", ")})`
    : "";

  const rows: string[] = [];
  for (const line of data) {
    if (line === "") continue;
    const values = line.split("\t").map((field) => literal(copyField(field)));
    rows.push(`(${values.join(", ")})`);
  }
  if (rows.length === 0) return `-- ${target}: copied block was empty`;

  const chunks: string[] = [];
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const batch = rows.slice(i, i + INSERT_BATCH);
    chunks.push(`INSERT INTO ${target}${cols} VALUES\n${batch.join(",\n")};`);
  }
  return chunks.join("\n\n");
}

type Token = { text: string; copy: string[] | null };

/** Splits a dump into statements, keeping COPY data with its statement. */
export function splitStatements(input: string): Token[] {
  const tokens: Token[] = [];
  let buf = "";
  let i = 0;
  let state: "normal" | "single" | "double" | "line" | "block" = "normal";
  let dollarTag: string | null = null;

  const push = (copy: string[] | null = null) => {
    if (buf.trim()) tokens.push({ text: buf, copy });
    buf = "";
  };

  // psql meta-commands (`\connect`, `\restrict …`) are not SQL and are dropped.
  const skipMeta = () => {
    while (i < input.length && input[i] !== "\n") i++;
  };

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (state === "line") {
      buf += ch;
      if (ch === "\n") state = "normal";
      i++;
      continue;
    }
    if (state === "block") {
      buf += ch;
      if (ch === "*" && next === "/") {
        buf += next;
        i += 2;
        state = "normal";
        continue;
      }
      i++;
      continue;
    }
    if (state === "single") {
      buf += ch;
      if (ch === "'" && next === "'") {
        buf += next;
        i += 2;
        continue;
      }
      if (ch === "'") state = "normal";
      i++;
      continue;
    }
    if (state === "double") {
      buf += ch;
      if (ch === '"' && next === '"') {
        buf += next;
        i += 2;
        continue;
      }
      if (ch === '"') state = "normal";
      i++;
      continue;
    }

    // state === "normal"
    if (dollarTag) {
      if (input.startsWith(dollarTag, i)) {
        buf += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      buf += ch;
      i++;
      continue;
    }

    // psql meta-commands (`\restrict`, `\connect`) sit at the start of a line
    // and are not SQL; they must go even when comments precede them.
    if (ch === "\\" && (i === 0 || input[i - 1] === "\n")) {
      skipMeta();
      continue;
    }
    if (ch === "-" && next === "-") {
      state = "line";
      buf += ch;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      state = "block";
      buf += ch;
      i++;
      continue;
    }
    if (ch === "'") {
      state = "single";
      buf += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      state = "double";
      buf += ch;
      i++;
      continue;
    }
    if (ch === "$") {
      const tag = input.slice(i).match(/^\$[A-Za-z_0-9]*\$/);
      if (tag) {
        dollarTag = tag[0];
        buf += tag[0];
        i += tag[0].length;
        continue;
      }
    }
    if (ch === ";") {
      buf += ch;
      if (/^COPY\b[\s\S]*FROM\s+stdin\s*;?\s*$/i.test(stripLeadingComments(buf))) {
        const statement = buf;
        buf = "";
        // The data runs to a line holding only `\.`.
        const rest = input.slice(i + 1);
        const end = rest.search(/^\\\.\s*$/m);
        const block = end === -1 ? rest : rest.slice(0, end);
        const consumed = end === -1 ? rest.length : end + rest.slice(end).search(/\n/);
        const data = block.replace(/\r/g, "").split("\n").slice(1);
        if (data.length > 0 && data[data.length - 1] === "") data.pop();
        tokens.push({ text: statement, copy: data });
        i = i + 1 + (consumed === -1 ? rest.length : consumed + 1);
        continue;
      }
      push();
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  push();
  return tokens;
}

export function sanitizeSupabaseDump(
  input: string,
  mode: DumpMode = "postgres",
): {
  sql: string;
  removed: RemovedStatement[];
  insertedBlocks: number;
} {
  const removed: RemovedStatement[] = [];
  const out: string[] = [];
  let insertedBlocks = 0;

  out.push(
    "-- Restored from a Supabase dump, rewritten for a plain Postgres (Neon).",
    "-- Supabase roles, schemas, extensions and RLS policies are removed; public data is kept.",
    "",
  );

  for (const token of splitStatements(input)) {
    const reason = dropReason(token.text, mode);
    if (reason) {
      removed.push({ kind: reason, head: head(token.text) });
      continue;
    }
    if (token.copy) {
      const inserts = copyToInserts(token.text, token.copy);
      if (inserts) {
        out.push(inserts);
        insertedBlocks++;
      } else {
        removed.push({ kind: "unreadable copy block", head: head(token.text) });
      }
      continue;
    }
    out.push(token.text.trim().endsWith(";") ? token.text.trim() : `${token.text.trim()};`);
  }

  return { sql: out.join("\n\n"), removed, insertedBlocks };
}

/** Counts for the report, grouped by why a statement was dropped. */
export function summariseRemoved(removed: RemovedStatement[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const item of removed) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

export { schemaOf };
