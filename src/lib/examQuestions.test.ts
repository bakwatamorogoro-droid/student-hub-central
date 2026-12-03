import assert from "node:assert/strict";
import test from "node:test";

import {
  answerRatio,
  assignMatch,
  formatAnswerForPaper,
  isAutoGraded,
  QUESTION_TYPE_LABELS,
  QUESTION_TYPES,
  readOptions,
  readOrder,
  readPairs,
  shuffleStable,
  type QuestionLike,
} from "./examQuestions.ts";

function q(over: Partial<QuestionLike> = {}): QuestionLike {
  return { id: "q1", question_type: "true_false", body: "Q", points: 1, ...over };
}

test("readOptions accepts an array and a newline string", () => {
  assert.deepEqual(readOptions(["a", "b"]), ["a", "b"]);
  assert.deepEqual(readOptions("a\n b \n\nc"), ["a", "b", "c"]);
  assert.deepEqual(readOptions(null), []);
});

test("readPairs accepts an object and an equals string", () => {
  assert.deepEqual(readPairs({ Quran: "Kitabu" }), [["Quran", "Kitabu"]]);
  assert.deepEqual(readPairs("Quran=Kitabu cha Allah\nHadith=Maneno"), [
    ["Quran", "Kitabu cha Allah"],
    ["Hadith", "Maneno"],
  ]);
  assert.deepEqual(readPairs(null), []);
});

test("readPairs keeps a value that itself contains an equals sign", () => {
  assert.deepEqual(readPairs("x = a = b"), [["x", "a = b"]]);
});

test("readOrder accepts an array and a newline string", () => {
  assert.deepEqual(readOrder(["a", "b"]), ["a", "b"]);
  assert.deepEqual(readOrder("a\nb"), ["a", "b"]);
});

test("shuffleStable is deterministic for a seed", () => {
  const items = ["a", "b", "c", "d", "e", "f"];
  assert.deepEqual(shuffleStable(items, "q1"), shuffleStable(items, "q1"));
  assert.notDeepEqual(shuffleStable(items, "q1"), shuffleStable(items, "q2"));
});

test("shuffleStable keeps every item and does not mutate the input", () => {
  const items = ["a", "b", "c", "d"];
  const copy = [...items];
  const out = shuffleStable(items, "seed");
  assert.deepEqual(items, copy);
  assert.deepEqual([...out].sort(), [...items].sort());
});

test("answerRatio scores true/false and single choice all or nothing", () => {
  assert.equal(answerRatio(q({ correct_answer: "true" }), "true"), 1);
  assert.equal(answerRatio(q({ correct_answer: "true" }), "false"), 0);
  assert.equal(answerRatio(q({ question_type: "multiple_choice", correct_answer: "B" }), "B"), 1);
});

test("answerRatio gives partial credit for matching", () => {
  const question = q({
    question_type: "matching",
    correct_answer: { a: "1", b: "2", c: "3", d: "4" },
  });
  assert.equal(answerRatio(question, { a: "1", b: "2", c: "3", d: "4" }), 1);
  assert.equal(answerRatio(question, { a: "1", b: "2", c: "x", d: "y" }), 0.5);
  assert.equal(answerRatio(question, {}), 0);
});

test("answerRatio gives partial credit for ordering", () => {
  const question = q({ question_type: "ordering", correct_answer: ["1", "2", "3", "4"] });
  assert.equal(answerRatio(question, ["1", "2", "3", "4"]), 1);
  assert.equal(answerRatio(question, ["1", "2", "9", "9"]), 0.5);
  assert.equal(answerRatio(question, ["9", "9", "9", "9"]), 0);
});

test("answerRatio punishes ticking every box in multi_select", () => {
  const question = q({
    question_type: "multi_select",
    correct_answer: ["a", "b"],
  });
  assert.equal(answerRatio(question, ["a", "b"]), 1);
  assert.equal(answerRatio(question, ["a"]), 0.5);
  assert.equal(answerRatio(question, ["a", "b", "c", "d"]), 0);
  assert.equal(answerRatio(question, []), 0);
});

test("answerRatio never goes below zero for multi_select", () => {
  const question = q({ question_type: "multi_select", correct_answer: ["a"] });
  assert.equal(answerRatio(question, ["x", "y", "z"]), 0);
});

