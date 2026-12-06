/**
 * Revision helpers retained for the teacher-facing flags and the pure
 * `practicePapers` rule. The student result page is marks-only now: nothing on a
 * student route renders questions or answers, and `revision_open` is carried
 * only so a future revision view cannot inherit a half-published row.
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
 * The flags that move together when a teacher publishes or hides a paper.
 *
 * `results_published` says the mark may be seen; `revision_open` is the older
 * companion flag. The student page reads only the first, but the two are written
 * together so a future revision view cannot inherit a half-published row.
 * `results_published_at` starts the 24-hour appeal clock, so hiding clears it
 * and republishing stamps a fresh day. `assignment_mode` is the free text column
 * reused as the per-paper appeal-window marker; publishing or hiding always
 * closes it, so appeals are opt-in rather than a side effect of publishing.
 *
 * Every writer must use this patch. When one screen published only
 * `results_published`, the flags drifted apart and the admin screens disagreed
 * about whether the paper was out.
 */
export function publishPatch(published: boolean, now = new Date().toISOString()) {
  return {
    results_published: published,
    results_published_at: published ? now : null,
    revision_open: published,
    assignment_mode: null,
  };
}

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
