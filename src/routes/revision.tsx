import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { StudentMatchesPicker, type Student } from "@/components/StudentMatchesPicker";
import { DB_DOWN_MESSAGE } from "@/lib/dbStatus";
import { evaluateSubmission, reviewTotals } from "@/lib/examReview";
import type { ReviewQuestion } from "@/lib/examReview";
import { formatAnswerForPaper } from "@/lib/examQuestions";
import { loadRevision, loadRevisionQuestions } from "@/lib/revision";
import type { RevisionCard, RevisionView } from "@/lib/revisionView";
import { storageGet, storageSet } from "@/lib/safe-storage";
import { findStudentsByQueryDetailed } from "@/lib/studentSearch";
import { verifyStudentByPhone } from "@/lib/studentAccount";
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GraduationCap,
  Loader2,
  Lock,
  RefreshCw,
  Trophy,
  XCircle,
} from "lucide-react";

export const Route = createFileRoute("/revision")({
  component: RevisionPage,
  head: () => ({
    meta: [
      { title: "Marudio — Islamic Studies Test Online" },
      {
        name: "description",
        content:
          "Kagua mtihani uliofanya: swali kwa swali, jibu lako, jibu sahihi na maelezo ya mwalimu.",
      },
    ],
  }),
});

function RevisionPage() {
  const [regNo, setRegNo] = useState("");
  const [phoneInput, setPhoneInput] = useState("");
  const [student, setStudent] = useState<Student | null>(null);
  const [view, setView] = useState<RevisionView | null>(null);
  const [questions, setQuestions] = useState<Record<string, ReviewQuestion[]>>({});
  const [matches, setMatches] = useState<Student[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);

  const load = async (reg: string) => {
    setBusy(true);
    setError("");
    try {
      const next = await loadRevision(reg);
      setView(next);
      setQuestions(await loadRevisionQuestions(next.open.map((c) => c.exam.id)));
      setSearched(true);
      storageSet("student_reg", reg);
    } catch (e) {
      setError(
        e instanceof Error && /does not exist|schema cache/i.test(e.message)
          ? "Marudio bado hayajawashwa kwenye mfumo. Mwone mwalimu."
          : "Imeshindikana kupata marudio. Angalia mtandao kisha ujaribu tena.",
      );
    } finally {
      setBusy(false);
    }
  };

  const verify = async (reg: string, phone: string) => {
    const clean = reg.trim().toUpperCase();
    if (!clean) {
      setError("Weka Reg Namba yako.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const { rows, dbDown } = await findStudentsByQueryDetailed(clean);
      if (dbDown) {
        setError(DB_DOWN_MESSAGE);
        return;
      }
      if (rows.length === 0) {
        setError("Reg Namba hii haipo kwenye mfumo.");
        return;
      }
      if (rows.length > 1) {
        setMatches(rows);
        return;
      }
      await confirm(rows[0], phone);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (s: Student, phone: string) => {
    setMatches([]);
    if (!phone.trim()) {
      setStudent(s);
      setRegNo(s.reg_no);
      setError("");
      await load(s.reg_no);
      return;
    }
    const res = await verifyStudentByPhone(s.reg_no, phone.trim());
    if (!res.ok) {
      setError(
        res.reason === "no_phone"
          ? "Hakuna namba ya simu kwenye taarifa zako. Nenda Akaunti uongeze namba, kisha ujaribu tena."
          : "Namba ya simu hailingani na ile uliyosajiliwa. Jaribu tena.",
      );
      return;
    }
    setStudent(s);
    setRegNo(s.reg_no);
    setError("");
    await load(s.reg_no);
  };

  useEffect(() => {
    const saved = storageGet("student_reg");
    if (saved) {
      setRegNo(saved);
      // The reg is remembered from the last visit, so the page can open on the
      // student's own papers instead of asking for it again.
      void verify(saved, "");
    }
  }, []);

  const refresh = () => {
    if (regNo) void load(regNo);
  };

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl space-y-5 px-4 py-8">
        <section className="relative overflow-hidden rounded-3xl border-2 border-primary/20 bg-gradient-to-br from-primary/12 via-card to-secondary/15 p-6 shadow-lg">
          <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-primary/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />
          <div className="relative">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
              <BookOpenCheck className="h-3 w-3" /> Marudio · Mtihani
            </span>
            <h1 className="mt-3 text-2xl font-black tracking-tight md:text-3xl">
              Marudio ya Mitihani
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Mwalimu akifungua marudio, unaona swali kwa swali: jibu lako, jibu sahihi na maelezo
              ya alama. Alama yako ipo juu ya kila karatasi.
            </p>
            {student && view && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Stat label="Yaliyo wazi" value={view.open.length} tone="emerald" />
                <Stat label="Bado yamefungwa" value={view.locked.length} tone="amber" />
              </div>
            )}
          </div>
        </section>

        {!student && (
          <Card className="border-2 border-primary/25 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-lg">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10">
                  <Lock className="h-4 w-4 text-primary" />
                </span>
                Thibitisha ni wewe
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label
                    htmlFor="rev-reg"
                    className="text-xs font-semibold uppercase tracking-wide"
                  >
                    Reg Namba
                  </Label>
                  <Input
                    id="rev-reg"
                    value={regNo}
                    onChange={(e) => setRegNo(e.target.value.toUpperCase())}
                    placeholder="MUM2025-04-14106"
                    className="mt-1 h-11"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void verify(regNo, phoneInput);
                    }}
                  />
                </div>
                <div>
                  <Label
                    htmlFor="rev-phone"
                    className="text-xs font-semibold uppercase tracking-wide"
                  >
                    Namba ya simu
                  </Label>
                  <Input
                    id="rev-phone"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value.replace(/[^0-9+\s-]/g, ""))}
                    placeholder="0671850267"
                    inputMode="tel"
                    className="mt-1 h-11"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void verify(regNo, phoneInput);
                    }}
                  />
                </div>
              </div>
              <Button
                className="w-full"
                size="lg"
                onClick={() => void verify(regNo, phoneInput)}
                disabled={busy}
              >
                {busy ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                )}
                Fungua marudio
              </Button>
              <p className="text-xs text-muted-foreground">
                Namba ya simu ni ile uliyosajiliwa nayo — marudio yanaonyesha alama zako, kwa hiyo
                ni siri yako.
              </p>
              {error && <p className="text-sm text-destructive">{error}</p>}
              {matches.length > 0 && (
                <StudentMatchesPicker
                  matches={matches}
                  onConfirm={(s) => void confirm(s, phoneInput)}
                  onCancel={() => setMatches([])}
                />
              )}
            </CardContent>
          </Card>
        )}

        {student && (
          <>
            <Card className="border-2 border-primary/25 bg-gradient-to-br from-primary/5 to-transparent">
              <CardContent className="flex flex-wrap items-center gap-3 p-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <GraduationCap className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1 basis-[60%]">
                  <div className="font-bold leading-tight">{student.full_name}</div>
                  <div className="font-mono text-xs text-muted-foreground">{student.reg_no}</div>
                </div>
                <div className="ml-auto flex gap-2">
                  <Button variant="outline" size="sm" onClick={refresh} disabled={busy}>
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                  </Button>
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/results">
                      Matokeo <ArrowRight className="ml-1 h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>

            {error && <p className="text-sm text-destructive">{error}</p>}

            {searched && view && view.open.length === 0 && view.locked.length === 0 && (
              <Card>
                <CardContent className="flex flex-col items-center gap-2 p-10 text-center">
                  <BookOpenCheck className="h-8 w-8 text-muted-foreground" />
                  <p className="font-bold">Hakuna karatasi ya kurejea bado.</p>
                  <p className="text-sm text-muted-foreground">
                    Ukiwasilisha mtihani, karatasi yako itaonekana hapa mara mwalimu afungue
                    marudio.
                  </p>
                </CardContent>
              </Card>
            )}

            {view && view.locked.length > 0 && (
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-muted-foreground">
                  <Lock className="h-4 w-4" /> Bado yamefungwa ({view.locked.length})
                </h2>
                {view.locked.map((card) => (
                  <LockedCard key={card.exam.id} card={card} />
                ))}
              </section>
            )}

            {view && view.open.length > 0 && (
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-muted-foreground">
                  <BookOpenCheck className="h-4 w-4" /> Marudio yaliyo wazi ({view.open.length})
                </h2>
                {view.open.map((card) => (
                  <RevisionPaper
                    key={card.exam.id}
                    card={card}
                    questions={questions[card.exam.id] || []}
                    open={!!open[card.exam.id]}
                    onToggle={() => setOpen((o) => ({ ...o, [card.exam.id]: !o[card.exam.id] }))}
                  />
                ))}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function RevisionPaper({
  card,
  questions,
  open,
  onToggle,
}: {
  card: RevisionCard;
  questions: ReviewQuestion[];
  open: boolean;
  onToggle: () => void;
}) {
  const evals = evaluateSubmission(card.submission, questions);
  const totals = reviewTotals(evals);
  const score = card.submission.score != null ? Number(card.submission.score) : null;
  const max = card.submission.max_score != null ? Number(card.submission.max_score) : null;
  const pct = max ? Math.round((Number(score || 0) / max) * 100) : 0;
  const pass = pct >= 50;

  return (
    <Card className="overflow-hidden border-2 border-primary/15 shadow-sm">
      <div className={`h-1.5 ${pass ? "bg-emerald-500" : "bg-rose-400"}`} />
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-bold">{card.exam.title}</p>
            <p className="text-xs text-muted-foreground">
              {card.submission.submitted_at
                ? new Date(card.submission.submitted_at).toLocaleString()
                : "Hakuna tarehe"}
            </p>
          </div>
          {card.exam.results_published ? (
            <div className="text-right">
              <div className="flex items-center justify-end gap-1.5">
                <Trophy className={`h-4 w-4 ${pass ? "text-emerald-600" : "text-rose-500"}`} />
                <span className="text-2xl font-black tabular-nums">
                  {score != null ? score.toFixed(1) : "-"}
                  <span className="text-xs font-semibold text-muted-foreground">
                    {" "}
                    / {max ?? "-"}
                  </span>
                </span>
              </div>
              <span
                className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  pass ? "bg-emerald-500/15 text-emerald-700" : "bg-rose-500/15 text-rose-700"
                }`}
              >
                {pct}% {pass ? "FAULU" : "FELI"}
              </span>
            </div>
          ) : (
            <span className="rounded-full border border-amber-300/60 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900">
              Alama bado hazijatangazwa
            </span>
          )}
        </div>

        {card.exam.results_published && (
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full ${pass ? "bg-emerald-500" : "bg-rose-400"}`}
              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
            />
          </div>
        )}

        {card.exam.results_published ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-700">
              <CheckCircle2 className="h-3 w-3" /> Sahihi: {totals.right}
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-0.5 font-bold text-rose-700">
              <XCircle className="h-3 w-3" /> Makosa: {totals.wrong}
            </span>
            <span className="rounded-lg bg-muted px-2 py-0.5 text-muted-foreground">
              Jumla: {totals.total}
            </span>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Swali {totals.total} · hesabu ya alama itaonekana mara mwalimu atakapotangaza matokeo.
          </p>
        )}

        {evals.length > 0 && (
          <button
            onClick={onToggle}
            className="flex w-full items-center justify-center gap-1 rounded-xl bg-primary/10 py-2 text-xs font-bold text-primary transition hover:bg-primary/20"
          >
            {open ? (
              <>
                <ChevronUp className="h-3 w-3" /> Ficha swali kwa swali
              </>
            ) : (
              <>
                <ChevronDown className="h-3 w-3" /> Fungua swali kwa swali ({evals.length})
              </>
            )}
          </button>
        )}

        {open && (
          <div className="space-y-2 pt-1">
            {evals.map((e, i) => {
              const feedback = (card.submission.ai_feedback || {})[e.q.id];
              return (
                <div
                  key={e.q.id}
                  className={`rounded-xl border-l-4 p-3 ${
                    e.correct
                      ? "border-l-emerald-500 bg-emerald-500/5"
                      : "border-l-rose-400 bg-rose-500/5"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-sm font-semibold">
                      {e.correct ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle className="h-4 w-4 shrink-0 text-rose-500" />
                      )}
                      Swali {i + 1}
                    </p>
                    {card.exam.results_published && (
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        {e.q.question_type === "short_answer"
                          ? `${Number(feedback?.score || 0).toFixed(1)}/${Number(e.q.points ?? 0)}`
                          : `${e.correct ? Number(e.q.points ?? 0) : ((e.partial || 0) * Number(e.q.points ?? 0)).toFixed(1)}/${Number(e.q.points ?? 0)}`}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm">{String(e.q.body || "")}</p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border bg-background/70 p-2">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                        Jibu lako
                      </p>
                      <AnswerText q={e.q} given={e.given} />
                    </div>
                    <div className="rounded-lg border border-emerald-300/50 bg-emerald-50/60 p-2">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                        Jibu sahihi
                      </p>
                      <AnswerText q={e.q} given={e.q.correct_answer} />
                    </div>
                  </div>
                  {feedback?.feedback && (
                    <p className="mt-2 rounded-lg bg-background/70 p-2 text-xs text-muted-foreground">
                      {String(feedback.feedback)}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function LockedCard({ card }: { card: RevisionCard }) {
  const score = card.submission.score != null ? Number(card.submission.score) : null;
  const max = card.submission.max_score != null ? Number(card.submission.max_score) : null;
  return (
    <Card className="border-dashed border-2 border-amber-300/60 bg-amber-50/40">
      <CardContent className="flex flex-wrap items-center gap-3 p-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-700">
          <Lock className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{card.exam.title}</p>
          <p className="text-xs text-amber-900/80">
            Marudio bado hayajafunguliwa na mwalimu.
            {score != null && max != null ? ` Alama yako: ${score.toFixed(1)}/${max}.` : ""}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function AnswerText({ q, given }: { q: ReviewQuestion; given: unknown }) {
  const text = formatAnswerForPaper(q.question_type || "", given as never);
  if (!text) return <p className="text-sm italic text-muted-foreground">(hakuna jibu)</p>;
  if (q.question_type === "matching" && given && typeof given === "object") {
    return (
      <ul className="mt-0.5 space-y-0.5 text-sm">
        {Object.entries(given as Record<string, string>).map(([k, v]) => (
          <li key={k}>
            <b>{k}</b> → {v}
          </li>
        ))}
      </ul>
    );
  }
  return <p className="mt-0.5 whitespace-pre-wrap text-sm">{text}</p>;
}

function Stat({ label, value, tone }: { label: string; value: number; tone: "emerald" | "amber" }) {
  const styles =
    tone === "emerald"
      ? "border-emerald-300/60 bg-emerald-50 text-emerald-900"
      : "border-amber-300/60 bg-amber-50 text-amber-900";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${styles}`}
    >
      <span className="tabular-nums">{value}</span>
      {label}
    </span>
  );
}