test("answerRatio leaves short_answer to the AI grader", () => {
  assert.equal(answerRatio(q({ question_type: "short_answer", correct_answer: "x" }), "x"), 0);
});

test("isAutoGraded covers every machine-markable type", () => {
  for (const t of ["true_false", "multiple_choice", "multi_select", "matching", "ordering"]) {
    assert.equal(isAutoGraded(t), true, t);
  }
  assert.equal(isAutoGraded("short_answer"), false);
});

test("QUESTION_TYPES lists every type the answer field renders", () => {
  assert.deepEqual(QUESTION_TYPES, [
    "true_false",
    "multiple_choice",
    "multi_select",
    "matching",
    "ordering",
    "short_answer",
  ]);
});

test("the paper's type labels are English", () => {
  assert.equal(QUESTION_TYPE_LABELS.true_false, "True / False");
  assert.equal(QUESTION_TYPE_LABELS.multiple_choice, "Multiple choice");
  assert.equal(QUESTION_TYPE_LABELS.multi_select, "Select all that apply");
  assert.equal(QUESTION_TYPE_LABELS.matching, "Matching");
  assert.equal(QUESTION_TYPE_LABELS.ordering, "Ordering");
  assert.equal(QUESTION_TYPE_LABELS.short_answer, "Written answer (AI)");
});

test("no type label is left in Kiswahili", () => {
  for (const label of Object.values(QUESTION_TYPE_LABELS)) {
    assert.doesNotMatch(label, /Chagua|Unganisha|Panga|Jibu|Kweli|Sikweli/);
  }
});

test("a true/false answer reads as True or False, not as the stored flag", () => {
  assert.equal(formatAnswerForPaper("true_false", "true"), "True");
  assert.equal(formatAnswerForPaper("true_false", "false"), "False");
});

test("a multi-select answer is a readable list", () => {
  assert.equal(formatAnswerForPaper("multi_select", ["Iman", "Salat"]), "Iman, Salat");
});

test("a matching answer is written as pairs, not as JSON", () => {
  assert.equal(
    formatAnswerForPaper("matching", { Shahada: "Declaration of faith", Salat: "Prayer" }),
    "Shahada → Declaration of faith; Salat → Prayer",
  );
});

test("an ordering answer is numbered", () => {
  assert.equal(
    formatAnswerForPaper("ordering", ["Wudu", "Takbir", "Ruku"]),
    "1. Wudu  2. Takbir  3. Ruku",
  );
});

test("an empty answer formats to nothing so the caller can say 'no answer'", () => {
  assert.equal(formatAnswerForPaper("short_answer", ""), "");
  assert.equal(formatAnswerForPaper("multiple_choice", null), "");
  assert.equal(formatAnswerForPaper("matching", {}), "");
});

test("assignMatch fills an empty row", () => {
  assert.deepEqual(assignMatch({}, "Shahada", "Faith"), { Shahada: "Faith" });
});

test("assignMatch swaps when the description belongs to another row", () => {
  // The correction that used to be impossible: every row is filled, and the
  // student wants another row's description on this one.
  const given = { A: "one", B: "two", C: "three" };
  assert.deepEqual(assignMatch(given, "A", "two"), { A: "two", B: "one", C: "three" });
});

test("assignMatch moves a description into an empty row", () => {
  const given = { A: "one", B: "two" };
  assert.deepEqual(assignMatch(given, "C", "two"), { A: "one", C: "two" });
});

test("assignMatch clears a row when given an empty description", () => {
  assert.deepEqual(assignMatch({ A: "one", B: "two" }, "A", ""), { B: "two" });
});

test("assignMatch is a no-op when the row already holds that description", () => {
  assert.deepEqual(assignMatch({ A: "one" }, "A", "one"), { A: "one" });
});

test("assignMatch never loses or duplicates a description", () => {
  const given = { A: "one", B: "two", C: "three" };
  const next = assignMatch(given, "A", "three");
  assert.equal(Object.keys(next).length, 3);
  assert.equal(new Set(Object.values(next)).size, 3);
});

test("assignMatch does not mutate the input", () => {
  const given = { A: "one", B: "two" };
  assignMatch(given, "A", "two");
  assert.deepEqual(given, { A: "one", B: "two" });
});
