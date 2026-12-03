/**
 * The arithmetic behind the taker counts.
 *
 * Kept apart from `takerCounts.ts` so it can be tested without a database: the
 * only things that can go wrong in the paged fallback are counting a row twice,
 * counting a row for an exam nobody asked about, or dropping a row between pages.
 */

export type TakerCounts = Record<string, number>;

/**
 * Tallies `exam_id` values into a count per exam.
 *
 * `into` carries the running total across pages. Every exam asked about is present
 * in the result even with no takers, so a caller can index it without a fallback.
 */
export function tallyExamIds(
  rows: Array<{ exam_id?: string | null }>,
  examIds: string[],
  into: TakerCounts = {},
): TakerCounts {
  const wanted = new Set(examIds);
  const counts: TakerCounts = { ...into };
  for (const id of examIds) if (counts[id] == null) counts[id] = 0;
  for (const row of rows ?? []) {
    const id = row?.exam_id;
    if (id && wanted.has(id)) counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}
