import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { confirmAction } from "@/lib/alerts";
import { setExamResultsPublished } from "@/lib/appeals";
import { loadTakerCounts, type TakerCounts } from "@/lib/takerCounts";
import {
  TeacherRevisionDialog,
  type TeacherRevisionExam,
} from "@/components/TeacherRevisionDialog";
import {
  BookOpenCheck,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Timer,
  Users,
} from "lucide-react";

export const Route = createFileRoute("/admin/revision")({
  component: Page,
  head: () => ({
    meta: [{ title: "Matokeo — Admin Panel" }],
  }),
});

type ExamRow = {
  id: string;
  title: string;
  test_number: number | null;
  created_at: string;
  published: boolean;
  results_published: boolean;
  results_published_at: string | null;
};

function Page() {
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [counts, setCounts] = useState<TakerCounts>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [answersExam, setAnswersExam] = useState<TeacherRevisionExam | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("exams")
      .select(
        "id, title, test_number, created_at, published, results_published, results_published_at",
      )
      // A paper is usually closed once the sitting is over, which is exactly
      // when its marks get published — filtering on `published` alone hid every
      // finished paper from this page.
      .or("published.eq.true,results_published.eq.true")
      .order("created_at", { ascending: false })
      .limit(120);

    if (error) {
      toast.error("Imeshindikana kupata mitihani.");
      setLoading(false);
      return;
    }

    const rows = (data || []) as ExamRow[];
    setExams(rows);
    const tallied = await loadTakerCounts(rows.map((e) => e.id));
    if (tallied.ok) setCounts(tallied.counts);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleMarks = async (exam: ExamRow, publish: boolean) => {
    if (publish) {
      const ok = await confirmAction(
        "Kutangaza alama?",
        `Alama za "${exam.title}" zitaonekana kwa wanafunzi wote waliowasilisha. Hakikisha usahihishaji umekamilika.`,
        "Ndiyo, tangaza",
      );
      if (!ok) return;
    }
    setBusy(exam.id);
    const res = await setExamResultsPublished(exam.id, publish);
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message || "Imeshindikana kubadilisha hali ya matokeo.");
      return;
    }
    setExams((list) =>
      list.map((e) =>
        e.id === exam.id
          ? {
              ...e,
              results_published: publish,
              results_published_at: publish ? new Date().toISOString() : null,
            }
          : e,
      ),
    );
    toast.success(publish ? "Alama zimetangazwa." : "Alama zimefichwa.");
  };

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return exams;
    return exams.filter(
      (e) => e.title.toLowerCase().includes(term) || String(e.test_number ?? "").includes(term),
    );
  }, [exams, query]);

  const publishedCount = exams.filter((e) => e.results_published).length;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 p-4 md:p-6">
      <section className="relative overflow-hidden rounded-3xl border-2 border-primary/20 bg-gradient-to-br from-primary/12 via-card to-secondary/15 p-6 shadow-lg">
        <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-primary/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
              Matokeo na Marudio
            </span>
            <h1 className="mt-3 text-2xl font-black tracking-tight md:text-3xl">
              Matokeo na Marudio
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Tangaza alama, kisha fungua <b>Majibu sahihi</b> ya mwalimu kwa kila karatasi.
              Mwanafunzi anaona alama na asilimia tu; majibu ni ya mwalimu pekee, kwa kueleza
              darasani — si kukariri.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 md:shrink-0">
            <Kpi label="Matokeo wazi" value={publishedCount} tone="sky" />
            <Kpi label="Mitihani" value={exams.length} tone="slate" />
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>
      </section>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tafuta mtihani..."
          className="h-11 pl-9"
        />
      </div>

      {loading && exams.length === 0 ? (
        <Card>
          <CardContent className="flex items-center justify-center gap-2 p-10 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Inapakia mitihani...
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 p-10 text-center">
            <FileText className="h-8 w-8 text-muted-foreground" />
            <p className="font-bold">Hakuna mtihani uliotangazwa.</p>
            <p className="text-sm text-muted-foreground">
              Tangaza mtihani kwenye ukurasa wa Mitihani kwanza, kisha alama zitaonekana hapa.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((exam) => (
            <Card key={exam.id} className="overflow-hidden border-2 border-primary/10 shadow-sm">
              <div
                className={`h-1 ${exam.results_published ? "bg-sky-400" : "bg-muted-foreground/30"}`}
              />
              <CardContent className="grid gap-4 p-4 md:grid-cols-[1fr_auto] md:items-center">
                <div className="min-w-0">
                  <p className="truncate font-bold">{exam.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(exam.created_at).toLocaleDateString()} ·{" "}
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" /> {counts[exam.id] ?? 0} wamefanya
                    </span>
                  </p>
                  {exam.results_published && exam.results_published_at && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                      <Timer className="h-3 w-3" />
                      Malalamiko yanafungwa{" "}
                      {new Date(
                        new Date(exam.results_published_at).getTime() + 24 * 60 * 60 * 1000,
                      ).toLocaleString()}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 md:justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() =>
                      setAnswersExam({
                        id: exam.id,
                        title: exam.title,
                        test_number: exam.test_number,
                      })
                    }
                  >
                    <BookOpenCheck className="h-4 w-4" /> Majibu sahihi
                  </Button>
                  <label className="flex items-center gap-2 rounded-xl border bg-muted/30 px-3 py-2 text-xs font-semibold">
                    {exam.results_published ? (
                      <Eye className="h-3.5 w-3.5 text-sky-600" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    Alama zinaonekana
                    <Switch
                      checked={exam.results_published}
                      disabled={busy === exam.id}
                      onCheckedChange={(v) => void toggleMarks(exam, v)}
                    />
                  </label>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <p className="px-1 text-xs text-muted-foreground">
        Alama ndizo mwanafunzi anazoona. <b>Majibu sahihi</b> ni ya mwalimu pekee: tumia kueleza
        jinsi jibu linavyopatikana, ili mwanafunzi aelewe badala ya kukariri.
      </p>

      <TeacherRevisionDialog
        exam={answersExam}
        open={!!answersExam}
        onOpenChange={(open) => {
          if (!open) setAnswersExam(null);
        }}
      />
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: number; tone: "sky" | "slate" }) {
  const styles = {
    sky: "border-sky-300/60 bg-sky-50 text-sky-900",
    slate: "border-border bg-card text-foreground",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${styles}`}
    >
      <span className="tabular-nums">{value}</span>
      {label}
    </span>
  );
}
