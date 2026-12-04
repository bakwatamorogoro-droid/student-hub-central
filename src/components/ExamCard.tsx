import { useI18n } from "@/lib/i18n";
import {
  coarseDuration,
  examTiming,
  nextTickDelay,
  splitDuration,
  URGENT_MS,
  type ExamPhase,
} from "@/lib/examTiming";
import { serverNow, useServerClock } from "@/lib/serverClock";
import { formatEat } from "@/lib/time";
import { ArrowRight, CalendarClock, CheckCircle2, Clock, Timer } from "lucide-react";
import { useEffect, useState } from "react";

export type ExamCardData = {
  id: string;
  title: string | null;
  description?: string | null;
  duration_minutes: number | null;
  start_time: string | null;
  end_time: string | null;
  test_number?: number | null;
};

export type ExamCardProps = {
  exam: ExamCardData;
  label?: string | null;
  course?: string | null;
  /** False until the student has confirmed who they are. */
  identified: boolean;
  onStart: () => void;
  /** Staggers the entry so a grid arrives as a cascade, not a wall. */
  index?: number;
};

/**
 * The card's clock.
 *
 * `null` on the first render and set in an effect, so the server and the client
 * agree on the markup. A card that read `Date.now()` while rendering would
 * render one countdown on the server and a different one a moment later in the
 * browser, which React reports as a hydration mismatch.
 *
 * It wakes only when the display can change: on the minute boundaries before the
 * next phase change, and once a second inside the last minute where seconds are
 * shown. A fixed one-second interval would re-render the card 10,800 times to
 * keep showing "saa 3", once for each card in the list.
 */
function useNow(startMs: number | null, endMs: number | null, clockOffset: number): number | null {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    let id = 0;
    let stopped = false;

    const schedule = () => {
      if (stopped) return;
      // The server's clock, not the phone's: a hand-set phone is how an open
      // paper gets announced as closed.
      const t = serverNow();
      setNow(t);

      const delay = nextTickDelay(startMs, endMs, t);
      if (delay == null) return; // The window closed; nothing more will change.

      id = window.setTimeout(schedule, delay);
    };

    schedule();
    return () => {
      stopped = true;
      window.clearTimeout(id);
    };
    // `clockOffset` re-runs this when the measurement lands, so a card that
    // guessed "ended" from the phone's clock is re-judged straight away.
  }, [startMs, endMs, clockOffset]);

  return now;
}

const PHASE_TONE: Record<ExamPhase, { rim: string; chip: string; dot: string; ink: string }> = {
  live: {
    rim: "from-secondary via-secondary/50 to-secondary/10",
    chip: "bg-secondary/20 text-secondary-foreground dark:bg-secondary/25 dark:text-secondary",
    dot: "bg-secondary",
    ink: "text-secondary",
  },
  before: {
    rim: "from-sky-500 via-sky-400/50 to-sky-300/10",
    chip: "bg-sky-500/15 text-sky-700 dark:bg-sky-400/20 dark:text-sky-300",
    dot: "bg-sky-500",
    ink: "text-sky-600 dark:text-sky-400",
  },
  ended: {
    rim: "from-muted-foreground/40 via-muted-foreground/20 to-transparent",
    chip: "bg-muted text-muted-foreground",
    dot: "bg-muted-foreground/50",
    ink: "text-muted-foreground",
  },
  unscheduled: {
    rim: "from-secondary via-secondary/50 to-secondary/10",
    chip: "bg-secondary/20 text-secondary-foreground dark:bg-secondary/25 dark:text-secondary",
    dot: "bg-secondary",
    ink: "text-secondary",
  },
};

/**
 * A published exam.
 *
 * The information is ordered by what a student decides with: the state of the
 * exam, then how long they have, then the title, then the detail. The previous
 * card put the title first and the timing last, so a student scanned a heading
 * before learning whether the test was open.
 */
