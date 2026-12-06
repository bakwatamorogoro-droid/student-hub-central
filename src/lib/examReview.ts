/**
 * Marking one answer, for the page that shows a student what went wrong.
 *
 * The same rules decide the "Sahihi / Makosa" chips on `/results` and the
 * per-question list on `/revision`; if the two disagreed a student would be
 * told they got a question right on one page and wrong on the other.
 */

export type ReviewQuestion = {
  id: string;
  question_type?: string | null;
  points?: number | string | null;
  correct_answer?: unknown;
  body?: string | null;
  [key: string]: unknown;
};

export type ReviewSubmission = {
  answers?: Record<string, unknown> | null;
  ai_feedback?: Record<
    string,
    { score?: number; isCorrect?: boolean; feedback?: string } | undefined
  > | null;
};

export type ReviewedAnswer = {
  q: ReviewQuestion;
  given: unknown;
  correct: boolean;
  /**
   * False when nobody has marked the answer yet. A written answer with no
   * grader verdict is not wrong — it is unmarked, and calling it a mistake is
   * the same `Number(null) === 0` trap the results export avoids.
   */
  marked?: boolean;
  /** Share of the question earned, for matching and short answers. */
  partial?: number;
};

const isAutoMarked = (type: string | null | undefined) =>
  type === "true_false" || type === "multiple_choice";

export function evaluateSubmission(
  sub: ReviewSubmission,
  questions: ReviewQuestion[],
): ReviewedAnswer[] {
  const answers = sub.answers || {};
  const feedback = sub.ai_feedback || {};

  return (questions || []).map((q) => {
    const given = answers[q.id];

    if (isAutoMarked(q.question_type)) {
      return { q, given, correct: String(given) === String(q.correct_answer), marked: true };
    }

    if (q.question_type === "matching") {
      const correct = (q.correct_answer || {}) as Record<string, string>;
      const givenObj = (given || {}) as Record<string, string>;
      const keys = Object.keys(correct);
      const hits = keys.filter((k) => givenObj[k] === correct[k]).length;
      return {
        q,
        given,
        correct: keys.length > 0 && hits === keys.length,
        marked: keys.length > 0,
        partial: keys.length ? hits / keys.length : 0,
      };
    }

    // A written answer is marked by the grader, so its stored score is the only
    // honest verdict; without one the answer is not wrong, it is unmarked.
    const entry = feedback[q.id];
    const score = Number(entry?.score || 0);
    const points = Number(q.points || 1);
    const ratio = points > 0 ? score / points : 0;
    const verdict = entry?.isCorrect;
    return {
      q,
      given,
      correct: typeof verdict === "boolean" ? verdict : ratio >= 0.8,
      marked: !!entry && (typeof entry.score === "number" || typeof verdict === "boolean"),
      partial: ratio,
    };
  });
}

export type ReviewTotals = { right: number; wrong: number; total: number };

export function reviewTotals(answers: ReviewedAnswer[]): ReviewTotals {
  const right = answers.filter((a) => a.correct).length;
  return { right, wrong: answers.length - right, total: answers.length };
}
