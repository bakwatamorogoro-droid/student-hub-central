import { supabase } from "@/integrations/supabase/client";
import type { ReviewQuestion } from "@/lib/examReview";
import { partitionRevision } from "@/lib/revisionView";
import type { RevisionExam, RevisionSubmission, RevisionView } from "@/lib/revisionView";

export type {
  RevisionExam,
  RevisionSubmission,
  RevisionCard,
  RevisionView,
} from "@/lib/revisionView";
export { partitionRevision } from "@/lib/revisionView";

const EXAM_COLUMNS = "id, title, test_number, created_at, results_published, revision_open";

/** True when the error is "that column does not exist", not a real failure. */
function isMissingColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /column .* does not exist/i.test(error.message ?? "");
}

async function loadExams(): Promise<RevisionExam[]> {
  const { data, error } = await supabase
    .from("exams")
    .select(EXAM_COLUMNS)
    .eq("published", true)
    .order("created_at", { ascending: false })
    .limit(120);
  if (!error) return (data || []) as RevisionExam[];

  // Production may not have run the revision migration yet. Behave as before it
  // existed — revision follows the marks — instead of showing an empty page.
  if (!isMissingColumn(error)) throw error;
  const { data: legacy, error: legacyError } = await supabase
    .from("exams")
    .select("id, title, test_number, created_at, results_published")
    .eq("published", true)
    .order("created_at", { ascending: false })
    .limit(120);
  if (legacyError) throw legacyError;
  return ((legacy || []) as Omit<RevisionExam, "revision_open">[]).map((e) => ({
    ...e,
    revision_open: !!e.results_published,
  }));
}

async function loadSubmissions(regNo: string): Promise<RevisionSubmission[]> {
  const { data, error } = await supabase
    .from("submissions")
    .select("id, exam_id, score, max_score, answers, ai_feedback, submitted_at")
    .eq("reg_no", regNo.trim())
    .order("submitted_at", { ascending: false });
  if (error) throw error;
  return (data || []) as RevisionSubmission[];
}

/** Everything the student page needs, in two requests. */
export async function loadRevision(regNo: string): Promise<RevisionView> {
  const [exams, submissions] = await Promise.all([loadExams(), loadSubmissions(regNo)]);
  return partitionRevision(exams, submissions);
}

/** The questions for the papers the student may read. */
export async function loadRevisionQuestions(
  examIds: string[],
): Promise<Record<string, ReviewQuestion[]>> {
  const ids = [...new Set(examIds.filter(Boolean))];
  if (ids.length === 0) return {};
  const { data, error } = await supabase
    .from("questions")
    .select("*")
    .in("exam_id", ids)
    .order("position");
  if (error) throw error;
  const map: Record<string, ReviewQuestion[]> = {};
  for (const q of (data || []) as Array<ReviewQuestion & { exam_id: string }>) {
    (map[q.exam_id] = map[q.exam_id] || []).push(q);
  }
  return map;
}

/** The admin switch. Returns the new value, or null when the write failed. */
export async function setRevisionOpen(examId: string, open: boolean): Promise<boolean | null> {
  const { error } = await supabase.from("exams").update({ revision_open: open }).eq("id", examId);
  return error ? null : open;
}
