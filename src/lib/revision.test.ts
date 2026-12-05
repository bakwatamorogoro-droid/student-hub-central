import { test } from "node:test";
import assert from "node:assert/strict";

import { partitionRevision } from "./revisionView.ts";
import type { RevisionExam, RevisionSubmission } from "./revisionView.ts";

const exam = (id: string, open: boolean, created = "2026-12-01T10:00:00Z"): RevisionExam => ({
  id,
  title: `Exam ${id}`,
  test_number: null,
  created_at: created,
  results_published: true,
  revision_open: open,
});

const sub = (examId: string, submitted = "2026-12-02T10:00:00Z"): RevisionSubmission => ({
  id: `s-${examId}`,
  exam_id: examId,
  score: 10,
  max_score: 15,
  answers: {},
  ai_feedback: {},
  submitted_at: submitted,
});

test("an exam whose revision is open lands in open, the other in locked", () => {
  const view = partitionRevision([exam("a", true), exam("b", false)], [sub("a"), sub("b")]);
  assert.deepEqual(
    view.open.map((c) => c.exam.id),
    ["a"],
  );
  assert.deepEqual(
    view.locked.map((c) => c.exam.id),
    ["b"],
  );
});

test("an exam the student did not sit is left out entirely", () => {
  const view = partitionRevision([exam("a", true)], []);
  assert.equal(view.open.length, 0);
  assert.equal(view.locked.length, 0);
});

test("a paper whose marks are still hidden is not mentioned at all", () => {
  const hidden = { ...exam("h", false), results_published: false };
  const view = partitionRevision([hidden], [sub("h")]);
  assert.equal(view.locked.length, 0);
  assert.equal(view.open.length, 0);
});

test("revision can be open on a paper whose marks are not published yet", () => {
  const practice = { ...exam("p", true), results_published: false };
  const view = partitionRevision([practice], [sub("p")]);
  assert.equal(view.open.length, 1);
  assert.equal(view.open[0].exam.results_published, false);
});

test("the newest exam comes first in both lists", () => {
  const view = partitionRevision(
    [
      exam("old", true, "2026-01-01T10:00:00Z"),
      exam("new", true, "2026-12-01T10:00:00Z"),
      exam("locked-old", false, "2026-02-01T10:00:00Z"),
      exam("locked-new", false, "2026-11-01T10:00:00Z"),
    ],
    [sub("old"), sub("new"), sub("locked-old"), sub("locked-new")],
  );
  assert.deepEqual(
    view.open.map((c) => c.exam.id),
    ["new", "old"],
  );
  assert.deepEqual(
    view.locked.map((c) => c.exam.id),
    ["locked-new", "locked-old"],
  );
});

test("two attempts at the same paper show the latest one", () => {
  const view = partitionRevision(
    [exam("a", true)],
    [sub("a", "2026-12-02T10:00:00Z"), { ...sub("a", "2026-12-04T10:00:00Z"), id: "second" }],
  );
  assert.equal(view.open.length, 1);
  assert.equal(view.open[0].submission.id, "second");
});

test("a missing submission time does not beat a dated one", () => {
  const view = partitionRevision(
    [exam("a", true)],
    [{ ...sub("a"), id: "undated", submitted_at: null }, sub("a", "2026-12-04T10:00:00Z")],
  );
  assert.equal(view.open[0].submission.id, "s-a");
});
