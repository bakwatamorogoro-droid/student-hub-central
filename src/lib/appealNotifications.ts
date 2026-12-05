import { supabase } from "@/integrations/supabase/client";
import { unseenCount, type AppealMessage, type AppealSeenState } from "@/lib/appealRules";

/**
 * How many replies a page should advertise in the menu.
 *
 * There is no push channel: the only place a reply appears is the system
 * itself. That makes the menu badge the whole notification — without it a
 * student has to remember to open /appeal and look, which is exactly the habit
 * this feature was meant to remove.
 */

/** Replies from the teacher that the student has not opened yet. */
export async function studentUnseenReplies(regNo: string): Promise<number> {
  const reg = regNo.trim();
  if (!reg) return 0;

  const { data, error } = await (supabase as any)
    .from("appeals")
    .select("id, admin_seen_at, student_seen_at")
    .eq("reg_no", regNo)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error || !data || data.length === 0) return 0;

  const rows = data as AppealSeenState[];
  const { data: msgs } = await (supabase as any)
    .from("appeal_messages")
    .select("id, appeal_id, author, body, created_at")
    .in(
      "appeal_id",
      rows.map((r) => r.id),
    )
    .eq("author", "admin")
    .limit(300);
  const messages = (msgs || []) as AppealMessage[];
  return rows.reduce((n, r) => n + unseenCount(r, messages, "student"), 0);
}

/** Appeals the teacher has not finished yet: new filings and ones under review. */
export async function adminPendingAppeals(): Promise<number> {
  const { count, error } = await (supabase as any)
    .from("appeals")
    .select("id", { count: "exact", head: true })
    .in("status", ["open", "in_review"]);
  if (error) return 0;
  return count ?? 0;
}

export type StudentAppealNote = {
  appealId: string;
  examId: string;
  status: string;
  body: string;
  createdAt: string;
};

/**
 * The teacher's newest word to this student, for pages that are not /appeal.
 *
 * A reply lives in the appeal thread, and the thread is only one of the pages a
 * student opens. The results page is the one they visit to check a mark, so it
 * carries the same answer — the appeal page is not the only door.
 */
export async function latestStudentAppealNote(regNo: string): Promise<StudentAppealNote | null> {
  const reg = regNo.trim();
  if (!reg) return null;

  const { data, error } = await (supabase as any)
    .from("appeals")
    .select("id, exam_id, status, updated_at")
    .eq("reg_no", reg)
    .order("updated_at", { ascending: false })
    .limit(20);
  if (error || !data || data.length === 0) return null;

  const rows = data as Array<{ id: string; exam_id: string; status: string }>;
  const { data: msgs } = await (supabase as any)
    .from("appeal_messages")
    .select("appeal_id, body, created_at")
    .in(
      "appeal_id",
      rows.map((r) => r.id),
    )
    .eq("author", "admin")
    .order("created_at", { ascending: false })
    .limit(1);
  const msg = (msgs || [])[0] as
    | { appeal_id: string; body: string; created_at: string }
    | undefined;
  if (!msg) return null;

  const appeal = rows.find((r) => r.id === msg.appeal_id);
  if (!appeal) return null;
  return {
    appealId: appeal.id,
    examId: appeal.exam_id,
    status: appeal.status,
    body: msg.body,
    createdAt: msg.created_at,
  };
}

/** Broadcast so the menu badge clears as soon as the reader opens the thread. */
export const APPEALS_SEEN_EVENT = "appeals:seen";

export function announceAppealsSeen(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(APPEALS_SEEN_EVENT));
}
