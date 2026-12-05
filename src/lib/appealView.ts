/**
 * The small arithmetic and wording the appeal screens share.
 *
 * Kept out of the two routes so it can be tested without a database: the
 * student page and the admin page both print "how long ago", both show a count
 * per status, and both need the teacher's latest word — if they computed those
 * differently the two screens would disagree about the same thread.
 */

import type { AppealMessage, AppealRow, AppealStatus } from "@/lib/appealRules";

/** "SHAMIMU KHALIDI" → "SK". Two letters are enough to tell people apart. */
export function initials(name: string | null | undefined): string {
  const parts = String(name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago, in Swahili, for the place a timestamp is too precise to read.
 *
 * Past a week the date itself is more useful than "siku 23 zilizopita", so the
 * function stops counting and prints the day.
 */
export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return "";
  const diff = now - at;
  if (diff < MINUTE) return "sasa hivi";
  if (diff < HOUR) {
    const m = Math.floor(diff / MINUTE);
    return m === 1 ? "dakika 1 iliyopita" : `dakika ${m} zilizopita`;
  }
  if (diff < DAY) {
    const h = Math.floor(diff / HOUR);
    return h === 1 ? "saa 1 iliyopita" : `saa ${h} zilizopita`;
  }
  const d = Math.floor(diff / DAY);
  if (d === 1) return "jana";
  if (d < 7) return `siku ${d} zilizopita`;
  return new Date(at).toLocaleDateString("sw-TZ", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** The teacher's most recent message across the given threads, if any. */
export function latestAdminReply(
  messages: AppealMessage[],
  appealIds?: string[],
): AppealMessage | null {
  const wanted = appealIds ? new Set(appealIds) : null;
  let best: AppealMessage | null = null;
  for (const m of messages ?? []) {
    if (m.author !== "admin") continue;
    if (wanted && !wanted.has(m.appeal_id)) continue;
    if (!best || new Date(m.created_at).getTime() > new Date(best.created_at).getTime()) best = m;
  }
  return best;
}

/** The last message in one thread, whoever wrote it — the list's preview line. */
export function latestThreadMessage(
  messages: AppealMessage[],
  appealId: string,
): AppealMessage | null {
  let best: AppealMessage | null = null;
  for (const m of messages ?? []) {
    if (m.appeal_id !== appealId) continue;
    if (!best || new Date(m.created_at).getTime() > new Date(best.created_at).getTime()) best = m;
  }
  return best;
}

export type AppealCounts = Record<AppealStatus, number> & { total: number };

/** One pass over the list for the counters both headers print. */
export function appealCounts(appeals: AppealRow[]): AppealCounts {
  const counts: AppealCounts = { open: 0, in_review: 0, resolved: 0, rejected: 0, total: 0 };
  for (const a of appeals ?? []) {
    counts.total++;
    if (a.status in counts) counts[a.status]++;
  }
  return counts;
}
