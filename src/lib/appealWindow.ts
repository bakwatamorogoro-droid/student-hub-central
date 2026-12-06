/**
 * An appeal may only be filed in the day that follows the publication of the
 * marks: twenty-four hours, counted from `exams.results_published_at`, then the
 * window shuts on its own. The clock lives here so the page and the tests agree
 * on where it starts and what it shows.
 */

export const APPEAL_WINDOW_HOURS = 24;
export const APPEAL_WINDOW_MS = APPEAL_WINDOW_HOURS * 60 * 60 * 1000;

export type AppealWindowState = "open" | "closed" | "not_opened";

export type AppealWindow = {
  /** `not_opened` means the teacher has not started a window for this paper. */
  state: AppealWindowState;
  /** Epoch ms when the window shuts; null when no clock is running. */
  deadline: number | null;
  open: boolean;
  remainingMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
};

const CLOSED = { days: 0, hours: 0, minutes: 0, seconds: 0 };

/**
 * @param publishedAt `exams.results_published_at` — when the teacher opened the
 *                    appeal clock. Opening the appeal window re-stamps it.
 * @param now         current epoch ms, passed in so callers can tick it.
 * @param opened      the teacher's per-paper switch. False means no window,
 *                    whatever the timestamp says.
 */
export function appealWindow(
  publishedAt: string | null | undefined,
  now: number,
  opened = true,
): AppealWindow {
  // The teacher's switch is the first gate: a paper whose appeal window has not
  // been opened reads as shut even if a publish timestamp is present.
  if (!opened) {
    return { state: "not_opened", deadline: null, open: false, remainingMs: 0, ...CLOSED };
  }
  const published = publishedAt ? new Date(publishedAt).getTime() : NaN;
  // No start time means the clock was never started for this paper. It must read
  // as shut, not as an open door: the section shows only "Rufaa imefungwa".
  if (Number.isNaN(published)) {
    return { state: "not_opened", deadline: null, open: false, remainingMs: 0, ...CLOSED };
  }

  const deadline = published + APPEAL_WINDOW_MS;
  const remainingMs = Math.max(0, deadline - now);
  const total = Math.ceil(remainingMs / 1000);
  const open = remainingMs > 0;
  return {
    state: open ? "open" : "closed",
    deadline,
    open,
    remainingMs,
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

/** `Siku 1 · 04:09:33`, or `04:09:33` when the last day has not started. */
export function formatAppealWindow(window: AppealWindow): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = `${pad(window.hours)}:${pad(window.minutes)}:${pad(window.seconds)}`;
  return window.days > 0 ? `Siku ${window.days} · ${clock}` : clock;
}
