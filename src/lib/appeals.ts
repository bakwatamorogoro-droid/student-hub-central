import { supabase } from "@/integrations/supabase/client";
import {
  buildFinding,
  isAppealReason,
  type AppealMessage,
  type AppealRow,
  type AppealStatus,
} from "@/lib/appealRules";
import { retryWithoutMissingColumns } from "@/lib/schema-retry";
import { publishPatch } from "@/lib/revisionView";

export {
  APPEAL_REASONS,
  APPEAL_STATUSES,
  STATUS_LABELS,
  buildFinding,
  isAppealReason,
  isOpenStatus,
  reasonLabel,
  unseenCount,
} from "@/lib/appealRules";
export type {
  AppealFinding,
  AppealMessage,
  AppealReasonCode,
  AppealRow,
  AppealStatus,
  SubmissionLike,
} from "@/lib/appealRules";

const APPEAL_COLUMNS =
  "id, reg_no, student_id, exam_id, reason, status, finding, admin_note, admin_seen_at, student_seen_at, created_at, updated_at";

/** The student's own submission for one exam, with the trailing space handled. */
export async function submissionForExam(regNo: string, examId: string) {
  const exact = await supabase
    .from("submissions")
    .select("score, max_score, answers, started_at, submitted_at")
    .eq("exam_id", examId)
    .eq("reg_no", regNo)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!exact.error || exact.data) return exact.data ?? null;

  // Rows written before the roster was normalised keep a trailing space.
  const loose = await supabase
    .from("submissions")
    .select("score, max_score, answers, started_at, submitted_at")
    .eq("exam_id", examId)
    .ilike("reg_no", regNo.trim())
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return loose.data ?? null;
}

export type SubmitAppealResult =
  | { ok: true; appeal: AppealRow }
  | { ok: false; message: string; code?: "duplicate" | "unavailable" };

/**
 * Files the appeal, or explains why it cannot be filed.
 *
 * The finding is computed here, at the moment of filing, so the admin sees what
 * the system knew when the student complained — not what it knows a week later
 * after a re-grade.
 */
export async function submitAppeal(params: {
  regNo: string;
  studentId: string | null;
  examId: string;
  reason: string;
  examEndsAt?: string | null;
}): Promise<SubmitAppealResult> {
  if (!isAppealReason(params.reason)) {
    return { ok: false, message: "Chagua sababu moja kutoka orodha." };
  }

  const submission = await submissionForExam(params.regNo, params.examId);
  const finding = buildFinding({ submission, examEndsAt: params.examEndsAt });

  const { data, error } = await (supabase as any)
    .from("appeals")
    .insert({
      reg_no: params.regNo,
      student_id: params.studentId,
      exam_id: params.examId,
      reason: params.reason,
      finding,
    })
    .select(APPEAL_COLUMNS)
    .single();

  if (error) {
    // 23505 = the partial unique index: one live appeal per student per exam.
    if (error.code === "23505") {
      return {
        ok: false,
        code: "duplicate",
        message: "Tayari una malalamiko ya mtihani huu yanayoendelea. Endelea kwenye mazungumzo.",
      };
    }
    if (error.code === "42P01" || error.code === "PGRST205") {
      return {
        ok: false,
        code: "unavailable",
        message: "Kipengele cha malalamiko hakijawashwa kwenye mfumo bado.",
      };
    }
    return { ok: false, message: error.message };
  }

  return { ok: true, appeal: data as AppealRow };
}

export async function loadStudentAppeals(regNo: string): Promise<{
  appeals: AppealRow[];
  messages: AppealMessage[];
}> {
  const { data, error } = await (supabase as any)
    .from("appeals")
    .select(APPEAL_COLUMNS)
    .eq("reg_no", regNo)
    .order("created_at", { ascending: false });
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return { appeals: [], messages: [] };
    throw new Error(error.message);
  }

  const appeals = (data || []) as AppealRow[];
  if (appeals.length === 0) return { appeals, messages: [] };

  const { data: msgs } = await (supabase as any)
    .from("appeal_messages")
    .select("id, appeal_id, author, body, created_at")
    .in(
      "appeal_id",
      appeals.map((a) => a.id),
    )
    .order("created_at");
  return { appeals, messages: (msgs || []) as AppealMessage[] };
}

export type RecentAppeal = {
  id: string;
  reg_no: string;
  student_name: string | null;
  exam_label: string;
  reason: string;
  status: AppealStatus;
  created_at: string;
  finding: AppealRow["finding"];
};

