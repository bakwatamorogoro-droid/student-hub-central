/**
 * Marudio — the page where a student compares their answers with the right ones.
 *
 * Two flags, deliberately separate:
 *   `results_published` — the mark may be seen;
 *   `revision_open`     — the paper, the answers and the corrections may be seen.
 *
 * A teacher can publish a mark while holding the paper back for a class that has
 * not sat it yet, and can open revision on a paper whose marks are still hidden
 * (a practice paper, for instance). The page therefore reports three states per
 * exam, and `partitionRevision` is the only place that decides which is which.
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

export type RevisionView = {
  /** Revision is open: the student can read the paper. */
  open: RevisionCard[];
  /** The student sat it, but the teacher has not opened revision yet. */
  locked: RevisionCard[];
};

const time = (iso: string | null | undefined) => {
  const t = iso ? new Date(iso).getTime() : 0;
  return Number.isNaN(t) ? 0 : t;
};

/** Newest first, and only exams the student actually sat. */
export function partitionRevision(
  exams: RevisionExam[],
  submissions: RevisionSubmission[],
): RevisionView {
  const byExam: Record<string, RevisionSubmission> = {};
  for (const sub of submissions ?? []) {
    const seen = byExam[sub.exam_id];
    if (!seen || time(sub.submitted_at) > time(seen.submitted_at)) byExam[sub.exam_id] = sub;
  }

  const view: RevisionView = { open: [], locked: [] };
  for (const exam of exams ?? []) {
    const submission = byExam[exam.id];
    if (!submission) continue;
    if (exam.revision_open) {
      view.open.push({ exam, submission });
    } else if (exam.results_published) {
      // A paper whose marks are still hidden is not announced at all: this page
      // must not become the side door that `/appeal` refuses to be.
      view.locked.push({ exam, submission });
    }
  }

  const newest = (a: RevisionCard, b: RevisionCard) =>
    time(b.exam.created_at) - time(a.exam.created_at);
  view.open.sort(newest);
  view.locked.sort(newest);
  return view;
}
