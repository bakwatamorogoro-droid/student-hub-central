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
import { setRevisionOpen } from "@/lib/revision";
import {
  AlertTriangle,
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
    meta: [{ title: "Marudio — Admin Panel" }],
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
  revision_open: boolean;
};

function Page() {
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [counts, setCounts] = useState<TakerCounts>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [missingColumn, setMissingColumn] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("exams")
      .select(
        "id, title, test_number, created_at, published, results_published, results_published_at, revision_open",
      )
      // A paper is usually closed once the sitting is over, which is exactly
      // when its marks and answers get published — filtering on `published`
      // alone hid every finished paper from this page.
      .or("published.eq.true,results_published.eq.true")
      .order("created_at", { ascending: false })
      .limit(120);

    if (error) {
      // Before the migration lands there is no switch to show; say so instead of
      // pretending the page is empty.
      if (/revision_open/.test(error.message)) {
        setMissingColumn(true);
        setExams([]);
        setLoading(false);
        return;
      }
      toast.error("Imeshindikana kupata mitihani.");
      setLoading(false);
      return;
    }

    setMissingColumn(false);
    const rows = (data || []) as ExamRow[];
    setExams(rows);
    const tallied = await loadTakerCounts(rows.map((e) => e.id));
    if (tallied.ok) setCounts(tallied.counts);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleRevision = async (exam: ExamRow, open: boolean) => {
    if (open && !exam.results_published) {
      const ok = await confirmAction(
        "Kufungua marudio kabla ya matokeo?",
        "Mwanafunzi ataona swali, jibu lake na jibu sahihi — lakini alama bado haijatangazwa. Unaweza kufungua marudio peke yake.",
        "Ndiyo, fungua marudio",
      );
      if (!ok) return;
    }
    setBusy(exam.id);
    const next = await setRevisionOpen(exam.id, open);
    setBusy(null);
    if (next === null) {
      toast.error("Imeshindikana kubadilisha marudio.");
      return;
    }
    setExams((list) => list.map((e) => (e.id === exam.id ? { ...e, revision_open: open } : e)));
    toast.success(open ? "Marudio yamefunguliwa." : "Marudio yamefungwa.");
  };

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
          ? // Publishing opens the answers too; hiding the marks closes them, so
            // both switches have to move together or the row lies until reload.
            { ...e, results_published: publish, revision_open: publish }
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

  const openCount = exams.filter((e) => e.revision_open).length;
  const publishedCount = exams.filter((e) => e.results_published).length;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 p-4 md:p-6">
      <section className="relative overflow-hidden rounded-3xl border-2 border-primary/20 bg-gradient-to-br from-primary/12 via-card to-secondary/15 p-6 shadow-lg">
        <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-primary/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
              <BookOpenCheck className="h-3 w-3" /> Marudio
            </span>
            <h1 className="mt-3 text-2xl font-black tracking-tight md:text-3xl">
              Marudio na Matokeo
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Vitufe viwili kwa kila karatasi: alama zionekane kwenye Matokeo, na marudio
              yafunguliwe. Marudio yakifunguliwa, mwanafunzi anabonyeza "Angalia makosa na majibu
              sahihi" chini ya alama yake na kuona swali, jibu lake na jibu sahihi.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 md:shrink-0">
            <Kpi label="Marudio wazi" value={openCount} tone="emerald" />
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

      {missingColumn && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-bold">Kitufe cha marudio hakijawashwa kwenye database.</p>
            <p className="mt-1 text-xs">
              Endesha migration <code>supabase/migrations/20261206120000_revision_open.sql</code>,
              kisha fungua ukurasa huu tena.
            </p>
          </div>
        </div>
      )}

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
              Tangaza mtihani kwenye ukurasa wa Mitihani kwanza, kisha alama na marudio yataonekana
              hapa.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((exam) => (
            <Card key={exam.id} className="overflow-hidden border-2 border-primary/10 shadow-sm">
              <div
                className={`h-1 ${exam.revision_open ? "bg-emerald-500" : exam.results_published ? "bg-sky-400" : "bg-muted-foreground/30"}`}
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
                  <label
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
                      exam.revision_open
                        ? "border-emerald-300/70 bg-emerald-50 text-emerald-900"
                        : "bg-muted/30"
                    }`}
                  >
                    <BookOpenCheck
                      className={`h-3.5 w-3.5 ${exam.revision_open ? "text-emerald-600" : "text-muted-foreground"}`}
                    />
                    Marudio wazi
                    <Switch
                      checked={exam.revision_open}
                      disabled={busy === exam.id}
                      onCheckedChange={(v) => void toggleRevision(exam, v)}
                    />
                  </label>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <p className="px-1 text-xs text-muted-foreground">
        Marudio ni ya ziada: unaweza kutangaza alama na kuacha majibu yamefungwa (mwanafunzi anaona
        alama tu), au kufungua marudio ya karatasi ambayo alama zake bado hazijatangazwa — karatasi
        hiyo itaonekana chini ya Matokeo bila alama.
      </p>
    </div>
  );
}

function Kpi({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "sky" | "slate";
}) {
  const styles = {
    emerald: "border-emerald-300/60 bg-emerald-50 text-emerald-900",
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
