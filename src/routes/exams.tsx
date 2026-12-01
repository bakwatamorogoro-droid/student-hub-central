import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { getDeviceId } from "@/lib/device-id";
import { formatEat } from "@/lib/time";
import {
  Clock,
  User,
  GraduationCap,
  Phone,
  CheckCircle2,
  Calendar,
  FileSearch,
  WifiOff,
  FilterX,
  RefreshCw,
} from "lucide-react";
import { toast } from "@/lib/toast";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ExamHero, BigSystemTitle } from "@/components/ExamHero";

import { findStudentsByQuery } from "@/lib/studentSearch";
import { courseFromRow, courseLabel } from "@/lib/examBuilder";
import { StudentMatchesPicker, type Student } from "@/components/StudentMatchesPicker";
import {
  categoryCounts,
  examsInCategory,
  testLabel,
  TEST_CATEGORIES,
  type TestCategory,
} from "@/lib/examCatalog";
import { storageGet, storageSet } from "@/lib/safe-storage";
import { examListState } from "@/lib/examListState";
import { EmptyState } from "@/components/EmptyState";
import { ExamCardSkeleton } from "@/components/ExamCardSkeleton";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/exams")({
  component: ExamsPage,
  head: () => ({
    meta: [
      { title: "Mitihani Iliyopangwa — Islamic Studies Test" },
      { name: "description", content: "Orodha ya mitihani iliyopangwa ya Islamic Studies." },
      { property: "og:title", content: "Mitihani Iliyopangwa — Islamic Studies Test" },
    ],
  }),
});

/** A published exam, as the list needs it. Other columns are unused here. */
type ExamRow = {
  id: string;
  title: string | null;
  description?: string | null;
  duration_minutes: number | null;
  start_time: string | null;
  end_time: string | null;
  test_number?: number | null;
  course_name?: string | null;
  course_code?: string | null;
};

