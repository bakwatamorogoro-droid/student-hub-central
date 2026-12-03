/**
 * How many people sat each exam.
 *
 * The dashboard used to ask the database once per exam (`count: "exact"` in a
 * loop), which is fine for three papers and wrong for fifty: each request is a
 * round trip, and a school that schedules a paper per course per semester ends up
 * with dozens of them on every visit to the home page.
 *
 * Two paths, in order:
 *
 * 1. `exam_taker_counts()` — one aggregate, one round trip. It arrives with
 *    `20261128090000_exam_taker_counts.sql`, which production may not have run.
 * 2. A paged scan of `exam_id` alone, tallied here. One column over the whole
 *    table is ~54 KB per 1000 rows, so 10,000 submissions is ~540 KB in ten
 *    requests — cheaper than fifty count queries and it cannot be truncated,
 *    because the paging stops when a short page arrives.
 *
 * A count of zero is a legitimate answer; a failure is not, so the caller is told
 * which one it got and can keep the previous numbers rather than flash "0".
 */

import { supabase } from "@/integrations/supabase/client";
import { tallyExamIds, type TakerCounts } from "./takerTally";

/** Rows per request in the fallback scan. PostgREST caps a response at 1000. */
const PAGE_SIZE = 1000;

/** Stop after this many pages. 200k submissions, then we report what we have. */
const MAX_PAGES = 200;

export type { TakerCounts };

/** True when the error is "this function does not exist", not a real failure. */
function isMissingFunction(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883") return true;
  return /could not find the function|does not exist/i.test(error.message ?? "");
}

/** The aggregate path: one row per exam, only the exams that have takers. */
async function countsFromRpc(): Promise<TakerCounts | null> {
  const { data, error } = await (
    supabase as never as {
      rpc: (fn: string) => Promise<{
        data: Array<{ exam_id: string; takers: number }> | null;
        error: { code?: string; message?: string } | null;
      }>;
    }
  ).rpc("exam_taker_counts");

  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }

  const counts: TakerCounts = {};
  for (const row of data ?? []) {
    if (row?.exam_id) counts[row.exam_id] = Number(row.takers) || 0;
  }
  return counts;
}

/**
 * The fallback: read only `exam_id`, page until a short page, tally here.
 *
 * Ordered by `id` so the pages cannot overlap or skip a row while other students
 * are writing.
 */
async function countsFromScan(examIds: string[]): Promise<TakerCounts> {
  let counts = tallyExamIds([], examIds);

  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const { data, error } = await supabase
      .from("submissions")
      .select("exam_id")
      .in("exam_id", examIds)
      .not("submitted_at", "is", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw error;

    const rows = (data ?? []) as Array<{ exam_id: string | null }>;
    counts = tallyExamIds(rows, examIds, counts);
    if (rows.length < PAGE_SIZE) break;
  }

  return counts;
}

/**
 * Taker counts for the given exams, keyed by exam id.
 *
 * `ok: false` means "these numbers are not trustworthy" — the caller should keep
 * whatever it was showing instead of replacing it with zeroes.
 */
export async function loadTakerCounts(
  examIds: string[],
): Promise<{ counts: TakerCounts; ok: boolean }> {
  const ids = [...new Set((examIds ?? []).filter(Boolean))];
  if (ids.length === 0) return { counts: {}, ok: true };

  try {
    const viaRpc = await countsFromRpc();
    if (viaRpc) {
      // The RPC only returns exams with at least one taker; the rest are zero.
      const counts: TakerCounts = {};
      for (const id of ids) counts[id] = viaRpc[id] ?? 0;
      return { counts, ok: true };
    }
  } catch {
    // A broken RPC must not cost the page its numbers; fall through to the scan.
  }

  try {
    return { counts: await countsFromScan(ids), ok: true };
  } catch {
    return { counts: {}, ok: false };
  }
}
