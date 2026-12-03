/**
 * The "trending tests" ranking.
 *
 * The dashboard already knew how many submissions each exam had, but only ever
 * showed them one at a time through a rotating ticker, so a visitor could not
 * see which test was actually the busiest. This turns the same counts into a
 * ranked list.
 *
 * It is deliberately built on `buildExamHistory` rather than re-deriving names,
 * academic years and ordering: the ticker and the ranking must never disagree
 * about what a test is called or how many people sat it.
 */

import { buildExamHistory, type ExamHistoryEntry, type HistoryExam } from "./examHistory.ts";

export type TrendingEntry = ExamHistoryEntry & {
  /** 1-based position, so the UI does not have to add one per row. */
  rank: number;
  /** The entry's share of all submissions, 0-1. */
  share: number;
};

export type TrendingResult = {
  entries: TrendingEntry[];
  /** Every submission across every exam, not just the ranked ones. */
  total: number;
};

/** How many tests the section lists. */
export const TRENDING_LIMIT = 5;

/**
 * The busiest tests, most sat first.
 *
 * `total` counts every exam's submissions, including those below the cut-off, so
 * a share reads as "of everyone who sat something" rather than "of the top five".
 * An exam nobody finished contributes nothing and is not ranked — a "0" at the
 * top of a trending list reads as a broken page.
 */
export function buildTrending(
  exams: HistoryExam[],
  counts: Record<string, number>,
  limit = TRENDING_LIMIT,
): TrendingResult {
  const all = buildExamHistory(exams, counts, Number.MAX_SAFE_INTEGER);
  const total = all.reduce((sum, entry) => sum + entry.count, 0);

  const entries = all.slice(0, Math.max(0, limit)).map((entry, i) => ({
    ...entry,
    rank: i + 1,
    share: total > 0 ? entry.count / total : 0,
  }));

  return { entries, total };
}

/** "42%" — rounded, and never "100%" for a share that is not actually all of it. */
export function formatShare(share: number): string {
  const pct = Math.round(Math.max(0, Math.min(1, share)) * 100);
  return `${pct}%`;
}

/**
 * The bar width for an entry, relative to the leader.
 *
 * Scaled to the top entry rather than to the total: with six tests the leader
 * would otherwise fill 40% of the track and the row would look half empty. The
 * leader always reaches 100%, and a test with a third of the leader's takers
 * shows a third of the bar — the comparison a reader actually makes.
 */
export function barWidth(count: number, leaderCount: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(leaderCount) || leaderCount <= 0) return 0;
  return Math.max(0, Math.min(1, count / leaderCount));
}
