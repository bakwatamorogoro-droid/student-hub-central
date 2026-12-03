import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { Card, CardContent } from "@/components/ui/card";
import {
  UserPlus,
  FileText,
  Trophy,
  Shield,
  Users,
  UsersRound,
  ClipboardCheck,
  Eye,
  ArrowRight,
  CalendarCheck,
  GraduationCap,
  PlayCircle,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { getDeviceId } from "@/lib/device-id";
import { HomeHero } from "@/components/HomeHero";
import { UpdateTaarifaCard } from "@/components/UpdateTaarifaCard";
import { DashboardActionCard } from "@/components/DashboardActionCard";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { Odometer } from "@/components/Odometer";
import { ExamHistoryTicker } from "@/components/ExamHistoryTicker";
import { TrendingTests } from "@/components/TrendingTests";
import { CountTicker, type TickerFrame } from "@/components/CountTicker";
import { testCategory, TEST_NUMBERS } from "@/lib/examCatalog";
import { buildExamHistory, type ExamHistoryEntry, type HistoryExam } from "@/lib/examHistory";
import { buildTrending, type TrendingEntry } from "@/lib/examTrending";
import { loadTakerCounts } from "@/lib/takerCounts";

export const Route = createFileRoute("/")({
  component: Index,
  head: () => ({
    meta: [
      { title: "Islamic Studies Test Online" },
      {
        name: "description",
        content:
          "Islamic Studies Test Online — fanya mitihani, angalia maswali ya semester, na fuatilia matokeo yako.",
      },
      { property: "og:title", content: "Islamic Studies Test Online" },
      {
        property: "og:description",
        content: "Islamic Studies Test Online — mitihani na maswali ya semester.",
      },
    ],
  }),
});

type TestStat = { key: string; labelKey: string; count: number };

/** Read by the home stats so the admin can hide a counter without a rebuild. */
type StatVisibility = { showSubmissions: boolean; showTest1: boolean };

function Index() {
  const { t } = useI18n();
  const [stats, setStats] = useState({ students: 0, submissions: 0, visitsToday: 0 });
  const [testStats, setTestStats] = useState<TestStat[]>([]);
  const [history, setHistory] = useState<ExamHistoryEntry[]>([]);
  const [trending, setTrending] = useState<{ entries: TrendingEntry[]; total: number }>({
    entries: [],
    total: 0,
  });
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [vis, setVis] = useState<StatVisibility>({
    showSubmissions: true,
    showTest1: true,
  });

  // One frame per test category, so the "submissions per test" slot carries the
  // whole list instead of needing a card each. A hidden Test 1 drops its frame
  // rather than showing a dash, since a rotating card has no room to explain it.
  const testFrames: TickerFrame[] = testStats
    .filter((ts) => ts.key !== "test1" || vis.showTest1)
    .map((ts) => ({
      key: ts.key,
      count: ts.count,
      name: t(ts.labelKey),
      meta: null,
      label: t("took"),
    }));

  useEffect(() => {
    (async () => {
      try {
        const did = getDeviceId();
        if (did) {
          await supabase.from("daily_visits").insert({ device_id: did }).select().maybeSingle();
        }
      } catch {
        /* duplicate per day is fine */
      }

      const { data: settings } = await supabase
        .from("app_settings")
        .select("show_submissions_stat, show_test1_stat")
        .eq("id", 1)
        .single();
      const s0 = settings as {
        show_submissions_stat: boolean | null;
        show_test1_stat: boolean | null;
      } | null;
      const visibility: StatVisibility = {
        showSubmissions: s0?.show_submissions_stat !== false,
        showTest1: s0?.show_test1_stat !== false,
      };
      setVis(visibility);

      const today = new Date();
      const tzOffset = today.getTimezoneOffset() * 60000;
      const localDate = new Date(today.getTime() - tzOffset).toISOString().slice(0, 10);
      // A visible counter counts every taker. `stats_hidden_at` is only a record
      // of when the admin last hid one; it used to also cut the window, which
      // meant re-showing a counter still read "3" instead of the real total, and
      // hiding Test 1 silently truncated Test 2 as well.
      const [s, sub, v, ex] = await Promise.all([
        supabase.from("students").select("id", { count: "exact", head: true }),
        supabase
          .from("submissions")
          .select("id", { count: "exact", head: true })
          .not("submitted_at", "is", null),
        supabase
          .from("daily_visits")
          .select("id", { count: "exact", head: true })
          .eq("visit_date", localDate),
        supabase
          .from("exams")
          .select(
            "id,title,test_number,start_time,created_at,target_academic_year,target_study_year",
          ),
      ]);
      setStats({ students: s.count || 0, submissions: sub.count || 0, visitsToday: v.count || 0 });

      const exams = (ex.data || []) as (HistoryExam & { test_number: number | null })[];

      // One aggregate for every exam, instead of a `count` request per exam. The
      // old loop was fine for three papers and would have been fifty round trips
      // after a semester's scheduling — on the page every visitor opens first.
      const { counts: countsByExam, ok: countsOk } = await loadTakerCounts(exams.map((e) => e.id));
      setTrendingLoading(false);
      if (countsOk) setTrending(buildTrending(exams, countsByExam));

      // Only keys are stored here: translating inside this one-shot effect would
      // freeze the label to whichever language was active on first paint.
      const groups: { key: string; labelKey: string }[] = [
        ...TEST_NUMBERS.map((n) => ({ key: `test${n}`, labelKey: `test_${n}` })),
        { key: "others", labelKey: "test_other" },
      ];
      // Per-test totals come from the same counts, so this costs no extra request.
      // Filed by the admin's `test_number`, with the title only as a fallback, so
      // a Test 1 named "MAJARIO" counts as Test 1 here too.
      const results = groups.map((g) => ({
        ...g,
        count: exams
          .filter((e) => testCategory(e) === g.key)
          .reduce((sum, e) => sum + (countsByExam[e.id] ?? 0), 0),
      }));
      // A failed count must not repaint every card as "0" — keep what is shown.
      if (countsOk) setTestStats(results);

      if (countsOk) setHistory(buildExamHistory(exams, countsByExam));
    })();
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-background to-primary/5 relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute top-20 -left-20 w-96 h-96 rounded-full bg-primary/20 blur-3xl animate-pulse" />
        <div
          className="absolute bottom-40 -right-20 w-[28rem] h-[28rem] rounded-full bg-emerald-500/15 blur-3xl animate-pulse"
          style={{ animationDelay: "1.5s" }}
        />
      </div>
      <AnnouncementBanner />
      <SiteHeader />
      <main className="container mx-auto px-4 py-6 max-w-6xl">
        <HomeHero />

        {/* E-LEARNING — the owner asked for this in front of the page, so it
            sits above everything else a student sees on arrival. Kept as a
            single compact banner so it leads without pushing the tiles down. */}
        <div className="animate-fade-in mb-3">
          <Link to="/elessons" className="group block">
            {/* A fixed dark banner in both themes: `--primary` turns light in
                dark mode, which would leave white copy on a pale blue. */}
            <Card className="relative overflow-hidden border-2 border-sky-500/30 bg-gradient-to-br from-slate-900 via-sky-900 to-teal-900 text-white shadow-soft transition-all duration-300 hover:-translate-y-0.5 hover:shadow-float">
              <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full bg-sky-400/25 blur-2xl" />
              <div className="absolute -bottom-12 -left-8 h-32 w-32 rounded-full bg-teal-400/20 blur-2xl" />
              <CardContent className="relative flex items-center gap-3 p-4">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 shadow-lg backdrop-blur">
                  <GraduationCap className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="inline-flex items-center gap-1 rounded-full border border-white/30 bg-white/15 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] backdrop-blur">
                    <PlayCircle className="h-2.5 w-2.5" /> {t("el_kicker")}
                  </div>
                  <h2 className="mt-1 font-display text-lg font-extrabold leading-tight tracking-tight">
                    {t("elearning")}
                  </h2>
                  <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-white/85">
                    {t("el_card_sub")}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-xs font-bold">
                  <span className="hidden sm:inline">{t("el_watch")}</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </div>
              </CardContent>
            </Card>
          </Link>
        </div>

        {/* Update Taarifa — the self-service flow, one tap from the dashboard */}
        <div className="animate-fade-in mb-3">
          <UpdateTaarifaCard />
        </div>

        {/* The four things a student opens daily, as equal compact tiles: 2x2 on
            a phone, one row of four from `md`. Attendance keeps the first
            position because it is the one used during a lecture. */}
        <div className="mb-4 grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4">
          <DashboardActionCard
            to="/attendance"
            tone="emerald"
            icon={CalendarCheck}
            kicker={t("attendance_kicker")}
            title={t("nav_attendance")}
            sub={t("attendance_card_sub")}
            cta={t("attendance_open_now")}
          />
          <DashboardActionCard
            to="/exams"
            tone="primary"
            icon={FileText}
            kicker={t("do_exam_kicker")}
            title={t("do_exam")}
            sub={t("do_exam_sub")}
            cta={t("start_now")}
            delay={70}
          />
          <DashboardActionCard
            to="/quiz"
            tone="violet"
            icon={Users}
            kicker={t("quiz_badge")}
            title={t("quiz")}
            sub={t("quiz_sub")}
            cta={t("quiz_cta")}
            delay={140}
          />
          <DashboardActionCard
            to="/group"
            tone="sky"
            icon={UsersRound}
            kicker={t("gh_card_kicker")}
            title={t("gh_title")}
            sub={t("gh_card_sub")}
            cta={t("gh_card_cta")}
            delay={210}
          />
        </div>

        {/* TAKWIMU — one panel, not a scatter of cards.
            The old block put four stats in a four-column grid and then dropped
            a single card into a second four-column grid underneath, so half the
            width sat empty and the eye had to re-find the left edge twice. One
            panel with a divider does the same job in one block. */}
        <section className="mt-12">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <h2 className="flex items-center gap-3 font-display text-xl font-extrabold tracking-tight md:text-2xl">
              <span className="h-6 w-1.5 rounded-full bg-gradient-to-b from-primary to-secondary" />
              {t("stats_title")}
            </h2>
            <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              {t("per_test_title")}
            </span>
          </div>

          <div className="overflow-hidden rounded-3xl border border-primary/20 bg-gradient-to-br from-card via-card to-primary/[0.04] shadow-[var(--shadow-soft)]">
            <div className="grid divide-y divide-border/60 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
              <div className="group relative p-5 transition-colors hover:bg-primary/[0.04]">
                <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary/12">
                  <Users className="h-5 w-5 text-primary" />
                </span>
                <Odometer value={stats.students} className="text-3xl font-extrabold" />
                <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {t("stat_registered")}
                </div>
              </div>

              {vis.showSubmissions ? (
                <div className="group relative p-5 transition-colors hover:bg-secondary/[0.06]">
                  <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-secondary/20">
                    <ClipboardCheck className="h-5 w-5 text-primary" />
                  </span>
                  <ExamHistoryTicker entries={history} total={stats.submissions} />
                </div>
              ) : (
                <div className="p-5">
                  <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-muted">
                    <ClipboardCheck className="h-5 w-5 text-muted-foreground/50" />
                  </span>
                  <div className="text-3xl font-extrabold text-muted-foreground/40">—</div>
                  <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {t("stat_took_exam")}
                  </div>
                </div>
              )}

              <div className="group relative p-5 transition-colors hover:bg-emerald-500/[0.05]">
                <div className="relative mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15">
                  <Eye className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                  <span className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-ping rounded-full bg-emerald-500" />
                  <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-500" />
                </div>
                <Odometer value={stats.visitsToday} className="text-3xl font-extrabold" />
                <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {t("stat_visits_today")}
                </div>
              </div>

              {/* The fourth cell is a way in, not a number: it is the only
                  thing in the panel a student can act on. */}
              <Link
                to="/results"
                className="group relative block p-5 transition-colors hover:bg-amber-500/[0.07]"
              >
                <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15">
                  <Trophy className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                </span>
                <div className="flex items-center gap-1.5 font-extrabold tracking-tight">
                  {t("view_results")}
                  <ArrowRight className="h-4 w-4 text-amber-600 transition-transform group-hover:translate-x-0.5 dark:text-amber-400" />
                </div>
                <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {t("view_results_sub")}
                </div>
              </Link>
            </div>

            {/* The per-test ticker as a foot strip, where it reads as a detail
                of the panel rather than as a lonely card on an empty row. */}
            <div className="flex items-center gap-3 border-t border-border/60 bg-muted/30 px-5 py-3">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/12">
                <ClipboardCheck className="h-4 w-4 text-primary" />
              </span>
              <CountTicker frames={testFrames} />
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Link to="/register" className="group">
              <Card className="h-full border-2 transition-[transform,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:border-primary hover:shadow-[var(--shadow-float)]">
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary/60">
                    <UserPlus className="h-5 w-5 text-primary-foreground" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold">{t("register")}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{t("get_reg")}</div>
                  </div>
                  <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </CardContent>
              </Card>
            </Link>
            <Link to="/admin" className="group">
              <Card className="h-full border-2 bg-gradient-to-br from-muted to-transparent transition-[transform,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:border-primary hover:shadow-[var(--shadow-float)]">
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted">
                    <Shield className="h-5 w-5 text-primary" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold">{t("admin")}</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {t("teachers_only")}
                    </div>
                  </div>
                  <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </CardContent>
              </Card>
            </Link>
          </div>
        </section>

        <TrendingTests
          entries={trending.entries}
          total={trending.total}
          loading={trendingLoading}
        />
      </main>
    </div>
  );
}
