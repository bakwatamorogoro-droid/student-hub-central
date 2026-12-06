import { test } from "node:test";
import assert from "node:assert/strict";

import { evaluateSubmission, reviewTotals } from "./examReview.ts";
import type { ReviewQuestion } from "./examReview.ts";

const mcq = (id: string, correctAnswer: string): ReviewQuestion => ({
  id,
  question_type: "multiple_choice",
  correct_answer: correctAnswer,
  points: 1,
});

test("a multiple-choice answer is right only when it matches exactly", () => {
  const [a, b] = evaluateSubmission({ answers: { q1: "B", q2: "A" } }, [
    mcq("q1", "B"),
    mcq("q2", "C"),
  ]);
  assert.equal(a.correct, true);
  assert.equal(b.correct, false);
});

test("a blank multiple-choice answer is wrong, not a crash", () => {
  const [a] = evaluateSubmission({ answers: {} }, [mcq("q1", "B")]);
  assert.equal(a.correct, false);
  assert.equal(a.given, undefined);
});

test("matching is right only when every pair is right, and partial otherwise", () => {
  const q: ReviewQuestion = {
    id: "m1",
    question_type: "matching",
    correct_answer: { a: "1", b: "2", c: "3" },
    points: 3,
  };
  const [all] = evaluateSubmission({ answers: { m1: { a: "1", b: "2", c: "3" } } }, [q]);
  assert.equal(all.correct, true);
  assert.equal(all.partial, 1);

  const [some] = evaluateSubmission({ answers: { m1: { a: "1", b: "9", c: "3" } } }, [q]);
  assert.equal(some.correct, false);
  assert.equal(some.partial, 2 / 3);
});

test("a written answer follows the grader's verdict", () => {
  const q: ReviewQuestion = { id: "s1", question_type: "short_answer", points: 4 };
  const [ok] = evaluateSubmission(
    { answers: { s1: "jibu" }, ai_feedback: { s1: { score: 3.6, isCorrect: true } } },
    [q],
  );
  assert.equal(ok.correct, true);
  assert.equal(ok.partial, 0.9);

  const [no] = evaluateSubmission(
    { answers: { s1: "jibu" }, ai_feedback: { s1: { score: 1, isCorrect: false } } },
    [q],
  );
  assert.equal(no.correct, false);
});

test("without a grader verdict the 80% rule decides", () => {
  const q: ReviewQuestion = { id: "s1", question_type: "short_answer", points: 5 };
  const [high] = evaluateSubmission({ answers: { s1: "x" }, ai_feedback: { s1: { score: 4.5 } } }, [
    q,
  ]);
  assert.equal(high.correct, true);
  const [low] = evaluateSubmission({ answers: { s1: "x" }, ai_feedback: { s1: { score: 3 } } }, [
    q,
  ]);
  assert.equal(low.correct, false);
});

test("a written answer nobody marked is unmarked, not wrong", () => {
  const q: ReviewQuestion = { id: "s1", question_type: "short_answer", points: 5 };
  const [answer] = evaluateSubmission({ answers: { s1: "jibu" } }, [q]);
  assert.equal(answer.marked, false);
});

test("an auto-marked answer is always marked", () => {
  const [answer] = evaluateSubmission({ answers: { q1: "B" } }, [mcq("q1", "B")]);
  assert.equal(answer.marked, true);
});

test("totals count every question once", () => {
  const answers = evaluateSubmission({ answers: { q1: "B", q2: "A" } }, [
    mcq("q1", "B"),
    mcq("q2", "C"),
    mcq("q3", ""),
  ]);
  assert.deepEqual(reviewTotals(answers), { right: 1, wrong: 2, total: 3 });
});
