import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { latestStudentAppealNote, type StudentAppealNote } from "@/lib/appealNotifications";
import { timeAgo } from "@/lib/appealView";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  Trophy,
  User,
  GraduationCap,
  RefreshCw,
  Users,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronUp,
  Sparkles,
  BookOpen,
  Lock,
  MapPin,
  FileX2,
  CalendarClock,
  ArrowRight,
  MessageSquare,
} from "lucide-react";
import { gradeShortAnswer } from "@/lib/grading.functions";
import { buildReferenceAnswer } from "@/lib/referenceAnswer";
import { formatAnswerForPaper } from "@/lib/examQuestions";
import { quranUrl } from "@/lib/quranApi";
import { findStudentsByQueryDetailed } from "@/lib/studentSearch";
import { DB_DOWN_MESSAGE } from "@/lib/dbStatus";
import { verifyStudentByPhone } from "@/lib/studentAccount";
import { StudentMatchesPicker } from "@/components/StudentMatchesPicker";
import { formatAcademicSummary } from "@/lib/academicTargeting";
import { testLabel } from "@/lib/examCatalog";
import { toast } from "@/lib/toast";
import { storageGet, storageSet } from "@/lib/safe-storage";
import { PracticeReview } from "@/components/PracticeReview";
import { evaluateSubmission } from "@/lib/examReview";

/**
 * The model answer and the evidence for a question the student is reviewing.
 *
 * Both come from the knowledge bank, so this is the class's own material rather
 * than a model's words. It is shown after the exam precisely so the student can
 * see what a full answer contains and where it is grounded.
 */
function referenceFor(q: any): { answer: string; meaning: string; verses: string[] } | null {
  if (q.question_type !== "short_answer") return null;
  const known = buildReferenceAnswer(String(q.body || ""));
  if (!known.matched) {
    const teacher = String(q.correct_answer || "").trim();
    return teacher ? { answer: teacher, meaning: "", verses: [] } : null;
  }
  return { answer: known.answer, meaning: known.meaning, verses: known.verseRefs };
}

export const Route = createFileRoute("/results")({
  component: ResultsPage,
  head: () => ({
    meta: [
      { title: "Matokeo — Islamic Studies Test" },
      { name: "description", content: "Angalia matokeo ya mitihani na quiz za Islamic Studies." },
      { property: "og:title", content: "Matokeo — Islamic Studies Test" },
    ],
  }),
});

