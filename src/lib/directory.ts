import { supabase } from "@/integrations/supabase/client";

/**
 * The admin-managed `app_settings` lists can drift from what is actually stored
 * on the students table (for example the settings seed says "Semina 1..3" while
 * the imported cohort uses "SEMINA 1..14"). Merging both keeps every real value
 * selectable instead of silently dropping a student's current semina or group.
 */
export type Directory = {
  semina: string[];
  groups: string[];
  courses: string[];
};

const CASE_INSENSITIVE = new Intl.Collator(undefined, { sensitivity: "base" });

function merge(...lists: (string[] | null | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const list of lists) {
    for (const raw of list || []) {
      const value = String(raw ?? "").trim();
      if (!value) continue;
      if (!seen.has(value.toLowerCase())) seen.set(value.toLowerCase(), value);
    }
  }
  return [...seen.values()].sort((a, b) => {
    const na = Number(a.replace(/\D+/g, ""));
    const nb = Number(b.replace(/\D+/g, ""));
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    return CASE_INSENSITIVE.compare(a, b);
  });
}

/**
 * Every value a column takes, for the dropdowns.
 *
 * Paged rather than capped: `limit(4000)` silently dropped the seminars and groups
 * of the students past the four-thousandth row, so a large intake could not be
 * registered into a group that already existed. Ordered by the column so the pages
 * do not overlap, and the loop stops when a page comes back short.
 */
async function distinct(column: "semina" | "student_group" | "course"): Promise<string[]> {
  const PAGE = 1000;
  const MAX_PAGES = 200;
  const values: string[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data, error } = await supabase
      .from("students")
      .select(column)
      .not(column, "is", null)
      .order(column, { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return values;
    const rows = (data ?? []) as unknown as Record<string, string>[];
    values.push(...rows.map((r) => r[column]));
    if (rows.length < PAGE) break;
  }
  return values;
}

export async function loadDirectory(
  settings: {
    semina_list?: string[] | null;
    group_list?: string[] | null;
    course_list?: string[] | null;
  } | null,
): Promise<Directory> {
  const [semina, groups, courses] = await Promise.all([
    distinct("semina"),
    distinct("student_group"),
    distinct("course"),
  ]);
  return {
    semina: merge(settings?.semina_list, semina),
    groups: merge(settings?.group_list, groups),
    courses: merge(settings?.course_list, courses),
  };
}
