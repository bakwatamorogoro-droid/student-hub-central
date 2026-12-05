#!/usr/bin/env node
/**
 * Rehearsal for a big sitting, without writing a single row.
 *
 * Sends the reads a student's browser sends when a paper opens, at whatever
 * concurrency you ask for, and reports what came back. Point it at a real exam id
 * and real reg numbers (or any regs — a miss is still a measured round trip) and
 * it tells you the ceiling of *your* Supabase plan instead of guessing from mine.
 *
 *   node scripts/loadtest-start.mjs --exam <uuid> --regs regs.txt --concurrency 200
 *
 * `regs.txt` is one reg number per line. Without it the script reuses the regs it
 * finds in `--exam`, so it can run with no arguments beyond the exam id.
 *
 * Reads only. Nothing is inserted, updated or deleted, so it is safe against
 * production — but a big number is still load, so run it when the system is quiet.
 */

import { readFileSync } from "node:fs";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i].replace(/^--/, "");
  args.set(key, process.argv[i + 1]);
}

const base = (args.get("url") ?? process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = args.get("key") ?? process.env.SUPABASE_KEY ?? "";
const examId = args.get("exam") ?? "";
const concurrency = Number(args.get("concurrency") ?? 100);
const students = Number(args.get("students") ?? 1000);
const timeoutMs = Number(args.get("timeout") ?? 30000);

if (!base || !key || !examId) {
  console.error(
    "usage: node scripts/loadtest-start.mjs --url <supabase> --key <anon> --exam <uuid> [--regs file] [--students N] [--concurrency N]",
  );
  process.exit(2);
}

const headers = { apikey: key, Authorization: `Bearer ${key}` };

async function timed(path) {
  const started = performance.now();
  try {
    const res = await fetch(`${base}${path}`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.arrayBuffer();
    return { ms: performance.now() - started, status: res.status };
  } catch (e) {
    return { ms: performance.now() - started, status: 0, error: String(e) };
  }
}

// The reads the exam page issues before the student can start: roster row, paper,
// settings, questions, and the "have I already sat this" check.
function startPath(reg) {
  return [
    `/rest/v1/students?select=*&reg_no=eq.${encodeURIComponent(reg)}&limit=1`,
    `/rest/v1/exams?select=*&id=eq.${examId}&limit=1`,
    `/rest/v1/app_settings?select=*&limit=1`,
    `/rest/v1/questions?select=*&exam_id=eq.${examId}&order=position.asc`,
    `/rest/v1/submissions?select=id,submitted_at&exam_id=eq.${examId}&reg_no=eq.${encodeURIComponent(reg)}&limit=1`,
  ];
}

async function loadRegs() {
  const file = args.get("regs");
  if (file) {
    return readFileSync(file, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  }
  const res = await fetch(
    `${base}/rest/v1/submissions?select=reg_no&exam_id=eq.${examId}&limit=1000`,
    { headers },
  );
  const rows = await res.json();
  return rows.map((r) => r.reg_no).filter(Boolean);
}

const regs = await loadRegs();
if (regs.length === 0) {
  console.error("no reg numbers to work with — pass --regs or use an exam that has submissions");
  process.exit(2);
}

const jobs = [];
for (let i = 0; i < students; i++) {
  const reg = regs[i % regs.length];
  for (const path of startPath(reg)) jobs.push(path);
}

console.log(
  `start path: ${students} students -> ${jobs.length} requests, concurrency ${concurrency}`,
);

const startedAt = performance.now();
const latencies = [];
let errors = 0;
let next = 0;

async function worker() {
  while (next < jobs.length) {
    const path = jobs[next++];
    const r = await timed(path);
    latencies.push(r.ms);
    if (r.status !== 200) errors++;
  }
}

await Promise.all(Array.from({ length: concurrency }, worker));
const seconds = (performance.now() - startedAt) / 1000;

latencies.sort((a, b) => a - b);
const at = (p) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))];

console.log(`requests : ${jobs.length}`);
console.log(`seconds  : ${seconds.toFixed(1)}`);
console.log(`rate     : ${(jobs.length / seconds).toFixed(0)} req/s`);
console.log(`p50      : ${at(0.5).toFixed(0)} ms`);
console.log(`p95      : ${at(0.95).toFixed(0)} ms`);
console.log(`p99      : ${at(0.99).toFixed(0)} ms`);
console.log(`errors   : ${errors}`);

const perStudent = jobs.length / students;
const cohort = (students * perStudent) / (jobs.length / seconds);
console.log(`\n${students} students at this rate would take ${cohort.toFixed(1)} s to all get in.`);
if (errors > 0) process.exitCode = 1;
