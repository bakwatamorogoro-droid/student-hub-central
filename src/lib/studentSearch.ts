import { supabase } from "@/integrations/supabase/client";
import { isDbDownMessage } from "@/lib/dbStatus";
import { pickExactMatches, searchFilters } from "@/lib/studentLookup";

/**
 * Flexible student lookup that supports:
 *  - exact Reg Namba (e.g. "MUM2025-04-14106")
 *  - partial Reg Namba (last digits)
 *  - first name / last name / any name token
 *  - a phone number in any spelling (0781 535 530, +255781535530, 781535530)
 *
 * The imported cohort stores Reg Namba with trailing spaces ("MUM2025-04-14106 "),
 * so a plain `.ilike(reg_no, value)` never matches. The value is trimmed, matched
 * with `%...%`, and the trailing-space rows are filtered out afterwards.
 *
 * Returns all matches (up to 200). The caller decides whether to auto-confirm a
 * single match or show a picker so the student confirms it is them.
 */
export async function findStudentsByQuery(q: string): Promise<any[]> {
  const { rows } = await findStudentsByQueryDetailed(q);
  return rows;
}

/**
 * The same lookup, but it also says whether the database answered at all.
 *
 * `[]` means two very different things: "no such student" and "I could not ask".
 * A student who typed their own Reg Namba correctly and is told they do not
 * exist has been told their record is gone — the one message not to send during
 * an outage. Screens that show that sentence use this form instead.
 */
export async function findStudentsByQueryDetailed(
  q: string,
): Promise<{ rows: any[]; dbDown: boolean }> {
  const term = q.trim();
  if (!term) return { rows: [], dbDown: false };

  const filters = searchFilters(term);
  if (filters.length === 0) return { rows: [], dbDown: false };

  const { data, error } = await supabase
    .from("students")
    .select("*")
    .or(filters.join(","))
    .order("full_name")
    .limit(200);
  if (error) return { rows: [], dbDown: isDbDownMessage(error.message) };

  return {
    rows: pickExactMatches((data || []) as Array<{ reg_no?: string | null }>, term),
    dbDown: false,
  };
}
