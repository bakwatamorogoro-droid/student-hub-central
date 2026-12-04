import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { getDeviceId } from "@/lib/device-id";
import {
  User,
  GraduationCap,
  Phone,
  CheckCircle2,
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
import { ExamCard } from "@/components/ExamCard";
import { examRank, examTiming } from "@/lib/examTiming";
import { serverNow, syncServerClock, useServerClock } from "@/lib/serverClock";
import { NO_EXAMS_IMAGE } from "@/lib/mediaAssets";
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

  // Exams come back newest-first by `created_at`, which put a test that closed
  // last month above the one open this minute. Order by what the student can act
  // on: open first, then the next to open (soonest first), then closed.
  // The server's clock, corrected for a phone whose own time is wrong.
  useServerClock();
  const nowMs = serverNow();
  const sortedExams = [...filteredExams].sort((a, b) => {
    const ta = examTiming(a.start_time, a.end_time, nowMs);
    const tb = examTiming(b.start_time, b.end_time, nowMs);
    const byRank = examRank(ta.phase) - examRank(tb.phase);
    if (byRank !== 0) return byRank;
    if (ta.phase === "before" && tb.phase === "before") {
      return (ta.msToStart ?? 0) - (tb.msToStart ?? 0);
    }
    return 0;
  });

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
              onClick={() => {
                // Re-measure the clock first: the reason a student presses this is
                // usually that the list disagrees with the hall about whether the
                // paper is open, and re-fetching alone would keep the wrong answer.
                void syncServerClock(true).then(() => loadExams());
              }}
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
              image={{ src: NO_EXAMS_IMAGE, alt: t("exams_empty_image_alt") }}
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
            sortedExams.map((e, i) => (
              <ExamCard
                key={e.id}
                exam={e}
                index={i}
                label={testLabel(e)}
                course={courseLabel(courseFromRow(e))}
                identified={!!student}
                onStart={() =>
                  nav({
                    to: "/exam/$examId",
                    params: { examId: e.id },
                    search: { qid: undefined, mode: undefined },
                  })
                }
              />
            ))}
        </div>

        <BigSystemTitle sub="Islamic Studies · Mtandaoni" />
      </main>
    </div>
  );
}
