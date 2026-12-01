/**
 * What the exam list should show at any moment.
 *
 * The page used to render the "no exams" sentence whenever the filtered array
 * was empty, and that array starts empty — so every visit flashed "Hakuna
 * mtihani" over a page that was about to list six of them. The fix is not a
 * different sentence: it is that "not loaded yet" and "loaded, and there are
 * none" are two different states, and only the second one may speak.
 *
 * Kept out of the component so the ordering can be tested. The order matters:
 * `loading` is checked first, because a failed or slow fetch leaves the array
 * empty, and a student whose connection dropped must not be told the teacher
 * scheduled nothing.
 */
export type ExamListInput = {
  /** The student has proved who they are. Nothing is listed before that. */
  identified: boolean;
  loading: boolean;
  /** The rows that survived the category filter. */
  visibleCount: number;
  /** Rows before filtering, so an empty filter can be told apart from an empty list. */
  totalCount: number;
  /** A filter other than "all" is applied. */
  filtered: boolean;
  /** The fetch rejected, or the client reported an error. */
  failed?: boolean;
};

export type ExamListState =
  | { kind: "needs_identity" }
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "empty_filter" }
  | { kind: "empty_all" }
  | { kind: "ready" };

export function examListState(input: ExamListInput): ExamListState {
  if (!input.identified) return { kind: "needs_identity" };
  if (input.loading) return { kind: "loading" };
  if (input.failed) return { kind: "failed" };
  if (input.visibleCount > 0) return { kind: "ready" };
  // Nothing matched, but there are rows behind the filter: the answer is
  // "change the filter", not "the teacher has not scheduled anything".
  if (input.filtered && input.totalCount > 0) return { kind: "empty_filter" };
  return { kind: "empty_all" };
}

/**
 * How many placeholder cards to draw while loading.
 *
 * Matches the two-column grid the real cards use, so the skeleton occupies the
 * same space and the page does not jump when the rows arrive. Two is the
 * smallest number that still reads as a list rather than a single broken card.
 */
export const SKELETON_CARDS = 4;
