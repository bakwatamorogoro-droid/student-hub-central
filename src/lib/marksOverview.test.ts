import assert from "node:assert/strict";
import test from "node:test";
import { bandCuts, byGroup, marksOverview, normalizeGroup, splitBands } from "./marksOverview.ts";

test("fifteen marks are cut into three bands", () => {
  assert.deepEqual(bandCuts(15), [10, 5]);
  const bands = splitBands([15, 14, 10, 9, 5, 4, 0], 15);
  assert.deepEqual(
    bands.map((b) => [b.from, b.to, b.count]),
    [
      [10, 15, 3],
      [5, 9, 2],
      [0, 4, 2],
    ],
  );
  assert.equal(bands[0].pct, 42.9);
  assert.equal(bands[1].pct, 28.6);
  assert.equal(bands[2].pct, 28.6);
});

test("twenty marks are cut at fourteen and seven", () => {
  assert.deepEqual(bandCuts(20), [14, 7]);
  const bands = splitBands([20, 14, 13, 7, 6], 20);
  assert.deepEqual(
    bands.map((b) => [b.from, b.to, b.count]),
    [
      [14, 20, 2],
      [7, 13, 2],
      [0, 6, 1],
    ],
  );
});

test("nobody sat the paper", () => {
  const bands = splitBands([], 15);
  assert.equal(bands.length, 3);
  assert.deepEqual(
    bands.map((b) => b.count),
    [0, 0, 0],
  );
  assert.equal(bands[0].pct, 0);
});

test("a mark exactly on a cut belongs to the higher band", () => {
  const bands = splitBands([10, 5], 15);
  assert.equal(bands[0].count, 1);
  assert.equal(bands[1].count, 1);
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
  assert.equal(
    marksOverview({ scores: [10], maxScore: 15, expected: null, takers: 1 }).missing,
    null,
  );
});

test("more takers than the roll never gives a negative count", () => {
  assert.equal(marksOverview({ scores: [10], maxScore: 15, expected: 1, takers: 4 }).missing, 0);
});

test("a paper with no submissions reports no average", () => {
  const o = marksOverview({ scores: [], maxScore: 15, expected: 4, takers: 0 });
  assert.equal(o.average, null);
  assert.equal(o.highest, null);
  assert.equal(o.missing, 4);
});

test("an unknown total yields no bands", () => {
  assert.deepEqual(
    marksOverview({ scores: [3], maxScore: null, expected: 1, takers: 1 }).bands,
    [],
  );
});

test("groups get the same three bands", () => {
  const rows = byGroup(
    [
      { group: "GROUP 1", score: 15 },
      { group: "GROUP 1", score: 9 },
      { group: "GROUP 1", score: 2 },
      { group: "GROUP 2", score: 12 },
      { group: "GROUP 2", score: null },
    ],
    15,
  );
  assert.deepEqual(rows[0], { group: "GROUP 1", takers: 3, bands: [1, 1, 1] });
  assert.deepEqual(rows[1], { group: "GROUP 2", takers: 2, bands: [1, 0, 0] });
});

test("groups sort by their number, not by text", () => {
  const rows = byGroup(
    [
      { group: "GROUP 10", score: 5 },
      { group: "GROUP 3", score: 5 },
      { group: "GROUP 1", score: 5 },
    ],
    15,
  );
  assert.deepEqual(
    rows.map((r) => r.group),
    ["GROUP 1", "GROUP 3", "GROUP 10"],
  );
});

test("a student with no group is kept, not dropped", () => {
  const rows = byGroup([{ group: null, score: 5 }], 15);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].group, "Bila group");
  assert.equal(rows[0].takers, 1);
});

test("without a total the group still counts takers", () => {
  const rows = byGroup([{ group: "GROUP 4", score: 5 }], null);
  assert.deepEqual(rows[0].bands, [0, 0, 0]);
  assert.equal(rows[0].takers, 1);
});

test("group names are tidied before they are counted", () => {
  assert.equal(normalizeGroup("GROUP  7"), "GROUP 7");
  assert.equal(normalizeGroup(" g3 "), "GROUP 3");
  assert.equal(normalizeGroup(null), "Bila group");
  const rows = byGroup(
    [
      { group: "GROUP  7", score: 15 },
      { group: "GROUP 7", score: 5 },
      { group: "G7", score: 1 },
    ],
    15,
  );
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { group: "GROUP 7", takers: 3, bands: [1, 1, 1] });
});
