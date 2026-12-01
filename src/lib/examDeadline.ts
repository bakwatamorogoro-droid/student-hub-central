/**
 * The two clocks an exam page has to answer with.
 *
 * "How long have I got to write" and "when does this exam shut" are different
 * questions, and the page only answered the first. A student with an hour of
 * paper left but ten minutes before the window closes needs the second one, and
 * needs it as a date and a time rather than as a bare number of minutes, so they
 * can compare it against the clock on the wall of the hall.
 *
 * The arithmetic lives here rather than in the route so it can be tested without
 * a browser and without waiting for a real exam to close.
 */

export type DeadlineParts = {
  /** Whole seconds left, never negative. */
  totalSeconds: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** `HH:MM:SS` within the day; the day count is carried separately. */
  clock: string;
  expired: boolean;
};

const pad = (n: number) => String(n).padStart(2, "0");
const EAT_OFFSET_MIN = 180;

const WEEKDAYS_SW = [
  "Jumapili",
  "Jumatatu",
  "Jumanne",
  "Jumatano",
  "Alhamisi",
  "Ijumaa",
  "Jumamosi",
];
const WEEKDAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Splits a millisecond remainder into days, hours, minutes and seconds. */
export function splitDeadline(ms: number): DeadlineParts {
  const safe = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  return {
    totalSeconds: safe,
    days: Math.floor(safe / 86_400),
    hours: Math.floor((safe % 86_400) / 3600),
    minutes: Math.floor((safe % 3600) / 60),
    seconds: safe % 60,
    clock: `${pad(Math.floor((safe % 86_400) / 3600))}:${pad(Math.floor((safe % 3600) / 60))}:${pad(safe % 60)}`,
    expired: safe === 0,
  };
}

/**
 * The moment the paper actually ends: whichever comes first, the student's own
 * time running out or the exam window closing.
 *
 * A null on either side means "no limit from this side", so it is skipped rather
 * than treated as zero — a paper with no `end_time` must not close instantly.
 */
export function earliestDeadline(
  durationEnd: number | null,
  windowEnd: number | null,
): number | null {
  const candidates = [durationEnd, windowEnd].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  return candidates.length === 0 ? null : Math.min(...candidates);
}

/**
 * A UTC instant written the way the hall writes it: weekday, date, time to the
 * second, in East Africa Time.
 *
 * Seconds are included because the exam closes on a second, and a student
 * watching the last minute needs to see the same number the server will use.
 */
export function formatEatFull(
  iso: string | Date | null | undefined,
  lang: "sw" | "en" = "sw",
): string {
  if (!iso) return "-";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "-";
  const eat = new Date(d.getTime() + EAT_OFFSET_MIN * 60_000);
  const weekday = (lang === "en" ? WEEKDAYS_EN : WEEKDAYS_SW)[eat.getUTCDay()];
  const date = `${pad(eat.getUTCDate())}/${pad(eat.getUTCMonth() + 1)}/${eat.getUTCFullYear()}`;
  const time = `${pad(eat.getUTCHours())}:${pad(eat.getUTCMinutes())}:${pad(eat.getUTCSeconds())}`;
  return `${weekday} ${date} ${time} EAT`;
}

/**
 * The date part alone, for a compact header where the full stamp does not fit.
 */
export function formatEatDate(
  iso: string | Date | null | undefined,
  lang: "sw" | "en" = "sw",
): string {
  if (!iso) return "-";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "-";
  const eat = new Date(d.getTime() + EAT_OFFSET_MIN * 60_000);
  const weekday = (lang === "en" ? WEEKDAYS_EN : WEEKDAYS_SW)[eat.getUTCDay()];
  return `${weekday} ${pad(eat.getUTCDate())}/${pad(eat.getUTCMonth() + 1)}/${eat.getUTCFullYear()}`;
}