function ExamsPage() {
  const nav = useNavigate();
  const { t } = useI18n();
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [regInput, setRegInput] = useState("");
  const [student, setStudent] = useState<Student | null>(null);
  const [matches, setMatches] = useState<Student[]>([]);
  const [checking, setChecking] = useState(false);
  const [category, setCategory] = useState<TestCategory | "all">("all");
  // The list starts empty on purpose, but "empty" is not the same as "loaded
  // and there is nothing". Without these two flags the page announced that no
  // exam had been scheduled for the ~1 s the fetch took, on a page that was
  // about to list several.
  const [loadingExams, setLoadingExams] = useState(true);
  const [examsFailed, setExamsFailed] = useState(false);

  const loadExams = useCallback(async () => {
    setLoadingExams(true);
    setExamsFailed(false);
    // Only published exams are shown, and every signed-in student sees all of
    // them — see `examCatalog` for why the academic filter was removed.
    const { data, error } = await supabase
      .from("exams")
      .select("*")
      .eq("published", true)
      .order("created_at", { ascending: false });
    if (error) {
      setExamsFailed(true);
      setExams([]);
    } else {
      setExams((data ?? []) as ExamRow[]);
    }
    setLoadingExams(false);
  }, []);

  useEffect(() => {
    const r = storageGet("student_reg");
    if (r) {
      setRegInput(r);
      lookup(r);
    }
    void loadExams();
  }, []);

  const counts = categoryCounts(exams);
  const filteredExams = examsInCategory(exams, category);

  const listState = examListState({
    identified: !!student,
    loading: loadingExams,
    failed: examsFailed,
    visibleCount: filteredExams.length,
    totalCount: exams.length,
    filtered: category !== "all",
  });

  const confirmStudent = (s: Student) => {
    setStudent(s);
    setMatches([]);
    setRegInput(s.reg_no);
    storageSet("student_reg", s.reg_no);
  };

  const lookup = async (reg: string) => {
    if (!reg) return;
    setChecking(true);
    const results = (await findStudentsByQuery(reg)) as Student[];
    setChecking(false);
    if (results.length === 0) {
      toast.error("Hakuna mwanafunzi anayelingana. Hakikisha umeandika sahihi au jisajili.");
      setStudent(null);
      setMatches([]);
      return;
    }
    if (results.length === 1) {
      confirmStudent(results[0]);
      return;
    }
    setStudent(null);
    setMatches(results);
    toast.info(`Tumepata ${results.length} wanafunzi — chagua wewe ni nani.`);
  };

  const now = Date.now();
  const status = (e: ExamRow) => {
    const s = e.start_time ? new Date(e.start_time).getTime() : 0;
    const en = e.end_time ? new Date(e.end_time).getTime() : Infinity;
    if (now < s) return { label: t("exams_not_started"), can: false, tone: "soon" as const };
    if (now > en) return { label: t("exams_ended"), can: false, tone: "done" as const };
    return { label: t("exams_available_now"), can: true, tone: "live" as const };
  };

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="container mx-auto px-4 py-8 max-w-5xl">
        <ExamHero />
        <Card className="mb-6 border-2 border-primary/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="h-5 w-5" /> Thibitisha Mwanafunzi
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                value={regInput}
                onChange={(e) => setRegInput(e.target.value.toUpperCase())}
                placeholder="Ingiza Reg Namba au jina (mfano: jina la mwisho)"
                className="flex-1"
                onKeyDown={(e) => {
                  if (e.key === "Enter") lookup(regInput);
                }}
              />
              <Button onClick={() => lookup(regInput)} disabled={checking || !regInput}>
                {checking ? "Inathibitisha..." : "Thibitisha"}
              </Button>
            </div>
            {!student && (
              <p className="text-sm text-muted-foreground mt-2">
                Hujajisajili?{" "}
                <Link to="/register" className="text-primary underline">
                  Jisajili hapa
                </Link>
              </p>
            )}
            {student && (
              <div className="mt-4 p-3 rounded-lg bg-primary/5 border border-primary/20 grid sm:grid-cols-2 gap-2 text-sm">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-primary" />
                  <span className="font-bold">{student.full_name}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Phone className="h-4 w-4" /> {student.phone || "-"}
                </div>
                <div>
                  <span className="text-muted-foreground">Reg:</span> {student.reg_no}
                </div>
                <div className="flex items-center gap-2">
                  <GraduationCap className="h-4 w-4" /> {student.course || student.student_group}
                </div>
                <div>
                  <span className="text-muted-foreground">Semina:</span> {student.semina}
                </div>
                <div>
                  <span className="text-muted-foreground">Group:</span> {student.student_group}
                </div>
                <div>
                  <span className="text-muted-foreground">Mwaka:</span>{" "}
                  {student.study_year ? `Mwaka wa ${student.study_year}` : "Haujawekwa"}
                </div>
                <div>
                  <span className="text-muted-foreground">Kitaaluma:</span>{" "}
                  {student.academic_year || "Haujawekwa"}
                </div>
              </div>
            )}
            {matches.length > 0 && (
              <StudentMatchesPicker
                matches={matches}
                onConfirm={confirmStudent}
                onCancel={() => setMatches([])}
              />
            )}
          </CardContent>
        </Card>

        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-extrabold tracking-tight md:text-2xl">
              Mitihani Iliyopangwa
            </h2>
            {/* Only a real count when there is something to count. A "0
                inapatikana" line would repeat the empty state above it. */}
            {listState.kind === "ready" && (
              <p className="mt-1 text-xs font-medium text-muted-foreground">
                {filteredExams.length === 1
                  ? t("exams_count_one")
                  : t("exams_count_many", { n: filteredExams.length })}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              className="h-9 w-9 shrink-0 rounded-xl"
              onClick={() => void loadExams()}
              disabled={loadingExams}
              aria-label={t("exams_refresh")}
              title={t("exams_refresh")}
            >
              <RefreshCw className={`h-4 w-4 ${loadingExams ? "animate-spin" : ""}`} />
            </Button>
            <Select value={category} onValueChange={(v) => setCategory(v as TestCategory | "all")}>
              <SelectTrigger className="w-44 rounded-xl">
                <SelectValue placeholder="Aina ya mtihani" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Zote ({counts.all})</SelectItem>
                {TEST_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    Test {c.slice(4)} ({counts[c]})
                  </SelectItem>
                ))}
                <SelectItem value="others">Others ({counts.others})</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {/* One branch per real state. The old page had two: "no student" and
              "empty list", and the second was true for the first second of
              every visit — which is why a healthy page announced that nothing
              had been scheduled. */}
          {listState.kind === "needs_identity" && (
            <EmptyState
              icon={User}
              kicker={t("exams")}
              title={t("exams_needs_identity_title")}
              sub={t("exams_needs_identity_sub")}
              tone="neutral"
              secondary={
                <Link to="/register" className="text-sm font-semibold text-primary underline">
                  {t("register")}
                </Link>
              }
            />
          )}

          {listState.kind === "loading" && (
            <>
              <p className="sr-only" role="status" aria-live="polite">
                {t("exams_loading_title")}
              </p>
              <ExamCardSkeleton />
            </>
          )}

          {listState.kind === "failed" && (
            <EmptyState
              icon={WifiOff}
              kicker={t("exams")}
              title={t("exams_failed_title")}
              sub={t("exams_failed_sub")}
              tone="error"
              action={{ label: t("exams_failed_cta"), onClick: () => void loadExams() }}
            />
          )}

          {listState.kind === "empty_all" && (
            <EmptyState
              icon={FileSearch}
              kicker={t("exams")}
              title={t("exams_empty_title")}
              emphasis="mtihani"
              sub={t("exams_empty_sub")}
              tone="waiting"
              action={{ label: t("exams_refresh"), onClick: () => void loadExams() }}
            />
          )}

          {listState.kind === "empty_filter" && (
            <EmptyState
              icon={FilterX}
              kicker={t("exams")}
              title={t("exams_empty_filter_title")}
              emphasis="mtihani"
              sub={t("exams_empty_filter_sub")}
              tone="waiting"
              action={{ label: t("exams_empty_filter_cta"), onClick: () => setCategory("all") }}
            />
          )}

          {listState.kind === "ready" &&
            filteredExams.map((e) => {
              const st = status(e);
              const label = testLabel(e);
              const course = courseLabel(courseFromRow(e));
              const tone =
                st.tone === "live"
                  ? {
                      chip: "bg-secondary/20 text-secondary-foreground dark:text-secondary",
                      dot: "bg-secondary",
                      bar: "from-secondary to-secondary/40",
                    }
                  : st.tone === "soon"
                    ? {
                        chip: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
                        dot: "bg-sky-500",
                        bar: "from-sky-500/60 to-sky-500/10",
                      }
                    : {
                        chip: "bg-muted text-muted-foreground",
                        dot: "bg-muted-foreground/50",
                        bar: "from-muted-foreground/30 to-transparent",
                      };

              return (
                <Card
                  key={e.id}
                  className="group relative flex flex-col overflow-hidden rounded-2xl border border-primary/15 bg-gradient-to-br from-card via-card to-primary/5 shadow-[var(--shadow-soft)] transition-[transform,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:border-primary/45 hover:shadow-[var(--shadow-float)]"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-12 -top-12 h-32 w-32 rounded-full bg-primary/10 blur-2xl transition-opacity duration-300 group-hover:opacity-150"
                  />
                  {/* A hairline that fills to the left edge in the exam's own
                      tone: reads as a status light without another badge. */}
                  <div className={`h-1 w-full bg-gradient-to-r ${tone.bar}`} aria-hidden="true" />

                  <CardHeader className="relative pb-2">
                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.1em] ${tone.chip}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
                        {st.label}
                      </span>
                      {label && (
                        <span className="inline-flex items-center rounded-full bg-blue-500/12 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-blue-700 dark:text-blue-300">
                          {label}
                        </span>
                      )}
                      {course && (
                        <span className="inline-flex items-center rounded-full bg-secondary/20 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em]">
                          {course}
                        </span>
                      )}
                    </div>
                    <CardTitle className="text-base font-extrabold leading-snug tracking-tight md:text-lg">
                      {e.title}
                    </CardTitle>
                  </CardHeader>

                  <CardContent className="relative flex flex-1 flex-col">
                    {e.description && (
                      <p className="mb-3 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                        {e.description}
                      </p>
                    )}

                    <div className="mb-4 grid gap-1.5 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 shrink-0 text-primary" />
                        {e.duration_minutes != null
                          ? t("exams_minutes", { n: e.duration_minutes })
                          : "—"}
                      </span>
                      {e.start_time && (
                        <span className="flex items-center gap-1.5">
                          <Calendar className="h-3.5 w-3.5 shrink-0 text-primary" />
                          Huanza: {formatEat(e.start_time)}
                        </span>
                      )}
                      {e.end_time && (
                        <span className="flex items-center gap-1.5">
                          <Calendar className="h-3.5 w-3.5 shrink-0 text-primary" />
                          Humalizika: {formatEat(e.end_time)}
                        </span>
                      )}
                    </div>

                    {/* `mt-auto` keeps the buttons on one line across a row of
                        cards whose descriptions differ in length. */}
                    <Button
                      className="mt-auto w-full rounded-xl font-bold"
                      disabled={!student || !st.can}
                      onClick={() =>
                        nav({
                          to: "/exam/$examId",
                          params: { examId: e.id },
                          search: { qid: undefined, mode: undefined },
                        })
                      }
                    >
                      {student ? t("exams_start_cta") : t("exams_start_needs_identity")}
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
        </div>

        <BigSystemTitle sub="Islamic Studies · Mtandaoni" />
      </main>
    </div>
  );
}
