/**
 * Where an exam sits relative to the clock right now.
 *
 * The card used to decide this inline, in three `if`s, and could only answer
 * "not started / live / ended". That is enough for a colour, not enough for the
 * two things a student actually wants: how long until it opens, and how much of
 * the window is left once it does. Both are computed here so they can be tested
 * without a browser and without waiting an hour for a real exam.
 *
 * Every function takes `now` rather than reading the clock, because a card that
 * reads `Date.now()` internally cannot be tested at all.
 */

export type ExamPhase = "unscheduled" | "before" | "live" | "ended";

export type ExamTiming = {
  phase: ExamPhase;
  /** Milliseconds until the exam opens. `null` when there is no start time. */
  msToStart: number | null;
  /** Milliseconds until it closes. `null` when there is no end time. */
  msToEnd: number | null;
  /**
   * How far through the window the exam is, `0` to `1`.
   *
   * `null` when the window is open-ended or not yet known — the caller draws no
   * bar rather than a bar that means nothing.
   */
  progress: number | null;
};

const MINUTE = 60_000;

function parse(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The state of an exam at `now`.
 *
 * A missing start time means the exam is always open (older rows were published
 * without a window), so it is treated as live rather than as unscheduled — the
 * student can sit it, and hiding the button would be the worse error.
 */
export function examTiming(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  now: number,
): ExamTiming {
  const start = parse(startTime);
  const end = parse(endTime);

  if (start === null && end === null) {
    return { phase: "unscheduled", msToStart: null, msToEnd: null, progress: null };
  }

  if (start !== null && now < start) {
    return {
      phase: "before",
      msToStart: start - now,
      msToEnd: end === null ? null : end - now,
      progress: 0,
    };
  }

  if (end !== null && now >= end) {
    return { phase: "ended", msToStart: null, msToEnd: 0, progress: 1 };
  }

  const msToEnd = end === null ? null : end - now;
  // Only a real two-sided window has a meaningful proportion. A start time with
  // no end is open-ended, so there is nothing to be part-way through.
  const progress =
    start !== null && end !== null && end > start
      ? Math.min(1, Math.max(0, (now - start) / (end - start)))
      : null;

  return { phase: "live", msToStart: 0, msToEnd, progress };
}

export type Duration = {
  hours: number;
  minutes: number;
  seconds: number;
};

/**
 * Splits a millisecond span into clock parts, rounding **up**.
 *
 * Rounding up matters on a countdown: at 59.2 seconds remaining the honest
 * reading is "1 dakika", not "0", and a student who sees "0" walks away from a
 * test they still have a minute to submit. Negative and non-finite input is
 * clamped to zero rather than producing `-1` on the card.
 */
export function splitDuration(ms: number | null | undefined): Duration {
  const safe = Number.isFinite(ms) ? Math.max(0, ms as number) : 0;
  const totalSeconds = Math.ceil(safe / 1000);
  return {
    hours: Math.floor(totalSeconds / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

/**
 * The largest two units of a span, rounded up **at the unit being shown**.
 *
 * Rounding at the unit matters more than it looks. Splitting first and rounding
 * second turns 2h 59m 30s into "saa 2 dakika 59" — arithmetically sound, but the
 * reader is told two hours when three are nearly up. Rounding to the nearest
 * minute first gives "saa 3 dakika 0", which is what a person would say.
 *
 * Seconds are dropped above a minute: a card that reads "saa 2 dakika 15
 * sekunde 41" is a stopwatch, not a note about when a test opens. They appear
 * only in the last minute, where they are the whole information.
 */
export function coarseDuration(ms: number | null | undefined): Duration {
  const safe = Number.isFinite(ms) ? Math.max(0, ms as number) : 0;

  // Branch on the raw span, not on the rounded minutes: 41 seconds rounds up to
  // one minute, which would print "dakika 1" for something under a minute.
  if (safe < 60_000) {
    return { hours: 0, minutes: 0, seconds: Math.ceil(safe / 1000) };
  }

  const totalMinutes = Math.ceil(safe / 60_000);
  if (totalMinutes >= 60) {
    return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60, seconds: 0 };
  }
  return { hours: 0, minutes: totalMinutes, seconds: 0 };
}

/** True while the exam is close enough that the countdown should stand out. */
export const URGENT_MS = 5 * MINUTE;

/** The last stretch where the countdown is shown to the second. */
const SECOND_GRANULARITY_MS = 60_000;

/**
 * How long a card's clock may sleep before it must look at the time again.
 *
 * `null` means the window is closed and nothing more will change, so the timer
 * can be dropped entirely. Otherwise the value is bounded by the next of:
 *
 * - the next phase change (start, or end), because that flips the badge and the
 *   button as well as the number;
 * - the next whole-minute rollover of the countdown, above a minute, since the
 *   label only changes then;
 * - one second, inside the last minute, where seconds are on screen.
 *
 * Sleeping to the exact rollover instead of polling every second is what keeps a
 * list of cards from re-rendering 10,800 times to display the same "saa 3".
 */
export function nextTickDelay(
  startMs: number | null,
  endMs: number | null,
  now: number,
): number | null {
  const upcoming = [startMs, endMs]
    .filter((v): v is number => v != null && Number.isFinite(v) && v > now)
    .sort((a, b) => a - b);

  if (upcoming.length === 0) return null;

  const remaining = upcoming[0] - now;

  // Inside the last minute the seconds are on screen, so wake on each whole
  // second of the countdown. Returning `remaining` here would be a single
  // 45-second sleep on a label that is meant to count down.
  if (remaining <= SECOND_GRANULARITY_MS) {
    const toSecond = remaining % 1000;
    return Math.min(remaining, toSecond === 0 ? 1000 : toSecond);
  }

  const toMinuteRollover = remaining % 60_000;
  return toMinuteRollover === 0 ? 60_000 : toMinuteRollover;
}

/**
 * Sorts the way a student wants to meet their exams: the one they can sit right
 * now, then the next one to open, then the rest, with finished ones last.
 *
 * The API returns newest-first by `created_at`, which put a test that closed
 * last month above the one open this minute.
 */
export function examRank(phase: ExamPhase): number {
  switch (phase) {
    // An exam with no window at all is always sittable, so it belongs with the
    // ones that are open now rather than below the ones yet to open.
    case "live":
    case "unscheduled":
      return 0;
    case "before":
      return 1;
    case "ended":
      return 3;
  }
}
