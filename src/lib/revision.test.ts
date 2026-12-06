import assert from "node:assert/strict";
import test from "node:test";
import { practicePapers, publishPatch } from "./revisionView.ts";
import type { RevisionExam, RevisionSubmission } from "./revisionView.ts";

const exam = (id: string, revision_open: boolean, results_published = false): RevisionExam => ({
  id,
  title: `Test ${id}`,
  test_number: 1,
  created_at: `2026-12-0${id.length}T10:00:00Z`,
  results_published,
  revision_open,
});

const sub = (exam_id: string, submitted_at = "2026-12-05T10:00:00Z"): RevisionSubmission => ({
  id: `s-${exam_id}`,
  exam_id,
  score: 10,
  max_score: 20,
  submitted_at,
});

test("an open paper with hidden marks is listed", () => {
  const cards = practicePapers([exam("a", true, false)], [sub("a")]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].exam.id, "a");
});

test("a closed paper is not listed, even with marks published", () => {
  assert.equal(practicePapers([exam("b", false, true)], [sub("b")]).length, 0);
});

test("a paper whose marks are already out is left to the results page", () => {
  assert.equal(practicePapers([exam("c", true, true)], [sub("c")]).length, 0);
});

test("a paper the student never sat is skipped", () => {
  assert.equal(practicePapers([exam("d", true, false)], []).length, 0);
});

test("the newest paper comes first", () => {
  const cards = practicePapers(
    [exam("old", true, false), { ...exam("new", true, false), created_at: "2026-12-09T10:00:00Z" }],
    [sub("old"), sub("new")],
  );
  assert.deepEqual(
    cards.map((c) => c.exam.id),
    ["new", "old"],
  );
});

test("publishing opens the marks and the revision together", () => {
  const patch = publishPatch(true, "2026-12-06T12:00:00.000Z");
  assert.deepEqual(patch, {
    results_published: true,
    results_published_at: "2026-12-06T12:00:00.000Z",
    revision_open: true,
    assignment_mode: null,
  });
});

test("hiding clears the appeal clock and closes revision too", () => {
  assert.deepEqual(publishPatch(false), {
    results_published: false,
    results_published_at: null,
    revision_open: false,
    assignment_mode: null,
  });
});

test("only the latest submission counts when a student sat a paper twice", () => {
  const cards = practicePapers(
    [exam("e", true, false)],
    [sub("e", "2026-12-05T10:00:00Z"), { ...sub("e", "2026-12-06T10:00:00Z"), id: "later" }],
  );
  assert.equal(cards.length, 1);
  assert.equal(cards[0].submission.id, "later");
});
