import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Card, CardContent } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { byGroup, marksOverview, type MarksOverview } from "@/lib/marksOverview";
import { matchesAcademicTarget } from "@/lib/academicTargeting";
import {
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Trophy,
  UserMinus,
  Users,
  UsersRound,
} from "lucide-react";

type PublishedExam = {
  id: string;
  title: string;
  test_number: number | null;
  results_published_at: string | null;
  target_study_year: number | null;
  target_academic_year: string | null;
};

type Student = {
  reg_no: string | null;
  study_year: number | null;
  academic_year: string | null;
  student_group: string | null;
};

type Tally = {
  /** One entry per submission, tagged with the student's group. */
  entries: Array<{ group: string | null; score: number | null }>;
  maxScore: number | null;
  /** Registered students the paper was meant for; null when the roll is missing. */
  expected: number | null;
  takers: number;
};

const EMPTY: Tally = { entries: [], maxScore: null, expected: null, takers: 0 };

const PAGE = 1000;

/**
 * PostgREST stops at 1000 rows per request, and a paper here can be sat by more
 * than that — paging keeps the counts honest instead of quietly capping them.
 */
async function fetchAll<T>(build: () => any): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

function examLabel(e: PublishedExam) {
  return e.test_number ? `Test ${e.test_number} — ${e.title}` : e.title;
}

/** The cohort a paper was written for, as the teacher set it. */
function targetLabel(e: PublishedExam): string | null {
  const parts: string[] = [];
  if (e.target_study_year) parts.push(`Mwaka wa ${e.target_study_year}`);
  if (e.target_academic_year) parts.push(e.target_academic_year);
  return parts.length > 0 ? parts.join(" · ") : null;
}

const BAND_TONE = [
  "bg-emerald-500/15 text-emerald-700",
  "bg-amber-500/20 text-amber-800",
  "bg-rose-500/15 text-rose-700",
];

const BAND_BAR = [
  "bg-gradient-to-r from-emerald-500 to-teal-400",
  "bg-gradient-to-r from-amber-500 to-yellow-400",
  "bg-gradient-to-r from-rose-500 to-orange-400",
];

