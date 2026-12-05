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

/** Broadcast so the menu badge clears as soon as the reader opens the thread. */
export const APPEALS_SEEN_EVENT = "appeals:seen";

export function announceAppealsSeen(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(APPEALS_SEEN_EVENT));
}
