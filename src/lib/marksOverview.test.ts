import assert from "node:assert/strict";
import test from "node:test";
import { marksOverview, splitBands } from "./marksOverview.ts";

test("a 15-mark paper splits at ten", () => {
  const bands = splitBands([15, 14, 12, 10, 9, 7, 3], 15);
  assert.deepEqual(
    bands.map((b) => [b.from, b.to, b.count]),
    [
      [10, 15, 4],
      [0, 9, 3],
    ],
  );
  assert.equal(bands[0].pct, 57.1);
  assert.equal(bands[1].pct, 42.9);
});

test("nobody sat the paper", () => {
  const bands = splitBands([], 15);
  assert.deepEqual(
    bands.map((b) => b.count),
    [0, 0],
  );
  assert.equal(bands[0].pct, 0);
});

test("a mark exactly on the line counts as high", () => {
  assert.equal(splitBands([10], 15)[0].count, 1);
  assert.equal(splitBands([9.5], 15)[1].count, 1);
});

test("twenty marks split at fourteen", () => {
  const bands = splitBands([20, 14, 13], 20);
  assert.deepEqual(
    bands.map((b) => [b.from, b.to, b.count]),
    [
      [14, 20, 2],
      [0, 13, 1],
    ],
  );
});

test("the overview counts who never submitted", () => {
  const o = marksOverview({ scores: [14, 12, 8], maxScore: 15, expected: 9, takers: 3 });
  assert.equal(o.takers, 3);
  assert.equal(o.expected, 9);
  assert.equal(o.missing, 6);
  assert.equal(o.average, 11.3);
  assert.equal(o.highest, 14);
});

test("a missing roll leaves the absentee count unknown", () => {
  const o = marksOverview({ scores: [10], maxScore: 15, expected: null, takers: 1 });
  assert.equal(o.missing, null);
});

test("more takers than the roll never gives a negative count", () => {
  const o = marksOverview({ scores: [10], maxScore: 15, expected: 1, takers: 4 });
  assert.equal(o.missing, 0);
});

test("a paper with no submissions reports no average", () => {
  const o = marksOverview({ scores: [], maxScore: 15, expected: 4, takers: 0 });
  assert.equal(o.average, null);
  assert.equal(o.highest, null);
  assert.equal(o.missing, 4);
});

test("an unknown total yields no bands", () => {
  const o = marksOverview({ scores: [3], maxScore: null, expected: 1, takers: 1 });
  assert.deepEqual(o.bands, []);
  assert.equal(o.average, 3);
});