export function ExamCard({ exam, label, course, identified, onStart, index = 0 }: ExamCardProps) {
  const { t } = useI18n();
  const startMs = exam.start_time ? new Date(exam.start_time).getTime() : null;
  const endMs = exam.end_time ? new Date(exam.end_time).getTime() : null;
  const clockOffset = useServerClock();
  const now = useNow(startMs, endMs, clockOffset);
  // Before the first tick the clock is unknown, so judge the window from now:
  // a one-shot exam with no window must not be disabled on its first frame.
  const timing = examTiming(exam.start_time, exam.end_time, now ?? serverNow());
  const tone = PHASE_TONE[timing.phase];

  const startsAt = formatEat(exam.start_time);
  const endsAt = formatEat(exam.end_time);

  const phaseLabel =
    timing.phase === "live"
      ? t("exams_available_now")
      : timing.phase === "before"
        ? t("exams_not_started")
        : timing.phase === "ended"
          ? t("exams_closed")
          : t("exams_any_time");

  const actionable = timing.phase === "live" || timing.phase === "unscheduled";

  return (
    <article
      style={{ animationDelay: `${Math.min(index, 6) * 60}ms` }}
      className="group relative flex animate-fade-in-up flex-col overflow-hidden rounded-2xl border border-primary/15 bg-card shadow-[var(--shadow-soft)] transition-[transform,border-color,box-shadow] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:border-primary/40 hover:shadow-[var(--shadow-float)]"
    >
      <div className={`h-1 w-full bg-gradient-to-r ${tone.rim}`} aria-hidden="true" />

      <div className="flex flex-1 flex-col p-5">
        <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.1em] ${tone.chip}`}
          >
            {timing.phase === "live" && (
              <span className="relative flex h-1.5 w-1.5">
                <span
                  className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-70 ${tone.dot}`}
                />
                <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${tone.dot}`} />
              </span>
            )}
            {timing.phase !== "live" && <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />}
            {phaseLabel}
          </span>
          {label && (
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-primary">
              {label}
            </span>
          )}
          {course && (
            <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground">
              {course}
            </span>
          )}
        </div>

        <h3 className="font-display text-lg font-extrabold leading-snug tracking-tight text-foreground">
          {exam.title ?? "—"}
        </h3>

        {exam.description && (
          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
            {exam.description}
          </p>
        )}

        {/* The clock: the one number that changes while the student looks at
            it, so it gets its own surface rather than a line of small print.
            A closed exam has no number to show — the button already says so —
            so the box is left out rather than filled with a dash. */}
        {timing.phase !== "ended" && (
          <div className="mt-4 rounded-xl border border-primary/10 bg-muted/40 p-3">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              {timing.phase === "before"
                ? t("exams_opens_in")
                : timing.phase === "live"
                  ? t("exams_time_left")
                  : t("exams_phase_duration")}
            </span>

            <p
              className={`mt-0.5 font-display text-2xl font-black tabular-nums tracking-tight ${
                timing.phase === "live" && (timing.msToEnd ?? Infinity) <= URGENT_MS
                  ? "text-destructive"
                  : tone.ink
              }`}
            >
              {formatRemaining(timing.phase, timing.msToStart, timing.msToEnd, t)}
            </p>

            {timing.progress != null && timing.phase === "live" && (
              <div
                className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-foreground/10"
                role="progressbar"
                aria-label={t("exams_progress_label")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(timing.progress * 100)}
              >
                <div
                  className={`h-full rounded-full bg-gradient-to-r transition-[width] duration-1000 ease-linear ${
                    (timing.msToEnd ?? Infinity) <= URGENT_MS
                      ? "from-destructive to-destructive/60"
                      : "from-secondary to-secondary/50"
                  }`}
                  style={{ width: `${Math.round(timing.progress * 100)}%` }}
                />
              </div>
            )}
          </div>
        )}

        {/* Three facts, each with its own label, so "dakika 45" cannot be read as
            part of the sentence above it. */}
        <dl className="mt-3 grid grid-cols-1 gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground sm:grid-cols-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <Clock className="h-3 w-3 shrink-0 text-primary/70" />
            <dt className="shrink-0">{t("exams_phase_duration")}:</dt>
            <dd className="truncate font-semibold text-foreground/80">
              {exam.duration_minutes != null
                ? t("exams_minutes", { n: exam.duration_minutes })
                : "—"}
            </dd>
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            <CalendarClock className="h-3 w-3 shrink-0 text-primary/70" />
            <dt className="shrink-0">{t("exams_starts_at")}:</dt>
            <dd className="truncate font-semibold text-foreground/80">{startsAt}</dd>
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            <Timer className="h-3 w-3 shrink-0 text-primary/70" />
            <dt className="shrink-0">{t("exams_ends_at")}:</dt>
            <dd className="truncate font-semibold text-foreground/80">{endsAt}</dd>
          </div>
        </dl>

        <button
          type="button"
          disabled={!identified || !actionable}
          onClick={onStart}
          className={`mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-bold transition-[transform,box-shadow,background-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-55 ${
            actionable && identified
              ? "bg-primary text-primary-foreground shadow-[0_1px_2px_-1px_rgb(var(--shadow-brand)/0.4),0_10px_26px_-14px_rgb(var(--shadow-brand)/0.5)] hover:-translate-y-0.5 hover:bg-primary/92"
              : "border border-border bg-muted text-muted-foreground"
          }`}
        >
          {!identified ? (
            t("exams_start_needs_identity")
          ) : timing.phase === "ended" ? (
            <>
              <CheckCircle2 className="h-4 w-4" />
              {t("exams_closed")}
            </>
          ) : timing.phase === "before" ? (
            // The clock above already says how long. "Opening soon" here would
            // be a second, vaguer guess at the same fact — and wrong by hours.
            t("exams_not_started")
          ) : (
            <>
              {t("exams_start_cta")}
              <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
            </>
          )}
        </button>

        {/* Only the not-yet-open case gets a note. The ended state already says
            "Imefungwa" on the button and shows no countdown, so a third line
            restating it would be noise. */}
        {identified && timing.phase === "before" && (
          <p className="mt-2 text-center text-[11px] leading-snug text-muted-foreground">
            {t("exams_not_open_note")}
          </p>
        )}
      </div>
    </article>
  );
}

/**
 * The line under "Time left".
 *
 * `coarseDuration` rather than the raw clock: a card that says "saa 2 dakika 15
 * sekunde 41" is a stopwatch, and a student reading a list does not need one.
 * Seconds appear only under a minute, where they are the whole information.
 */
function formatRemaining(
  phase: ExamPhase,
  msToStart: number | null,
  msToEnd: number | null,
  t: (k: string, vars?: Record<string, string | number>) => string,
): string {
  if (phase === "ended") return "—";
  const ms = phase === "before" ? msToStart : msToEnd;
  if (ms == null) return t("exams_any_time");

  const d = coarseDuration(ms);
  if (d.hours > 0) {
    // "saa 3 dakika 0" is not a thing anyone says; drop the empty minutes.
    return d.minutes > 0
      ? t("exams_hours_mins", { h: d.hours, m: d.minutes })
      : t("exams_hours", { n: d.hours });
  }
  if (d.minutes > 0) return t("exams_mins", { n: d.minutes });
  const s = splitDuration(ms).seconds;
  return t("exams_secs", { n: s });
}
