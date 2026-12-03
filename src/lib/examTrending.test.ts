import { test } from "node:test";
import assert from "node:assert/strict";

import { barWidth, buildTrending, formatShare, TRENDING_LIMIT } from "./examTrending.ts";

const exams = [
  { id: "a", title: "QUR'AN STUDIES (IS110)", test_number: 1, start_time: "2026-05-20T09:00:00Z" },
  { id: "b", title: "HADITH STUDIES (IS120)", test_number: 2, start_time: "2026-06-20T09:00:00Z" },
  { id: "c", title: "FIQH (IS130)", test_number: 3, start_time: "2026-07-20T09:00:00Z" },
];

test("the busiest test leads and every entry is ranked from 1", () => {
  const { entries } = buildTrending(exams, { a: 40, b: 120, c: 60 });
  assert.deepEqual(
    entries.map((e) => [e.rank, e.key, e.count]),
    [
      [1, "b", 120],
      [2, "c", 60],
      [3, "a", 40],
    ],
  );
});

test("an exam nobody finished is not ranked", () => {
  const { entries } = buildTrending(exams, { a: 0, b: 5, c: 0 });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].key, "b");
});

test("a missing count is treated as zero, not as NaN", () => {
  const { entries, total } = buildTrending(exams, { b: 7 });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].count, 7);
  assert.equal(total, 7);
});

test("the share is of every submission, not just the ranked ones", () => {
  // a, b and c are all listed, but the limit cuts the list while the total
  // still counts all three.
  const { entries, total } = buildTrending(exams, { a: 25, b: 50, c: 25 }, 1);
  assert.equal(entries.length, 1);
  assert.equal(total, 100);
  assert.equal(entries[0].share, 0.5);
});

test("an empty history produces no rows and no division by zero", () => {
  const { entries, total } = buildTrending([], {});
  assert.deepEqual(entries, []);
  assert.equal(total, 0);
});

test("the list stops at the limit", () => {
  const many = Array.from({ length: TRENDING_LIMIT + 3 }, (_, i) => ({
    id: `e${i}`,
    title: `EXAM ${i} (IS${200 + i})`,
  }));
  const counts = Object.fromEntries(many.map((e, i) => [e.id, i + 1]));
  assert.equal(buildTrending(many, counts).entries.length, TRENDING_LIMIT);
});

test("the name is the course code, so the row is readable at a glance", () => {
  const { entries } = buildTrending(exams, { a: 3 });
  assert.equal(entries[0].name, "IS110");
});

test("a share formats as a whole percentage", () => {
  assert.equal(formatShare(0.5), "50%");
  assert.equal(formatShare(0.333), "33%");
  assert.equal(formatShare(1), "100%");
  assert.equal(formatShare(0), "0%");
});

test("a share outside 0-1 is clamped rather than printed", () => {
  assert.equal(formatShare(-0.2), "0%");
  assert.equal(formatShare(3), "100%");
});

test("the leader fills the track and the rest scale to it", () => {
  assert.equal(barWidth(120, 120), 1);
  assert.equal(barWidth(60, 120), 0.5);
  assert.equal(barWidth(0, 120), 0);
});

test("a zero or unreadable leader leaves an empty bar instead of NaN", () => {
  assert.equal(barWidth(10, 0), 0);
  assert.equal(barWidth(10, Number.NaN), 0);
  assert.equal(barWidth(Number.NaN, 10), 0);
});
