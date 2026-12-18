import { supabase } from "@/integrations/supabase/client";
import { openAssignmentsFromRows, type OpenAssignment } from "@/lib/assignmentRows";

/**
 * Reading the assignments the admin has published.
 *
 * "Publishing" an assignment is inserting an `exam_pdfs` row with
 * `is_assignment = true`; "closing" it is setting `active = false`. Both states
 * are loaded, because a closed assignment is shown to the student as locked
 * rather than hidden.
 *
 * The shape and the filters live in `assignmentRows.ts` (import-free, so the
 * tests can reach them); this module is only the query.
 */

export type { OpenAssignment } from "@/lib/assignmentRows";
export {
  closedAssignments,
  forGroupPage,
  forIndividualPage,
  isAssignmentOpen,
  openAssignmentsFromRows,
  submittable,
  toOpenAssignment,
  visibleForStudent,
} from "@/lib/assignmentRows";

/** Every published assignment, open or closed, newest first. */
export async function loadStudentAssignments(): Promise<OpenAssignment[]> {
  const { data, error } = await supabase
    .from("exam_pdfs" as never)
    .select("*")
    .eq("is_assignment", true)
    .order("created_at", { ascending: false });
  if (error) throw error as unknown as Error;
  return openAssignmentsFromRows((data as unknown as Record<string, unknown>[]) ?? []);
}

/** Only the ones a student may send to. */
export async function loadOpenAssignments(): Promise<OpenAssignment[]> {
  const rows = await loadStudentAssignments();
  return rows.filter((a) => a.isOpen);
}