/** The newest appeals, named, for the dashboard card. */
export async function listRecentAppeals(limit = 4): Promise<RecentAppeal[]> {
  const { data, error } = await (supabase as any)
    .from("appeals")
    .select(APPEAL_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !data || data.length === 0) return [];

  const rows = data as AppealRow[];
  const regs = Array.from(new Set(rows.map((r) => r.reg_no)));
  const examIds = Array.from(new Set(rows.map((r) => r.exam_id)));

  const [{ data: people }, { data: papers }] = await Promise.all([
    supabase.from("students").select("reg_no, full_name").in("reg_no", regs),
    supabase.from("exams").select("id, title, test_number").in("id", examIds),
  ]);

  const nameByReg = new Map<string, string>();
  for (const p of (people || []) as { reg_no: string; full_name: string | null }[]) {
    if (p.full_name) nameByReg.set(p.reg_no.trim(), p.full_name);
  }
  const labelByExam = new Map<string, string>();
  for (const e of (papers || []) as { id: string; title: string; test_number: number | null }[]) {
    labelByExam.set(e.id, e.test_number ? `Test ${e.test_number} — ${e.title}` : e.title);
  }

  return rows.map((r) => ({
    id: r.id,
    reg_no: r.reg_no.trim(),
    student_name: nameByReg.get(r.reg_no.trim()) ?? null,
    exam_label: labelByExam.get(r.exam_id) ?? "Mtihani",
    reason: r.reason,
    status: r.status,
    created_at: r.created_at,
    finding: r.finding,
  }));
}

export async function postAppealMessage(
  appealId: string,
  author: "student" | "admin",
  body: string,
): Promise<{ ok: boolean; message?: string }> {
  const text = body.trim();
  if (!text) return { ok: false, message: "Andika ujumbe kwanza." };
  if (text.length > 2000)
    return { ok: false, message: "Ujumbe ni mrefu mno (herufi 2000 kwa juu)." };

  const { error } = await (supabase as any)
    .from("appeal_messages")
    .insert({ appeal_id: appealId, author, body: text });
  if (error) return { ok: false, message: error.message };

  const seenColumn = author === "admin" ? "admin_seen_at" : "student_seen_at";
  await (supabase as any)
    .from("appeals")
    .update({ [seenColumn]: new Date().toISOString() })
    .eq("id", appealId);
  return { ok: true };
}

export async function setAppealStatus(
  appealId: string,
  status: AppealStatus,
  note?: string,
): Promise<{ ok: boolean; message?: string }> {
  const patch: Record<string, unknown> = { status };
  if (note !== undefined) patch.admin_note = note.trim() || null;
  const { error } = await (supabase as any).from("appeals").update(patch).eq("id", appealId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/**
 * Results stay hidden from students until the teacher publishes them; an appeal
 * is not a way to read a score early. The teacher decides when the paper goes
 * public, from the appeal they are answering.
 *
 * Publishing also starts the appeal clock: one day from now, then the window
 * shuts on its own. Hiding and republishing therefore gives a fresh day.
 */
export async function setExamResultsPublished(
  examId: string,
  published: boolean,
): Promise<{ ok: boolean; message?: string }> {
  // All three flags come from one patch so no screen can publish marks while
  // leaving revision shut. The retry drops a column the live database may not
  // have yet (the older `results_published_at` / `revision_open` migrations)
  // instead of losing the publish entirely.
  const { last } = await retryWithoutMissingColumns(publishPatch(published), (payload) =>
    (supabase as any).from("exams").update(payload).eq("id", examId),
  );
  if (last.error) {
    const message = (last.error as { message?: string }).message;
    return { ok: false, message };
  }
  return { ok: true };
}

/** Marker in `exams.assignment_mode`, which is otherwise unused in this app. */
export const APPEALS_OPEN = "appeals_open";

/**
 * Opens or closes the per-paper appeal window.
 *
 * Opening re-stamps `results_published_at`, the clock the database trigger
 * reads, so a paper published days ago still gets a real twenty-four hours.
 * Closing only clears the marker; the page hides the form either way.
 */
export async function setAppealWindow(examId: string, open: boolean): Promise<boolean | null> {
  const patch = open
    ? { assignment_mode: APPEALS_OPEN, results_published_at: new Date().toISOString() }
    : { assignment_mode: null };
  const { error } = await (supabase as any).from("exams").update(patch).eq("id", examId);
  return error ? null : open;
}

export async function markSeen(appealId: string, role: "student" | "admin"): Promise<void> {
  const column = role === "admin" ? "admin_seen_at" : "student_seen_at";
  await (supabase as any)
    .from("appeals")
    .update({ [column]: new Date().toISOString() })
    .eq("id", appealId);
}