function ResultsPage() {
  const [regNo, setRegNo] = useState("");
  const [student, setStudent] = useState<any>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [matches, setMatches] = useState<any[]>([]);
  const [groupTotals, setGroupTotals] = useState<
    Record<string, { sum: number; max: number; count: number; title: string }>
  >({});
  const [searched, setSearched] = useState(false);
  // Published papers the student has no submission for. The page answers "what did
  // I get", and the honest answer for a paper that was sat by the class and
  // published without this student is a plain statement, not an empty page.
  const [missedExams, setMissedExams] = useState<any[]>([]);
  const [retrying, setRetrying] = useState(false);
  const [questionsByExam, setQuestionsByExam] = useState<Record<string, any[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [phoneInput, setPhoneInput] = useState("");
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState("");
  const [verified, setVerified] = useState(false);
  const [appealNote, setAppealNote] = useState<StudentAppealNote | null>(null);
  const [needsPin, setNeedsPin] = useState(false);
  // The code shown back once the Reg Namba and the phone on file agree. It is
  // the receipt the student reads to the office; the results load right under it.
  const [verificationCode, setVerificationCode] = useState("");
  const grade = gradeShortAnswer;

  // One line the student can read without scrolling: the marks of every paper on
  // this page, how many questions they got right, and how many they missed.
  const totals = useMemo(() => {
    let score = 0;
    let max = 0;
    let right = 0;
    let wrong = 0;
    for (const r of rows as any[]) {
      score += Number(r.score ?? 0);
      max += Number(r.max_score ?? 0);
      const evals = evaluateSubmission(r, questionsByExam[r.exam_id] || []);
      right += evals.filter((e) => e.correct).length;
      wrong += evals.filter((e) => !e.correct).length;
    }
    return { score, max, right, wrong, papers: (rows as any[]).length };
  }, [rows, questionsByExam]);

  // Jaribu tena grading kwa submission yoyote yenye matatizo (score=null au ai_confirmed=false)
  const retryGrading = async (subs: any[]) => {
    const broken = subs.filter(
      (s: any) => s.score == null || s.max_score == null || s.ai_confirmed === false,
    );
    if (broken.length === 0) return subs;
    setRetrying(true);
    for (const sub of broken) {
      try {
        const { data: qs } = await supabase
          .from("questions")
          .select("*")
          .eq("exam_id", sub.exam_id)
          .order("position");
        if (!qs || qs.length === 0) continue;
        const answers = sub.answers || {};
        let autoScore = 0,
          aiScore = 0,
          maxScore = 0;
        const feedback: Record<string, any> = {};
        for (const q of qs) {
          maxScore += Number(q.points);
          const ans = answers[q.id];
          if (q.question_type === "true_false" || q.question_type === "multiple_choice") {
            if (String(ans) === String(q.correct_answer)) autoScore += Number(q.points);
          } else if (q.question_type === "matching") {
            const correct = (q.correct_answer || {}) as Record<string, string>;
            const given = (ans || {}) as Record<string, string>;
            const keys = Object.keys(correct);
            if (keys.length) {
              const right = keys.filter((k) => given[k] === correct[k]).length;
              autoScore += (right / keys.length) * Number(q.points);
            }
          } else if (q.question_type === "short_answer") {
            try {
              // Same reference answer and same concepts as the exam page, so a
              // recomputed mark here cannot disagree with the stored one. When
              // the bank knows the topic it supplies both; the teacher's own
              // answer is used when the bank does not.
              const known = buildReferenceAnswer(String(q.body || ""));
              const reference = known.matched
                ? known.answer
                : String(q.correct_answer || "").trim();
              const concepts =
                known.matched && known.concepts.length
                  ? known.concepts
                  : Array.isArray(q.concepts)
                    ? (q.concepts as string[])
                    : undefined;
              const r = await grade({
                question: q.body,
                correctAnswer: reference,
                studentAnswer: String(ans || ""),
                points: Number(q.points),
                concepts,
              });
              aiScore += r.score;
              feedback[q.id] = { ...r, points: Number(q.points), source: known.source };
            } catch {
              feedback[q.id] = { score: 0, feedback: "AI imeshindwa", points: Number(q.points) };
            }
          }
        }
        const total = autoScore + aiScore;
        await supabase
          .from("submissions")
          .update({
            score: total,
            max_score: maxScore,
            auto_score: autoScore,
            ai_score: aiScore,
            ai_feedback: feedback,
            ai_confirmed: true,
          })
          .eq("id", sub.id);
        sub.score = total;
        sub.max_score = maxScore;
        sub.ai_confirmed = true;
      } catch {}
    }
    setRetrying(false);
    return subs;
  };

  useEffect(() => {
    const r = storageGet("student_reg");
    if (r) {
      setRegNo(r);
      fetchResults(r, "");
    }
  }, []);

  const loadResults = async (s: any) => {
    setMatches([]);
    setStudent(s);
    // The teacher answers in the appeal thread; this page is where the student
    // goes to check the mark, so the answer is repeated here too.
    void latestStudentAppealNote(s.reg_no)
      .then(setAppealNote)
      .catch(() => setAppealNote(null));
    setRegNo(s.reg_no);
    storageSet("student_reg", s.reg_no);
    const r = s.reg_no.toUpperCase();
    const { data } = await supabase
      .from("submissions")
      .select("*, exams!inner(title, results_published, quiz_mode, revision_open)")
      .eq("reg_no", r)
      .order("submitted_at", { ascending: false });
    const published = (data || []).filter((x: any) => x.exams.results_published);
    setRows(published);
    const examIds = Array.from(new Set(published.map((x: any) => x.exam_id)));
    if (examIds.length > 0) {
      const { data: qs } = await supabase
        .from("questions")
        .select("*")
        .in("exam_id", examIds)
        .order("position");
      const map: Record<string, any[]> = {};
      (qs || []).forEach((q: any) => {
        (map[q.exam_id] = map[q.exam_id] || []).push(q);
      });
      setQuestionsByExam(map);
    }
    const fixed = await retryGrading(published);
    setRows([...fixed]);
    const satIds = new Set(fixed.map((r: any) => r.exam_id));
    const { data: publishedExams } = await supabase
      .from("exams")
      .select("id, title, test_number, created_at")
      .eq("results_published", true)
      .order("created_at", { ascending: false });
    setMissedExams((publishedExams || []).filter((e: any) => !satIds.has(e.id)));
    setSearched(true);

    if (s && s.semina && s.student_group) {
      const groupExams = published.filter((x: any) => x.exams.quiz_mode === "group");
      const totals: Record<string, { sum: number; max: number; count: number; title: string }> = {};
      for (const ge of groupExams) {
        const { data: mates } = await supabase
          .from("students")
          .select("reg_no")
          .eq("semina", s.semina)
          .eq("student_group", s.student_group);
        const regs = (mates || []).map((m: any) => m.reg_no);
        if (regs.length === 0) continue;
        const { data: subs } = await supabase
          .from("submissions")
          .select("score, max_score")
          .eq("exam_id", ge.exam_id)
          .in("reg_no", regs);
        const valid = (subs || []).filter((x: any) => x.score != null);
        const sum = valid.reduce((a: number, x: any) => a + Number(x.score || 0), 0);
        const max = valid.reduce((a: number, x: any) => a + Number(x.max_score || 0), 0);
        totals[ge.exam_id] = { sum, max, count: valid.length, title: ge.exams.title };
      }
      setGroupTotals(totals);
    }
  };

  /** Anzisha upya lango la uthibitisho kila utafutaji mpya. */
  const resetGate = () => {
    setVerified(false);
    setNeedsPin(false);
    setPinError("");
    setVerificationCode("");
  };

  /**
   * Reg Namba + namba ya simu -> uthibitisho -> matokeo.
   *
   * Namba ya simu iliyosajiliwa ndiyo inayothibitisha ni wewe. Ikilinganishwa
   * na namba iliyoandikwa kwenye orodha, na ikilingana, matokeo hufunguka mara
   * moja pamoja na kodi ya uthibitisho inayoweza kuonyeshwa ofisini.
   */
  const fetchResults = async (reg: string, phone: string) => {
    if (!reg) return;
    resetGate();
    setRows([]);
    setMissedExams([]);
    setQuestionsByExam({});
    setGroupTotals({});
    const { rows: found, dbDown } = await findStudentsByQueryDetailed(reg);
    const results = found;
    if (dbDown) {
      toast.error(DB_DOWN_MESSAGE);
      setSearched(true);
      return;
    }
    if (results.length === 0) {
      toast.error("Hakuna mwanafunzi anayelingana.");
      setStudent(null);
      setMatches([]);
      setSearched(true);
      return;
    }
    if (results.length > 1) {
      setStudent(null);
      setMatches(results);
      // The number the student already typed is kept: it is what they will be
      // asked for again after picking themselves, and wiping it made a student
      // with a duplicated roster row type it twice.
      toast.info(`Tumepata ${results.length} wanafunzi — chagua wewe ni nani.`);
      return;
    }
    const s = results[0];
    if (!phone.trim()) {
      // The number is the proof, so without it we can only show who we found.
      setStudent(s);
      setRegNo(s.reg_no);
      setNeedsPin(true);
      setSearched(true);
      return;
    }
    setPinBusy(true);
    let res: Awaited<ReturnType<typeof verifyStudentByPhone>>;
    try {
      res = await verifyStudentByPhone(s.reg_no, phone);
    } catch {
      setPinBusy(false);
      setPinError("Imeshindikana kuthibitisha. Angalia mtandao kisha ujaribu tena.");
      return;
    }
    setPinBusy(false);
    if (!res.ok) {
      setStudent(s);
      setRegNo(s.reg_no);
      setNeedsPin(true);
      setSearched(true);
      setPinError(
        res.reason === "no_phone"
          ? "Hakuna namba ya simu kwenye taarifa zako. Nenda Akaunti uongeze namba, kisha ujaribu tena."
          : "Namba ya simu hailingani na ile uliyosajiliwa. Jaribu tena.",
      );
      return;
    }
    setVerificationCode(res.code);
    setVerified(true);
    setNeedsPin(false);
    await loadResults(s);
  };

  const submitPhone = async () => {
    if (!student) return;
    if (!/^[0-9+\s-]{7,20}$/.test(phoneInput.trim())) {
      setPinError("Weka namba ya simu uliyojisajili nayo.");
      return;
    }
    setPinBusy(true);
    setPinError("");
    let res: Awaited<ReturnType<typeof verifyStudentByPhone>>;
    try {
      res = await verifyStudentByPhone(student.reg_no, phoneInput.trim());
    } catch {
      setPinBusy(false);
      setPinError("Imeshindikana kuthibitisha. Angalia mtandao kisha ujaribu tena.");
      return;
    }
    setPinBusy(false);
    if (!res.ok) {
      setPinError(
        res.reason === "no_phone"
          ? "Hakuna namba ya simu kwenye taarifa zako. Nenda Akaunti uongeze namba, kisha ujaribu tena."
          : "Namba ya simu hailingani na ile uliyosajiliwa. Jaribu tena.",
      );
      return;
    }
    setVerificationCode(res.code);
    setVerified(true);
    setNeedsPin(false);
    await loadResults(student);
  };

  const renderGiven = (q: any, given: any) => {
    const text = formatAnswerForPaper(q.question_type, given);
    if (!text) return <em className="text-muted-foreground">(hakuna jibu)</em>;
    if (q.question_type === "matching") {
      const entries = Object.entries(given as Record<string, string>);
      return (
        <ul className="text-sm space-y-0.5">
          {entries.map(([k, v]) => (
            <li key={k}>
              <b>{k}</b> → {v}
            </li>
          ))}
        </ul>
      );
    }
    return <span>{text}</span>;
  };
  const renderCorrect = (q: any) => {
    if (q.question_type === "matching") {
      const entries = Object.entries((q.correct_answer || {}) as Record<string, string>);
      return (
        <ul className="text-sm space-y-0.5">
          {entries.map(([k, v]) => (
            <li key={k}>
              <b>{k}</b> → {v}
            </li>
          ))}
        </ul>
      );
    }
    return <span>{String(q.correct_answer ?? "—")}</span>;
  };

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="container mx-auto px-4 py-8 max-w-3xl">
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Angalia Matokeo Yako{" "}
              {retrying && <RefreshCw className="h-4 w-4 animate-spin text-primary" />}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={regNo}
                onChange={(e) => setRegNo(e.target.value.toUpperCase())}
                placeholder="Reg Namba (mfano: MUM2025-04-14106)"
                onKeyDown={(e) => {
                  if (e.key === "Enter") fetchResults(regNo, phoneInput);
                }}
              />
              <Input
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value.replace(/[^0-9+\s-]/g, ""))}
                placeholder="Namba ya simu uliyojisajili nayo"
                inputMode="tel"
                type="tel"
                autoComplete="tel"
                maxLength={20}
                onKeyDown={(e) => {
                  if (e.key === "Enter") fetchResults(regNo, phoneInput);
                }}
              />
              <Button onClick={() => fetchResults(regNo, phoneInput)} className="shrink-0">
                Tafuta
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Weka Reg Namba yako na namba ya simu uliyojisajili nayo. Uthibitisho hufanyika mara
              moja na matokeo yako yanaonekana papo hapo.
            </p>
            {matches.length > 0 && (
              <StudentMatchesPicker
                matches={matches}
                onConfirm={(s) => fetchResults(s.reg_no, phoneInput)}
                onCancel={() => setMatches([])}
              />
            )}
          </CardContent>
        </Card>

        {appealNote && !needsPin && (
          <div className="mb-6 overflow-hidden rounded-2xl border-2 border-emerald-400/40 bg-gradient-to-r from-emerald-50 via-card to-emerald-50/40 p-4 shadow-sm">
            <div className="flex gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow">
                <MessageSquare className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                    Jibu la mwalimu kwenye malalamiko yako
                  </p>
                  <span className="text-[11px] text-muted-foreground">
                    {timeAgo(appealNote.createdAt)}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm text-emerald-950">
                  {appealNote.body}
                </p>
                <Link
                  to="/appeal"
                  search={{ exam: appealNote.examId }}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 underline decoration-emerald-600/40 underline-offset-2"
                >
                  Fungua mazungumzo
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            </div>
          </div>
        )}

        {needsPin && !verified && (
          <Card className="mb-6 border-2 border-primary/40 bg-gradient-to-br from-primary/10 to-transparent">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Lock className="h-4 w-4 text-primary" /> Thibitisha namba yako ya simu
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Ili kuona matokeo ya <b>{student?.full_name}</b>, weka namba ya simu uliyojisajili
                nayo.
              </p>
              <div className="flex gap-2">
                <Input
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value.replace(/[^0-9+\s-]/g, ""))}
                  inputMode="tel"
                  type="tel"
                  autoComplete="tel"
                  maxLength={20}
                  placeholder="07XXXXXXXX"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitPhone();
                  }}
                />
                <Button onClick={submitPhone} disabled={pinBusy}>
                  {pinBusy ? "Inathibitisha..." : "Thibitisha"}
                </Button>
              </div>
              {pinError && <p className="text-sm text-destructive">{pinError}</p>}
            </CardContent>
          </Card>
        )}
        {verified && verificationCode && (
          <Card className="mb-6 border-2 border-emerald-500/50 bg-gradient-to-br from-emerald-500/15 to-transparent">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" /> Uthibitisho wa kodi
                umekamilika
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="text-sm text-muted-foreground">
                Reg Namba na namba ya simu vimelingana. Onyesha kodi hii ofisini ikiwa utahitajika:
              </p>
              <div className="flex items-center gap-3">
                <span className="rounded-xl border-2 border-emerald-500/40 bg-background px-4 py-2 font-mono text-2xl font-black tracking-[0.2em] text-emerald-700 dark:text-emerald-300">
                  {verificationCode}
                </span>
                <span className="text-xs text-muted-foreground">
                  Matokeo yako yapo chini kabisa.
                </span>
              </div>
            </CardContent>
          </Card>
        )}
        {student && !needsPin && (
          <Card className="mb-6 border-2 border-primary/30 bg-gradient-to-br from-primary/5 to-transparent">
            <CardContent className="p-5 grid sm:grid-cols-2 gap-3">
              <div className="flex items-center gap-2">
                <User className="h-5 w-5 text-primary" />
                <div>
                  <div className="text-xs text-muted-foreground">Jina</div>
                  <div className="font-bold">{student.full_name}</div>
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Reg Namba</div>
                <div className="font-mono">{student.reg_no}</div>
              </div>
              <div className="flex items-center gap-2">
                <GraduationCap className="h-5 w-5 text-primary" />
                <div>
                  <div className="text-xs text-muted-foreground">Kozi</div>
                  <div>{student.course || student.student_group}</div>
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Semina / Group</div>
                <div>
                  {student.semina} • {student.student_group}
                </div>
              </div>
              {formatAcademicSummary(student) && (
                <div className="sm:col-span-2">
                  <div className="text-xs text-muted-foreground">Mwaka wa Masomo</div>
                  <div>{formatAcademicSummary(student)}</div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {searched && !needsPin && rows.length === 0 && missedExams.length === 0 && (
          <p className="text-center text-muted-foreground">Hakuna matokeo yaliyopublishiwa bado.</p>
        )}

        {!needsPin && totals.papers > 0 && (
          <Card className="mb-6 border-2 border-primary/40 bg-gradient-to-br from-primary/10 to-transparent">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Trophy className="h-5 w-5 text-primary" /> Jumla ya alama zako
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-primary/25 bg-background/70 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Jumla
                </div>
                <div className="text-2xl font-black tabular-nums text-primary">
                  {totals.score.toFixed(1)}
                  <span className="text-sm text-muted-foreground"> / {totals.max.toFixed(0)}</span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {totals.max > 0 ? ((totals.score / totals.max) * 100).toFixed(1) : "0"}%
                </div>
              </div>
              <div className="rounded-xl border border-border/60 bg-background/70 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Karatasi
                </div>
                <div className="text-2xl font-black tabular-nums">{totals.papers}</div>
                <div className="text-[11px] text-muted-foreground">zilizotangazwa</div>
              </div>
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                  Majibu sahihi
                </div>
                <div className="text-2xl font-black tabular-nums text-emerald-700">
                  {totals.right}
                </div>
                <div className="text-[11px] text-muted-foreground">umepata</div>
              </div>
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wide text-destructive">
                  Majibu yaliyokosa
                </div>
                <div className="text-2xl font-black tabular-nums text-destructive">
                  {totals.wrong}
                </div>
                <div className="text-[11px] text-muted-foreground">rekebisha hapa chini</div>
              </div>
            </CardContent>
          </Card>
        )}

        {!needsPin && Object.keys(groupTotals).length > 0 && (
          <Card className="mb-6 border-2 border-emerald-500/40 bg-gradient-to-br from-emerald-500/10 to-transparent">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-5 w-5 text-emerald-600" /> Jumla ya Group ({student?.semina} •{" "}
                {student?.student_group})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {Object.entries(groupTotals).map(([id, g]) => (
                <div
                  key={id}
                  className="flex justify-between items-center p-3 rounded-lg bg-background/60 border"
                >
                  <div>
                    <div className="font-bold">{g.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {g.count} wanafunzi wamechangia
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {g.sum.toFixed(1)}
                      <span className="text-sm text-muted-foreground"> / {g.max.toFixed(0)}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {g.max > 0 ? ((g.sum / g.max) * 100).toFixed(1) : 0}% (jumla)
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {!needsPin && (
          <div className="space-y-3">
            {rows.map((r) => {
              const pct = r.max_score ? (Number(r.score) / Number(r.max_score)) * 100 : 0;
              const pass = pct >= 50;
              const isGroup = r.exams.quiz_mode === "group";
              const qs = questionsByExam[r.exam_id] || [];
              const evals = evaluateSubmission(r, qs);
              const wrong = evals.filter((e) => !e.correct);
              const right = evals.filter((e) => e.correct);
              // The teacher opening the paper means the student wants to read it:
              // show the answers straight away, with a button to fold them away.
              const isOpen = open[r.id] ?? true;
              return (
                <Card key={r.id} className="overflow-hidden">
                  <div className={`h-1.5 ${pass ? "bg-primary" : "bg-destructive"}`} />
                  <CardContent className="p-4">
                    <div className="flex justify-between items-center gap-3">
                      <div className="min-w-0">
                        <div className="font-bold truncate flex items-center gap-2">
                          {r.exams.title}
                          {isGroup && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold">
                              GROUP
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {new Date(r.submitted_at).toLocaleString()}
                        </div>
                        {r.gps_distance_m != null && (
                          <div className="mt-0.5 text-xs text-muted-foreground inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            Ulikuwa {Math.round(Number(r.gps_distance_m))} m kutoka kituo
                            {r.gps_radius_m != null &&
                              ` (uliokubaliwa ${Math.round(Number(r.gps_radius_m))} m)`}
                          </div>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold">
                            <CheckCircle2 className="h-3 w-3" /> Sahihi: {right.length}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-destructive/15 text-destructive font-bold">
                            <XCircle className="h-3 w-3" /> Makosa: {wrong.length}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-muted text-muted-foreground">
                            Jumla maswali: {evals.length}
                          </span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="flex items-center gap-2 justify-end">
                          <Trophy
                            className={`h-5 w-5 ${pass ? "text-primary" : "text-muted-foreground"}`}
                          />
                          <span className="text-3xl font-extrabold tabular-nums">
                            {r.score != null ? Number(r.score).toFixed(1) : "-"}
                            <span className="text-sm text-muted-foreground">
                              {" "}
                              / {r.max_score ?? "-"}
                            </span>
                          </span>
                        </div>
                        <span
                          className={`inline-block mt-1 px-2 py-0.5 rounded text-xs font-bold ${pass ? "bg-primary/15 text-primary" : "bg-destructive/15 text-destructive"}`}
                        >
                          {pct.toFixed(1)}% {pass ? "FAULU" : "FELI"}
                        </span>
                      </div>
                    </div>

                    {evals.length > 0 &&
                      (r.exams.revision_open ? (
                        <button
                          onClick={() => setOpen((o) => ({ ...o, [r.id]: !(o[r.id] ?? true) }))}
                          className="mt-3 w-full flex items-center justify-center gap-1 text-xs font-bold text-primary py-2 rounded bg-primary/10 hover:bg-primary/20 transition"
                        >
                          {isOpen ? (
                            <>
                              <ChevronUp className="h-3 w-3" /> Ficha muhtasari
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3 w-3" /> Angalia makosa na majibu sahihi
                            </>
                          )}
                        </button>
                      ) : (
                        <div className="mt-3 flex w-full items-center justify-center gap-1.5 rounded bg-muted py-2 text-xs font-semibold text-muted-foreground">
                          <Lock className="h-3 w-3" /> Marudio bado yamefungwa na mwalimu
                        </div>
                      ))}

                    {isOpen && r.exams.revision_open && (
                      <div className="mt-3 space-y-2">
                        {evals.map((e, i) => {
                          const fb = (r.ai_feedback || {})[e.q.id];
                          const isShort = e.q.question_type === "short_answer";
                          const autoFilled = fb?.aiAutoFilled;
                          return (
                            <div
                              key={e.q.id}
                              className={`p-3 rounded-lg border-l-4 ${e.correct ? "border-l-emerald-500 bg-emerald-500/5" : "border-l-destructive bg-destructive/5"}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="font-semibold text-sm flex items-center gap-2">
                                  {e.correct ? (
                                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                                  ) : (
                                    <XCircle className="h-4 w-4 text-destructive shrink-0" />
                                  )}
                                  Swali {i + 1}
                                  {autoFilled && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/20 text-primary inline-flex items-center gap-0.5">
                                      <Sparkles className="h-2.5 w-2.5" /> AI ilijaza
                                    </span>
                                  )}
                                </div>
                                <span className="text-xs font-mono text-muted-foreground shrink-0">
                                  {isShort
                                    ? `${(fb?.score || 0).toFixed(1)}/${Number(e.q.points ?? 0)}`
                                    : e.correct
                                      ? `${Number(e.q.points ?? 0)}/${Number(e.q.points ?? 0)}`
                                      : `${((e.partial || 0) * Number(e.q.points ?? 0)).toFixed(1)}/${Number(e.q.points ?? 0)}`}
                                </span>
                              </div>
                              <p className="text-sm mt-1 mb-2">{e.q.body}</p>
                              <div className="grid sm:grid-cols-2 gap-2 text-sm">
                                <div className="p-2 rounded bg-background/70 border">
                                  <div className="text-[10px] uppercase text-muted-foreground font-bold mb-0.5">
                                    Jibu lako
                                  </div>
                                  {renderGiven(e.q, e.given)}
                                </div>
                                <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/30">
                                  <div className="text-[10px] uppercase text-emerald-700 dark:text-emerald-300 font-bold mb-0.5 flex items-center gap-1">
                                    <BookOpen className="h-3 w-3" /> Jibu sahihi
                                  </div>
                                  {renderCorrect(e.q)}
                                </div>
                              </div>
                              {fb?.feedback && (
                                <div className="mt-2 text-xs rounded-md bg-background/60 border p-2 text-foreground/80">
                                  <b>Sababu (AI):</b> {fb.feedback}
                                </div>
                              )}
                              {(() => {
                                const ref = referenceFor(e.q);
                                if (!ref) return null;
                                return (
                                  <div className="mt-2 text-xs rounded-md bg-primary/5 border border-primary/20 p-2 space-y-1">
                                    <div className="font-bold text-primary">
                                      Maana halisi ya jibu
                                    </div>
                                    <p className="text-foreground/80">
                                      {ref.meaning || ref.answer}
                                    </p>
                                    {ref.verses.length > 0 && (
                                      <div className="flex flex-wrap items-center gap-1 pt-1">
                                        <span className="text-muted-foreground">
                                          Vyanzo vya Qur'an:
                                        </span>
                                        {ref.verses.map((v) => (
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
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {!needsPin && student && <PracticeReview regNo={student.reg_no} />}

        {!needsPin && missedExams.length > 0 && (
          <div className="mt-8 space-y-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">
                Mitihani iliyotangazwa
              </h2>
            </div>
            {missedExams.map((e) => (
              <Card key={e.id} className="overflow-hidden border-dashed bg-muted/30">
                <CardContent className="flex items-start gap-3 p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <FileX2 className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-bold leading-snug">
                      Samahani, hukufanya {testLabel(e) ?? e.title}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Matokeo ya mtihani huu yametangazwa, lakini mfumo hauna kumbukumbu ya majibu
                      yako.
                    </p>
                    <Button asChild size="sm" variant="outline" className="mt-2 h-8 text-xs">
                      <Link to="/appeal" search={{ exam: e.id }}>
                        Nilifanya mtihani huu — wasilisha malalamiko
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
        {!needsPin && (rows.length > 0 || missedExams.length > 0) && (
          <Card className="mt-8 border-primary/20 bg-primary/5">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <p className="font-bold">Alama haziko sawa?</p>
                <p className="text-xs text-muted-foreground">
                  Kama ulifanya mtihani lakini alama hazionekani, wasilisha malalamiko. Mfumo
                  unalinganisha na rekodi yako, na mwalimu anakujibu hapo.
                </p>
              </div>
              <Button asChild size="sm">
                <Link to="/appeal" search={{ exam: undefined }}>
                  Wasilisha malalamiko
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
