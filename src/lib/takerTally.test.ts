import { test } from "node:test";
import assert from "node:assert/strict";

import { tallyExamIds } from "./takerTally.ts";

test("every exam asked for is present, even with no takers", () => {
  const counts = tallyExamIds([], ["a", "b"]);
  assert.deepEqual(counts, { a: 0, b: 0 });
});

test("each row is counted against its own exam", () => {
  const counts = tallyExamIds([{ exam_id: "a" }, { exam_id: "a" }, { exam_id: "b" }], ["a", "b"]);
  assert.deepEqual(counts, { a: 2, b: 1 });
});

test("a row for an exam nobody asked about is ignored", () => {
  const counts = tallyExamIds([{ exam_id: "a" }, { exam_id: "zzz" }], ["a"]);
  assert.deepEqual(counts, { a: 1 });
});

test("a row with no exam id is skipped instead of landing in a null bucket", () => {
  const counts = tallyExamIds([{ exam_id: null }, { exam_id: "a" }], ["a"]);
  assert.deepEqual(counts, { a: 1 });
});

test("paging accumulates rather than restarting", () => {
  const first = tallyExamIds([{ exam_id: "a" }], ["a", "b"]);
  const second = tallyExamIds([{ exam_id: "b" }, { exam_id: "b" }], ["a", "b"], first);
  assert.deepEqual(second, { a: 1, b: 2 });
});

test("an empty page leaves the running totals alone", () => {
  const first = tallyExamIds([{ exam_id: "a" }], ["a"]);
  assert.deepEqual(tallyExamIds([], ["a"], first), { a: 1 });
});