/** Marks of a published paper: who sat, who did not, and how they scored. */
export function MarksDashboard() {
  const [exams, setExams] = useState<PublishedExam[]>([]);
  const [tallies, setTallies] = useState<Record<string, Tally>>({});
  const [picked, setPicked] = useState<string>("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { data: rows } = await supabase
          .from("exams")
          .select(
            "id, title, test_number, results_published_at, target_study_year, target_academic_year",
          )
          .eq("published", true)
          .eq("results_published", true)
          .order("results_published_at", { ascending: false, nullsFirst: false })
          .limit(20);
        const list = ((rows || []) as PublishedExam[]).filter((e) => e.id);
        if (!live) return;
        setExams(list);
        setPicked((prev) => prev || list[0]?.id || "");
        if (list.length === 0) return;

        const ids = list.map((e) => e.id);
        const [subs, roll] = await Promise.all([
          fetchAll<{
            exam_id: string;
            reg_no: string | null;
            score: number | null;
            max_score: number | null;
          }>(() =>
            supabase
              .from("submissions")
              .select("exam_id, reg_no, score, max_score")
              .in("exam_id", ids),
          ),
          // The roll: who is registered and which group they sit in, so both
          // "never submitted" and the per-group split are measured properly.
          fetchAll<Student>(() =>
            supabase.from("students").select("reg_no, study_year, academic_year, student_group"),
          ),
        ]);
        if (!live) return;

        const students = roll.filter((s) => s.reg_no);
        const groupOf: Record<string, string | null> = {};
        for (const s of students) {
          if (s.reg_no && groupOf[s.reg_no] === undefined) groupOf[s.reg_no] = s.student_group;
        }

        const next: Record<string, Tally> = {};
        for (const e of list) {
          next[e.id] = {
            ...EMPTY,
            entries: [],
            expected: students.filter((s) => matchesAcademicTarget(e, s)).length,
          };
        }
        const takers: Record<string, Set<string>> = {};

        for (const s of subs) {
          const bucket = next[s.exam_id];
          if (!bucket) continue;
          if (s.reg_no) (takers[s.exam_id] = takers[s.exam_id] || new Set()).add(s.reg_no);
          if (s.max_score != null) bucket.maxScore = bucket.maxScore ?? Number(s.max_score);
          bucket.entries.push({
            group: s.reg_no ? (groupOf[s.reg_no] ?? null) : null,
            score: s.score == null ? null : Number(s.score),
          });
        }
        for (const id of ids) next[id].takers = takers[id]?.size ?? 0;
        setTallies(next);
      } catch {
        if (live) setExams([]);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const exam = exams.find((e) => e.id === picked) ?? exams[0];
  const tally = exam ? (tallies[exam.id] ?? EMPTY) : EMPTY;

  const view: MarksOverview = useMemo(
    () =>
      marksOverview({
        scores: tally.entries.map((e) => e.score).filter((s): s is number => s != null),
        maxScore: tally.maxScore,
        expected: tally.expected,
        takers: tally.takers,
      }),
    [tally],
  );
  const groups = useMemo(() => byGroup(tally.entries, tally.maxScore), [tally]);

  if (loading) return null;

  if (exams.length === 0) {
    return (
      <Card className="overflow-hidden rounded-3xl border-primary/20 bg-gradient-to-br from-primary/8 via-card to-secondary/10">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/15">
              <BarChart3 className="h-5 w-5 text-primary" />
            </span>
            <div>
              <div className="text-sm font-bold">Matokeo ya Mtihani</div>
              <p className="text-xs text-muted-foreground">
                Idadi ya waliofanya na mtawanyiko wa alama utaonekana hapa mara tu unapotangaza
                matokeo.
              </p>
            </div>
          </div>
          <Link
            to="/admin/revision"
            className="inline-flex items-center gap-1 rounded-xl border border-primary/30 bg-background/70 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/10"
          >
            Tangaza matokeo <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </CardContent>
      </Card>
    );
  }

  const bands = view.bands;

  return (
    <section className="relative overflow-hidden rounded-3xl border border-primary/20 bg-gradient-to-br from-primary/10 via-card to-secondary/10 p-5 shadow-sm">
      <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-primary/15 blur-3xl" />
      <div className="relative space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-primary">
              <BarChart3 className="h-3.5 w-3.5" /> Matokeo ya Mtihani
            </div>
            <h2 className="mt-1 text-lg font-black tracking-tight">{examLabel(exam)}</h2>
            <p className="text-xs text-muted-foreground">
              Hesabu hizi zinajengwa kutoka karatasi zilizowasilishwa na orodha ya waliosajiliwa.
            </p>
            {targetLabel(exam) && (
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-primary/25 bg-background/70 px-2 py-0.5 text-[11px] font-bold text-primary">
                <Users className="h-3 w-3" /> Walengwa: {targetLabel(exam)}
              </span>
            )}
          </div>
          <Link
            to="/admin/submissions"
            className="inline-flex items-center gap-1 rounded-xl border border-primary/30 bg-background/70 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/10"
          >
            Matokeo yote <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {exams.length > 1 && (
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {exams.map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => setPicked(e.id)}
                className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold transition ${
                  e.id === exam.id
                    ? "border-primary bg-primary text-primary-foreground shadow"
                    : "border-primary/25 bg-background/70 text-foreground hover:bg-primary/10"
                }`}
              >
                {e.test_number ? `Test ${e.test_number}` : e.title.slice(0, 18)}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            icon={<CheckCircle2 className="h-4 w-4" />}
            tone="from-emerald-500/15 text-emerald-700"
            label="Waliofanya"
            value={view.takers}
            sub={view.max != null ? `kati ya ${view.max} alama` : undefined}
          />
          <Stat
            icon={<UserMinus className="h-4 w-4" />}
            tone="from-rose-500/15 text-rose-700"
            label="Hawakufanya"
            value={view.missing ?? "—"}
            sub={
              view.missing === null
                ? "orodha ya wanafunzi haipatikani"
                : `kati ya ${view.expected} ${targetLabel(exam) ? "walengwa" : "waliosajiliwa"}`
            }
          />
          <Stat
            icon={<Users className="h-4 w-4" />}
            tone="from-sky-500/15 text-sky-700"
            label="Wastani"
            value={view.average ?? "—"}
            sub={view.max != null ? `kati ya ${view.max}` : undefined}
          />
          <Stat
            icon={<Trophy className="h-4 w-4" />}
            tone="from-amber-500/20 text-amber-700"
            label="Alama ya Juu"
            value={view.highest ?? "—"}
            sub={view.max != null ? `kati ya ${view.max}` : undefined}
          />
        </div>

        {bands.length > 0 && (
          <div className="space-y-2.5 rounded-2xl border border-border/60 bg-background/70 p-4">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              <span>Mtawanyiko wa alama</span>
              <span>{bands.reduce((a, b) => a + b.count, 0)} wenye alama</span>
            </div>
            {bands.map((b, i) => (
              <div key={`${b.from}-${b.to}`} className="space-y-1">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-bold tabular-nums">
                    {b.from} – {b.to}{" "}
                    <span className="font-normal text-muted-foreground">alama</span>
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    <span className="font-bold text-foreground">{b.count}</span> · {b.pct}%
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-[width] duration-700 ${BAND_BAR[i]}`}
                    style={{ width: `${b.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {groups.length > 0 && bands.length > 0 && (
          <div className="rounded-2xl border border-border/60 bg-background/70 p-4">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <UsersRound className="h-3.5 w-3.5" /> Kwa group
              </span>
              <span>{groups.length} groups</span>
            </div>
            <div className="mt-2 grid grid-cols-[1fr_auto_repeat(3,minmax(44px,auto))] items-center gap-x-2 gap-y-1.5 text-[11px]">
              <span />
              <span className="text-right font-semibold text-muted-foreground">Waliofanya</span>
              {bands.map((b) => (
                <span
                  key={b.from}
                  className="text-center font-bold tabular-nums text-muted-foreground"
                >
                  {b.from}–{b.to}
                </span>
              ))}
              {groups.map((g) => (
                <div key={g.group} className="col-span-5 grid grid-cols-subgrid items-center">
                  <span className="truncate text-xs font-bold">{g.group}</span>
                  <span className="text-right text-xs font-semibold tabular-nums text-muted-foreground">
                    {g.takers}
                  </span>
                  {g.bands.map((n, i) => (
                    <span
                      key={i}
                      className={`rounded-lg px-1.5 py-0.5 text-center text-xs font-bold tabular-nums ${BAND_TONE[i]} ${n === 0 ? "opacity-45" : ""}`}
                    >
                      {n}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function Stat({
  icon,
  tone,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  tone: string;
  label: string;
  value: number | string;
  sub?: string;
}) {
  const [from, text] = tone.split(" ");
  return (
    <div
      className={`rounded-2xl border border-border/60 bg-gradient-to-br ${from} to-transparent p-3 backdrop-blur`}
    >
      <div
        className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide ${text}`}
      >
        {icon}
        {label}
      </div>
      <div className="mt-1 text-2xl font-black tabular-nums">{value}</div>
      {sub && <div className="text-[10px] text-muted-foreground">{sub}</div>}
    </div>
  );
}
