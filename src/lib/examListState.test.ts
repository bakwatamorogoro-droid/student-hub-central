import { test } from "node:test";
import assert from "node:assert/strict";
import { examListState, SKELETON_CARDS, type ExamListInput } from "./examListState.ts";

const base: ExamListInput = {
  identified: true,
  loading: false,
  visibleCount: 0,
  totalCount: 0,
  filtered: false,
};

const state = (over: Partial<ExamListInput> = {}) => examListState({ ...base, ...over });

test("a student who has not identified sees the identity prompt, not 'no exams'", () => {
  assert.equal(state({ identified: false }).kind, "needs_identity");
  // Even if rows are already loaded and visible.
  assert.equal(state({ identified: false, visibleCount: 3, totalCount: 3 }).kind, "needs_identity");
});

test("loading wins over an empty list — this is the bug that flashed 'Hakuna mtihani'", () => {
  // The array is empty at mount and non-empty a moment later. If `empty_all`
  // were reachable here, every visit would flash the wrong message.
  assert.equal(state({ loading: true }).kind, "loading");
  assert.equal(state({ loading: true, totalCount: 0, visibleCount: 0 }).kind, "loading");
});

test("loading wins even when rows have already arrived", () => {
  // A refresh after a filter change keeps the old rows on screen; the state is
  // still "loading", so no stale empty message may appear.
  assert.equal(state({ loading: true, visibleCount: 4, totalCount: 4 }).kind, "loading");
});

test("a failed fetch does not claim the teacher scheduled nothing", () => {
  assert.equal(state({ failed: true }).kind, "failed");
  assert.equal(state({ failed: true, loading: false }).kind, "failed");
});

test("a filter that matches nothing is told apart from an empty schedule", () => {
  assert.equal(state({ filtered: true, totalCount: 5 }).kind, "empty_filter");
  assert.equal(state({ filtered: true, totalCount: 0 }).kind, "empty_all");
});

test("an unfiltered empty list is the real 'nothing scheduled' state", () => {
  assert.equal(state({ totalCount: 0 }).kind, "empty_all");
});

test("rows to show means ready, whatever the filter says", () => {
  assert.equal(state({ visibleCount: 1, totalCount: 9 }).kind, "ready");
  assert.equal(state({ visibleCount: 1, totalCount: 9, filtered: true }).kind, "ready");
});

test("a filter that matches nothing but hides rows behind it is not 'empty_all'", () => {
  // Regression guard: `filtered` alone is not enough. Without the total, an
  // empty Test 3 tab would read as though the whole site had no exams.
  assert.notEqual(state({ filtered: true, totalCount: 12 }).kind, "empty_all");
});

test("skeleton count is even, so the grid keeps two full rows", () => {
  assert.equal(SKELETON_CARDS % 2, 0);
  assert.ok(SKELETON_CARDS >= 2);
});
