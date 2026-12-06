import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { QUESTION_TYPE_LABELS, formatAnswerForPaper, readOptions } from "@/lib/examQuestions";
import { buildReferenceAnswer } from "@/lib/referenceAnswer";
import { quranUrl } from "@/lib/quranApi";
import { BookOpenCheck, Check, Loader2 } from "lucide-react";

export type TeacherRevisionExam = {
  id: string;
  title: string;
  test_number: number | null;
};

type QuestionRow = {
  id: string;
  question_type: string;
  body: string;
  points: number;
  options?: unknown;
  correct_answer?: unknown;
  concepts?: unknown;
};

/**
 * The teacher's own answer sheet: every question with the answer it will be
 * marked against.
 *
 * This is deliberately teacher-only. The student result page shows marks and
 * percentages and nothing else; the correct answers live here so the teacher can
 * explain them in class. Understanding is the point, not memorising a paper.
 */
export function TeacherRevisionDialog({
  exam,
  open,
  onOpenChange,
}: {
  exam: TeacherRevisionExam | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || !exam) return;
    let alive = true;
    setLoading(true);
    setFailed(false);
    setQuestions([]);
    supabase
      .from("questions")
      .select("*")
      .eq("exam_id", exam.id)
      .order("position")
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) setFailed(true);
        else setQuestions((data || []) as QuestionRow[]);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, exam]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8">
            <BookOpenCheck className="h-5 w-5 shrink-0 text-primary" />
            Majibu sahihi — {exam?.title ?? ""}
          </DialogTitle>
          <DialogDescription>
            Hii ni kwa mwalimu pekee. Mwanafunzi haoni maswali wala majibu; anaona alama na asilimia
            tu. Tumia majibu haya kueleza darasani, si kukariri.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Inapakia maswali...
          </div>
        ) : failed ? (
          <p className="py-8 text-center text-sm text-destructive">
            Imeshindikana kupata maswali ya mtihani huu.
          </p>
        ) : questions.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Mtihani huu hauna maswali bado.
          </p>
        ) : (
          <div className="space-y-3">
            {questions.map((q, i) => (
              <QuestionAnswerCard key={q.id} q={q} index={i} />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function QuestionAnswerCard({ q, index }: { q: QuestionRow; index: number }) {
  const type = String(q.question_type ?? "");
  const correctText = formatAnswerForPaper(type, q.correct_answer);
  const options = readOptions(q.options);
  const correctOptions = new Set(
    type === "multi_select" ? readOptions(q.correct_answer) : [String(q.correct_answer ?? "")],
  );
  const reference =
    type === "short_answer" && !correctText ? buildReferenceAnswer(String(q.body ?? "")) : null;
  const concepts = Array.isArray(q.concepts) ? q.concepts.map(String).filter(Boolean) : [];

  return (
    <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-[var(--shadow-soft)]">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary tabular-nums">
            {index + 1}
          </span>
          {QUESTION_TYPE_LABELS[type] ?? type}
        </div>
        <Badge variant="secondary" className="shrink-0 tabular-nums">
          {Number(q.points ?? 0)} alama
        </Badge>
      </div>

      <p className="mt-2 whitespace-pre-wrap text-sm font-semibold">{q.body}</p>

      {options.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm">
          {options.map((opt) => {
            const isCorrect = correctOptions.has(opt);
            return (
              <li
                key={opt}
                className={`flex items-start gap-2 rounded-lg px-2 py-1 ${
                  isCorrect
                    ? "bg-emerald-500/10 font-semibold text-emerald-800 dark:text-emerald-300"
                    : "text-muted-foreground"
                }`}
              >
                <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center">
                  {isCorrect ? <Check className="h-4 w-4" /> : null}
                </span>
                <span>{opt}</span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
        <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
          {correctText
            ? "Jibu sahihi la mwalimu"
            : reference?.matched
              ? "Mfano wa jibu (benki ya maarifa)"
              : "Jibu sahihi la mwalimu"}
        </div>
        {correctText ? (
          <p className="mt-1 whitespace-pre-wrap text-sm">{correctText}</p>
        ) : reference?.matched ? (
          <>
            <p className="mt-1 whitespace-pre-wrap text-sm">{reference.answer}</p>
            {reference.concepts.length > 0 && (
              <div className="mt-2">
                <div className="text-[10px] font-bold uppercase text-muted-foreground">
                  Mambo ya kuzingatia
                </div>
                <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
                  {reference.concepts.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
            {reference.verseRefs.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">Vyanzo vya Qur'an:</span>
                {reference.verseRefs.map((v) => (
                  <a
                    key={v}
                    href={quranUrl(v)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline text-primary"
                  >
                    {v}
                  </a>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            Hakuna jibu lililowekwa. Ongeza jibu kwenye ukurasa wa Mitihani ili liweze kuhakikiwa.
          </p>
        )}
      </div>

      {concepts.length > 0 && (
        <div className="mt-2 text-xs text-muted-foreground">
          <b>Mambo ya kuzingatia:</b> {concepts.join(", ")}
        </div>
      )}
    </div>
  );
}
