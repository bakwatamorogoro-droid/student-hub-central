/**
 * Marudio — reviewing a paper after the exam.
 *
 * Two flags, deliberately separate:
 *   `results_published` — the mark may be seen;
 *   `revision_open`     — the paper, the answers and the corrections may be seen.
 *
 * Most of the time both are on and the review opens inside the mark itself, on
 * `/results`. This module covers the remaining case: a teacher who opened a paper
 * whose marks are still hidden — a practice run, or a class not graded yet. Those
 * papers have no row on `/results`, so they are listed underneath it, without a mark.
 */

import type { ReviewSubmission } from "./examReview.ts";

export type RevisionExam = {
  id: string;
  title: string;
  test_number: number | null;
  created_at: string;
  results_published: boolean;
  revision_open: boolean;
};

export type RevisionSubmission = ReviewSubmission & {
  id: string;
  exam_id: string;
  score: number | null;
  max_score: number | null;
  submitted_at: string | null;
};

export type RevisionCard = { exam: RevisionExam; submission: RevisionSubmission };

const time = (iso: string | null | undefined) => {
  const t = iso ? new Date(iso).getTime() : 0;
  return Number.isNaN(t) ? 0 : t;
};

/**
 * Papers a student may read before the mark is out: revision open, marks still
 * hidden, and they actually sat it. Newest first, one card per exam.
 */
export function practicePapers(
  exams: RevisionExam[],
  submissions: RevisionSubmission[],
): RevisionCard[] {
  const byExam: Record<string, RevisionSubmission> = {};
  for (const sub of submissions ?? []) {
    const seen = byExam[sub.exam_id];
    if (!seen || time(sub.submitted_at) > time(seen.submitted_at)) byExam[sub.exam_id] = sub;
  }

  const cards: RevisionCard[] = [];
  for (const exam of exams ?? []) {
    const submission = byExam[exam.id];
    // A closed paper, or one whose marks are already out, is not repeated here:
    // the mark row on `/results` carries its own review.
    if (!submission || !exam.revision_open || exam.results_published) continue;
    cards.push({ exam, submission });
  }
  return cards.sort((a, b) => time(b.exam.created_at) - time(a.exam.created_at));
}
