import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { evaluateSubmission, reviewTotals } from "@/lib/examReview";
import type { ReviewQuestion } from "@/lib/examReview";
import { formatAnswerForPaper } from "@/lib/examQuestions";
import { loadPracticePapers, loadRevisionQuestions } from "@/lib/revision";
import type { RevisionCard } from "@/lib/revisionView";
import {
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lock,
  Trophy,
  XCircle,
} from "lucide-react";

/**
 * Papers the teacher opened while their marks are still hidden. They have no
 * row on the results list, so they get their own block underneath it.
 */
export function PracticeReview({ regNo }: { regNo: string }) {
  const [cards, setCards] = useState<RevisionCard[] | null>(null);
  const [questions, setQuestions] = useState<Record<string, ReviewQuestion[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const papers = await loadPracticePapers(regNo);
        if (!live) return;
        setCards(papers);
        const qs = await loadRevisionQuestions(papers.map((c) => c.exam.id));
        if (live) setQuestions(qs);
      } catch {
        if (live) setCards([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [regNo]);

  if (!cards || cards.length === 0) return null;

  return (
    <section className="mt-8 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <BookOpenCheck className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">
          Marudio yaliyo wazi
        </h2>
        <span className="rounded-full border border-emerald-300/60 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
          alama bado
        </span>
      </div>
      <p className="-mt-1 text-xs text-muted-foreground">
        Mwalimu amefungua karatasi hizi kabla ya kutangaza alama: swali kwa swali, jibu lako kando
        ya jibu sahihi.
      </p>

      {cards.map((card) => (
        <RevisionPaper
          key={card.exam.id}
          card={card}
          questions={questions[card.exam.id] || []}
          open={!!open[card.exam.id]}
          onToggle={() => setOpen((o) => ({ ...o, [card.exam.id]: !o[card.exam.id] }))}
        />
      ))}
    </section>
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
