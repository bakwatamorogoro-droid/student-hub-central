import { supabase } from "@/integrations/supabase/client";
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
  const term = q.trim();
  if (!term) return [];

  const filters = searchFilters(term);
  if (filters.length === 0) return [];

  const { data, error } = await supabase
    .from("students")
    .select("*")
    .or(filters.join(","))
    .order("full_name")
    .limit(200);
  if (error) return [];

  return pickExactMatches((data || []) as Array<{ reg_no?: string | null }>, term);
}
