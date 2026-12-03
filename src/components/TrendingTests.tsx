import { Link } from "@tanstack/react-router";
import { ArrowRight, Flame, Trophy } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { Odometer } from "@/components/Odometer";
import { barWidth, formatShare, type TrendingEntry } from "@/lib/examTrending";

/**
 * The busiest tests, as a ranked board.
 *
 * Three decisions worth keeping:
 *
 * - **Bars scale to the leader, not to the total.** With six papers the leader
 *   would otherwise fill 40% of the track and every row would look half empty.
 *   The leader always reaches the end, so the reader compares tests to each
 *   other — which is what a ranking is for.
 * - **The number is the count, the percentage is secondary.** "412" answers the
 *   question; "38%" only means something beside the other rows.
 * - **The rank badge is not a medal for every row.** Only the leader gets the
 *   trophy; the rest are plain numerals, so the top of the board is obvious
 *   without four identical gold circles.
 */
export function TrendingTests({
  entries,
  total,
  loading = false,
}: {
  entries: TrendingEntry[];
  total: number;
  loading?: boolean;
}) {
  const { t } = useI18n();

  return (
    <section className="mt-12">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-3 font-display text-xl font-extrabold tracking-tight md:text-2xl">
            <span className="h-6 w-1.5 rounded-full bg-gradient-to-b from-secondary to-primary" />
            {t("trending_title")}
            <span className="inline-flex items-center gap-1 rounded-full bg-secondary/15 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] text-secondary-foreground dark:text-secondary">
              <Flame className="h-2.5 w-2.5" />
              {t("trending_kicker")}
            </span>
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("trending_sub")}</p>
        </div>

        <div className="text-right">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {t("trending_total")}
          </div>
          <Odometer value={total} className="text-lg font-extrabold text-foreground" />
        </div>
      </div>

      <div className="overflow-hidden rounded-3xl border border-primary/20 bg-gradient-to-br from-card via-card to-secondary/[0.05] shadow-[var(--shadow-soft)]">
        {loading && entries.length === 0 ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <div className="h-8 w-8 shrink-0 animate-pulse rounded-lg bg-muted" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="h-3 w-24 animate-pulse rounded bg-muted" />
                  <div className="h-2 w-full animate-pulse rounded-full bg-muted" />
                </div>
              </div>
            ))}
            <p className="sr-only">{t("trending_loading")}</p>
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-muted">
              <Flame className="h-5 w-5 text-muted-foreground/60" />
            </span>
            <p className="max-w-xs text-sm text-muted-foreground">{t("trending_empty")}</p>
            <Link
              to="/exams"
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
            >
              {t("trending_cta")}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : (
          <ol className="divide-y divide-border/60">
            {entries.map((entry) => {
              const leader = entries[0];
              const width = barWidth(entry.count, leader?.count ?? 0);
              return (
                <li
                  key={entry.key}
                  className="group relative flex items-center gap-3 px-4 py-3 transition-colors hover:bg-primary/[0.035] sm:px-5"
                >
                  {/* The rank: a trophy for the leader, a numeral for the rest. */}
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-black tabular-nums ${
                      entry.rank === 1
                        ? "bg-gradient-to-br from-amber-400 to-amber-600 text-white shadow-sm"
                        : "bg-primary/10 text-primary"
                    }`}
                  >
                    {entry.rank === 1 ? <Trophy className="h-4 w-4" /> : entry.rank}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-sm font-bold tracking-tight text-foreground">
                        {entry.name}
                        {entry.rank === 1 && (
                          <span className="ml-2 align-middle text-[9px] font-black uppercase tracking-[0.12em] text-amber-600 dark:text-amber-400">
                            {t("trending_leader")}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-sm font-extrabold tabular-nums text-foreground">
                        {entry.count.toLocaleString("en-US")}
                      </span>
                    </div>

                    {/* A single track, the filled part scaled to the leader. */}
                    <div className="mt-1.5 flex items-center gap-2">
                      <div
                        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                        role="img"
                        aria-label={`${entry.name}: ${entry.count} ${t("trending_takers")}`}
                      >
                        <div
                          className={`h-full rounded-full transition-[width] duration-700 ease-out ${
                            entry.rank === 1
                              ? "bg-gradient-to-r from-secondary to-emerald-500"
                              : "bg-gradient-to-r from-primary/70 to-primary"
                          }`}
                          style={{ width: `${Math.round(width * 100)}%` }}
                        />
                      </div>
                      <span className="shrink-0 text-[10px] font-semibold tabular-nums text-muted-foreground">
                        {formatShare(entry.share)}
                      </span>
                    </div>

                    <div className="mt-0.5 truncate text-[10px] leading-[15px] text-muted-foreground">
                      {[entry.academicYear, entry.studyYear && t("year_n", { n: entry.studyYear })]
                        .filter(Boolean)
                        .join(" · ") || "\u00A0"}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-border/60 bg-muted/30 px-4 py-2.5 sm:px-5">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {t("trending_ranked")} · {entries.length}
          </span>
          <Link
            to="/exams"
            className="group inline-flex items-center gap-1 text-xs font-bold text-primary"
          >
            {t("trending_cta")}
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
