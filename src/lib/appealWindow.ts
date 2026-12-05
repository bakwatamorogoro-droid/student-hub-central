/**
 * An appeal may only be filed in the day that follows the publication of the
 * marks: twenty-four hours, counted from `exams.results_published_at`, then the
 * window shuts on its own. The clock lives here so the page and the tests agree
 * on where it starts and what it shows.
 */

export const APPEAL_WINDOW_HOURS = 24;
export const APPEAL_WINDOW_MS = APPEAL_WINDOW_HOURS * 60 * 60 * 1000;

export type AppealWindow = {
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
 * @param publishedAt `exams.results_published_at` — when the teacher published.
 * @param now         current epoch ms, passed in so callers can tick it.
 */
export function appealWindow(publishedAt: string | null | undefined, now: number): AppealWindow {
  const published = publishedAt ? new Date(publishedAt).getTime() : NaN;
  // A paper published before the column existed has no start time; treat it as
  // open rather than punishing the student for our missing data.
  if (Number.isNaN(published)) {
    return { deadline: null, open: true, remainingMs: 0, ...CLOSED };
  }

  const deadline = published + APPEAL_WINDOW_MS;
  const remainingMs = Math.max(0, deadline - now);
  const total = Math.ceil(remainingMs / 1000);
  return {
    deadline,
    open: remainingMs > 0,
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
