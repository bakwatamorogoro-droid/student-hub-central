import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { latestStudentAppealNote, type StudentAppealNote } from "@/lib/appealNotifications";
import { timeAgo } from "@/lib/appealView";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  User,
  GraduationCap,
  CheckCircle2,
  Lock,
  FileX2,
  CalendarClock,
  ArrowRight,
  MessageSquare,
} from "lucide-react";
import { findStudentsByQueryDetailed } from "@/lib/studentSearch";
import { DB_DOWN_MESSAGE } from "@/lib/dbStatus";
import { verifyStudentByPhone } from "@/lib/studentAccount";
import { StudentMatchesPicker } from "@/components/StudentMatchesPicker";
import { formatAcademicSummary } from "@/lib/academicTargeting";
import { testLabel } from "@/lib/examCatalog";
import { formatAnswerForPaper } from "@/lib/examQuestions";
import { toast } from "@/lib/toast";
import { storageGet, storageSet } from "@/lib/safe-storage";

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
  // The teacher's answer key, only for papers whose revision switch is open.
  // Keyed by exam id so each result card can render its own answers below it.
  const [revisionQuestions, setRevisionQuestions] = useState<Record<string, any[]>>({});
  const [matches, setMatches] = useState<any[]>([]);
  const [searched, setSearched] = useState(false);
  // Published papers the student has no submission for. The page answers "what did
  // I get", and the honest answer for a paper that was sat by the class and
  // published without this student is a plain statement, not an empty page.
  const [missedExams, setMissedExams] = useState<any[]>([]);
  const [phoneInput, setPhoneInput] = useState("");
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState("");
  const [verified, setVerified] = useState(false);
  const [appealNote, setAppealNote] = useState<StudentAppealNote | null>(null);
  const [needsPin, setNeedsPin] = useState(false);
  // The code shown back once the Reg Namba and the phone on file agree. It is
  // the receipt the student reads to the office; the results load right under it.
  const [verificationCode, setVerificationCode] = useState("");

  // The marks only. The teacher owns the score; this page never recalculates or
  // rewrites it. When the teacher opens revision, the answer key appears below
  // the mark: the teacher's answers, never the student's own answers and never a
  // right/wrong breakdown.
  const totals = useMemo(() => {
    let score = 0;
    let max = 0;
    for (const r of rows as any[]) {
      score += Number(r.score ?? 0);
      max += Number(r.max_score ?? 0);
    }
    return { score, max, papers: (rows as any[]).length };
  }, [rows]);
  const totalPct = totals.max > 0 ? (totals.score / totals.max) * 100 : 0;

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
    const query = (select: string) =>
      supabase
        .from("submissions")
        .select(select)
        .eq("reg_no", r)
        .order("submitted_at", { ascending: false });
    // `revision_open` arrives with a migration; if this database does not have
    // it yet the whole select fails, so fall back to the lean shape and treat
    // revision as closed rather than losing the marks.
    let { data, error } = await query(
      "*, exams!inner(title, results_published, revision_open, quiz_mode)",
    );
    if (error && /revision_open/i.test(error.message ?? "")) {
      ({ data } = await query("*, exams!inner(title, results_published, quiz_mode)"));
    }
    // Only handed-in papers carry a mark. A row with no `submitted_at` is a paper
    // still open on some phone; it must not appear as a score the student got.
    const published = (data || []).filter(
      (x: any) => x.exams.results_published && x.submitted_at != null,
    );
    setRows(published);

    const revisionIds = [
      ...new Set(published.filter((x: any) => x.exams.revision_open).map((x: any) => x.exam_id)),
    ] as string[];
    if (revisionIds.length === 0) {
      setRevisionQuestions({});
    } else {
      const { data: questions } = await supabase
        .from("questions")
        .select("id, exam_id, question_type, body, points, correct_answer")
        .in("exam_id", revisionIds)
        .order("position");
      const map: Record<string, any[]> = {};
      for (const q of questions || []) (map[(q as any).exam_id] ||= []).push(q);
      setRevisionQuestions(map);
    }

    const satIds = new Set(published.map((r: any) => r.exam_id));
    const { data: publishedExams } = await supabase
      .from("exams")
      .select("id, title, test_number, created_at")
      .eq("results_published", true)
      .order("created_at", { ascending: false });
    setMissedExams((publishedExams || []).filter((e: any) => !satIds.has(e.id)));
    setSearched(true);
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
    setRevisionQuestions({});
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

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="container mx-auto px-4 py-8 max-w-3xl">
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">Angalia Matokeo Yako</CardTitle>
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
          <Card className="mb-6 overflow-hidden border-2 border-primary/40 bg-gradient-to-br from-primary/10 via-card to-secondary/10 shadow-[var(--shadow-float)]">
            <CardContent className="flex flex-col items-center gap-6 p-6 sm:flex-row sm:justify-between">
              <div className="text-center sm:text-left">
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-primary">
                  Jumla ya alama zilizopo sasa
                </p>
                <div className="mt-2 flex items-baseline justify-center gap-1.5 sm:justify-start">
                  <span className="text-5xl font-black tabular-nums text-primary">
                    <AnimatedNumber value={totals.score} decimals={1} />
                  </span>
                  <span className="text-lg font-semibold text-muted-foreground">
                    / {totals.max.toFixed(0)}
                  </span>
                </div>
                <p className="mt-1 text-sm font-semibold text-muted-foreground">
                  <AnimatedNumber value={totalPct} decimals={1} />%
                </p>
              </div>
              <ScoreRing pct={totalPct} />
            </CardContent>
          </Card>
        )}

        {!needsPin && (
          <div className="stagger-grid space-y-3">
            {rows.map((r) => {
              const pct = r.max_score ? (Number(r.score) / Number(r.max_score)) * 100 : 0;
              // Only the teacher's own answers. A question the teacher has not
              // answered is left out rather than replaced with a bank guess: the
              // student is reading the teacher's key, not a second opinion.
              const revision = (revisionQuestions[r.exam_id] || [])
                .map((q, index) => ({
                  q,
                  index,
                  answer: formatAnswerForPaper(q.question_type || "", q.correct_answer),
                }))
                .filter((x) => x.answer);
              return (
                <Card
                  key={r.id}
                  className="overflow-hidden transition-shadow duration-300 hover:shadow-[var(--shadow-float)]"
                >
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-bold">{r.exams.title}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-3xl font-extrabold tabular-nums text-primary">
                          {r.score != null ? Number(r.score).toFixed(1) : "-"}
                          <span className="text-sm font-semibold text-muted-foreground">
                            {" "}
                            / {r.max_score ?? "-"}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-muted-foreground">
                          {pct.toFixed(1)}%
                        </div>
                      </div>
                    </div>
                    {r.exams.revision_open && revision.length > 0 && (
                      <RevisionBlock>
                        <summary className="cursor-pointer text-sm font-bold text-primary">
                          Marudio: majibu ya mwalimu
                        </summary>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Majibu haya ni ya mwalimu. Yamewekwa ili uelewe, si kukariri.
                        </p>
                        <ol className="mt-2 space-y-3">
                          {revision.map(({ q, index, answer }) => (
                            <li key={q.id}>
                              <p className="whitespace-pre-wrap text-sm font-semibold">
                                {index + 1}. {q.body}
                              </p>
                              <p className="mt-1 whitespace-pre-wrap rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
                                <span className="font-bold">Jibu: </span>
                                {answer}
                              </p>
                            </li>
                          ))}
                        </ol>
                      </RevisionBlock>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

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

/**
 * A number that counts up once, then stays put. The mark is the teacher's; the
 * animation only reveals it. `prefers-reduced-motion` renders the final value at
 * once, so a student who asked for quiet is not made to wait for it.
 */
function AnimatedNumber({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const [shown, setShown] = useState(0);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setShown(value);
      return;
    }
    let raf = 0;
    const started = performance.now();
    const duration = 900;
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(value * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return <>{shown.toFixed(decimals)}</>;
}

/** The animated ring behind the total: one sweep, no colour beyond the theme. */
function ScoreRing({ pct }: { pct: number }) {
  const size = 132;
  const stroke = 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, pct));
  const [offset, setOffset] = useState(circumference);

  useEffect(() => {
    const id = requestAnimationFrame(() =>
      setOffset(circumference - (clamped / 100) * circumference),
    );
    return () => cancelAnimationFrame(id);
  }, [clamped, circumference]);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div className="absolute inset-3 rounded-full bg-primary/10 blur-xl" />
      <svg
        width={size}
        height={size}
        className="relative"
        style={{ transform: "rotate(-90deg)", transformOrigin: "center" }}
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          style={{ stroke: "var(--muted)" }}
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          style={{
            stroke: "var(--primary)",
            transition: "stroke-dashoffset 1100ms var(--ease-out-quint)",
          }}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-black tabular-nums text-primary">
          <AnimatedNumber value={pct} decimals={1} />%
        </span>
        <span className="text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
          Asilimia
        </span>
      </div>
    </div>
  );
}

/**
 * The teacher's answer key opens by default so the student sees it without
 * hunting for a control, and stays closed once they close it: a plain `open`
 * attribute would be re-applied on the next render and pop it back open.
 */
function RevisionBlock({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="mt-3 border-t pt-3"
    >
      {children}
    </details>
  );
}
