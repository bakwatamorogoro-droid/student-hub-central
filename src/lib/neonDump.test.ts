import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeSupabaseDump, summariseRemoved, splitStatements } from "./neonDump.ts";

const dump = `\\restrict abc123
SET statement_timeout = 0;
SET transaction_timeout = 0;
CREATE SCHEMA auth;
CREATE SCHEMA public;
CREATE EXTENSION IF NOT EXISTS "pg_graphql" WITH SCHEMA graphql;
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;
CREATE ROLE anon NOLOGIN;
ALTER ROLE anon SET search_path TO public;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE public.students (id serial PRIMARY KEY, reg_no text NOT NULL);
ALTER TABLE public.students OWNER TO postgres;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own" ON public.students FOR SELECT USING (auth.uid()::text = reg_no);
GRANT ALL ON TABLE public.students TO anon;
CREATE FUNCTION public.touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.id := NEW.id; RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE INSERT ON public.students FOR EACH ROW EXECUTE FUNCTION public.touch();
COPY public.students (id, reg_no) FROM stdin;
1\tMUM-2025-04-15495
2\t\\N
\\.
ALTER TABLE public.students ADD CONSTRAINT students_reg_no_key UNIQUE (reg_no);
`;

test("roles, grants and owners never reach Neon", () => {
  const { sql } = sanitizeSupabaseDump(dump);
  assert.doesNotMatch(sql, /CREATE ROLE|ALTER ROLE|OWNER TO|GRANT ALL/);
});

test("Supabase schemas and extensions are dropped, public objects kept", () => {
  const { sql } = sanitizeSupabaseDump(dump);
  assert.doesNotMatch(sql, /CREATE SCHEMA auth/);
  assert.doesNotMatch(sql, /pg_graphql/);
  assert.match(sql, /CREATE SCHEMA public/);
  assert.match(sql, /pgcrypto/);
  assert.match(sql, /CREATE TABLE public\.students/);
  assert.match(sql, /students_reg_no_key/);
});

test("RLS is removed because Neon has no auth.uid()", () => {
  const { sql } = sanitizeSupabaseDump(dump);
  assert.doesNotMatch(sql, /ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql, /CREATE POLICY/);
});

test("COPY blocks become INSERTs, NULL and tabs intact", () => {
  const { sql, insertedBlocks } = sanitizeSupabaseDump(dump);
  assert.equal(insertedBlocks, 1);
  assert.match(sql, /INSERT INTO "public"\."students" \("id", "reg_no"\) VALUES/);
  assert.match(sql, /\('1', 'MUM-2025-04-15495'\)/);
  assert.match(sql, /\('2', NULL\)/);
  assert.doesNotMatch(sql, /FROM stdin/);
});

test("a dollar-quoted function stays one statement", () => {
  const { sql } = sanitizeSupabaseDump(dump);
  assert.match(sql, /CREATE FUNCTION public\.touch\(\)[\s\S]*END \$\$;/);
  assert.match(sql, /CREATE TRIGGER touch/);
});

test("psql meta commands and pg17-only settings are dropped", () => {
  const { sql } = sanitizeSupabaseDump(dump);
  assert.doesNotMatch(sql, /\\restrict/);
  assert.doesNotMatch(sql, /transaction_timeout/);
  assert.match(sql, /SET statement_timeout/);
});

test("the report says why things went", () => {
  const counts = Object.fromEntries(summariseRemoved(sanitizeSupabaseDump(dump).removed));
  assert.ok(counts.role >= 2);
  assert.ok(counts.privilege >= 1);
  assert.ok(counts["supabase schema"] >= 1);
  assert.ok(counts["row level security"] >= 1);
  assert.ok(counts.policy >= 1);
});

test("splitStatements keeps semicolons inside strings and comments", () => {
  const tokens = splitStatements(
    `INSERT INTO public.a VALUES ('x;y'); -- a; comment\nINSERT INTO public.b VALUES (1);`,
  );
  assert.equal(tokens.length, 2);
  assert.match(tokens[0].text, /'x;y'/);
});

test("supabase mode keeps policies, RLS and grants", () => {
  const { sql } = sanitizeSupabaseDump(dump, "supabase");
  assert.match(sql, /CREATE POLICY "read own"/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /GRANT ALL ON TABLE public\.students TO anon/);
  assert.doesNotMatch(sql, /CREATE ROLE/);
  assert.doesNotMatch(sql, /CREATE SCHEMA auth/);
});

test("COPY headers with quoted column names keep one pair of quotes", () => {
  const tokens = splitStatements(`COPY public.questions (id, "position") FROM stdin;\n1\t2\n\\.\n`);
  assert.equal(tokens[0].copy?.length, 1);
});

test("pg_dump comments above a statement do not hide its keyword", () => {
  const tokens = splitStatements(
    `--\n-- Name: students; Type: TABLE\n--\nCREATE TABLE public.students (id int);\n--\n-- Data for Name: students\n--\nCOPY public.students (id) FROM stdin;\n1\n\\.\n`,
  );
  const nonEmpty = tokens.filter((t) => t.text.trim().length > 0);
  assert.equal(nonEmpty.length, 2);
  assert.equal(nonEmpty[1].copy?.length, 1);
});
