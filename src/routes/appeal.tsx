import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, useSearch } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { StudentMatchesPicker, type Student } from "@/components/StudentMatchesPicker";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { findStudentsByQueryDetailed } from "@/lib/studentSearch";
import { verifyStudentByPhone } from "@/lib/studentAccount";
import { DB_DOWN_MESSAGE } from "@/lib/dbStatus";
import {
  APPEALS_OPEN,
  APPEAL_REASONS,
  STATUS_LABELS,
  isOpenStatus,
  loadStudentAppeals,
  markSeen,
  postAppealMessage,
  reasonLabel,
  submitAppeal,
  unseenCount,
  type AppealMessage,
  type AppealRow,
  type AppealStatus,
} from "@/lib/appeals";
import { formatAcademicSummary } from "@/lib/academicTargeting";
import { announceAppealsSeen } from "@/lib/appealNotifications";
import { appealWindow, formatAppealWindow, type AppealWindow } from "@/lib/appealWindow";
import {
  appealCounts,
  initials,
  latestAdminReply,
  latestThreadMessage,
  timeAgo,
} from "@/lib/appealView";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FilePlus2,
  Inbox,
  Loader2,
  Lock,
  MessageSquare,
  Send,
  ShieldQuestion,
  Timer,
  XCircle,
} from "lucide-react";

export const Route = createFileRoute("/appeal")({
  // `/appeal?exam=<id>` opens with that paper already chosen — it is where the
  // "Samahani, hukufanya Test 1" card on the results page sends the student.
  validateSearch: (search: Record<string, unknown>) => ({
    exam: typeof search.exam === "string" ? search.exam : undefined,
  }),
  component: AppealPage,
  head: () => ({
    meta: [
      { title: "Malalamiko ya Mtihani — Islamic Studies Test Online" },
      {
        name: "description",
        content:
          "Ulikuwa kwenye mtihani lakini alama hazionekani? Wasilisha malalamiko, mwalimu ataona rekodi yako na kukujibu hapa.",
      },
    ],
  }),
});

type ExamRow = {
  id: string;
  title: string;
  test_number: number | null;
  created_at: string;
  end_time: string | null;
  published: boolean | null;
  results_published: boolean;
  results_published_at: string | null;
  /** Free text column reused as the teacher's per-paper appeal-window marker. */
  assignment_mode: string | null;
};

type SubmissionRow = {
  exam_id: string;
  score: number | null;
  max_score: number | null;
  submitted_at: string | null;
};

const STATUS_STYLE: Record<AppealStatus, string> = {
  open: "border-amber-300/60 bg-amber-50 text-amber-900",
  in_review: "border-sky-300/60 bg-sky-50 text-sky-900",
  resolved: "border-emerald-300/60 bg-emerald-50 text-emerald-900",
  rejected: "border-rose-300/60 bg-rose-50 text-rose-900",
};

/** The colour rail down the left edge of a card, matching the status pill. */
const RAIL: Record<AppealStatus, string> = {
  open: "bg-amber-400",
  in_review: "bg-sky-400",
  resolved: "bg-emerald-500",
  rejected: "bg-rose-400",
};

const STATUS_ICON: Record<AppealStatus, typeof Clock> = {
  open: Clock,
  in_review: ShieldQuestion,
  resolved: CheckCircle2,
  rejected: XCircle,
};

function examName(e: ExamRow): string {
  const n = Number(e.test_number);
  const label = Number.isFinite(n) && n >= 1 && n <= 5 ? `Test ${n}` : "Mtihani";
  return `${label} — ${e.title}`;
}

function appealsOpened(e: ExamRow): boolean {
  return e.assignment_mode === APPEALS_OPEN;
}

function stamp(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("sw-TZ", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function AppealPage() {
  const { exam: examParam } = useSearch({ from: "/appeal" });
  const [regInput, setRegInput] = useState("");
  const [phoneInput, setPhoneInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [matches, setMatches] = useState<Student[]>([]);
  const [student, setStudent] = useState<Student | null>(null);

  const [exams, setExams] = useState<ExamRow[]>([]);
  const [subs, setSubs] = useState<Record<string, SubmissionRow>>({});
  const [appeals, setAppeals] = useState<AppealRow[]>([]);
  const [messages, setMessages] = useState<AppealMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const [pickedExam, setPickedExam] = useState<string>(examParam ?? "");
  const [reason, setReason] = useState<string>(examParam ? "not_in_marks" : "");
  const [sending, setSending] = useState(false);
  const [truthConfirmed, setTruthConfirmed] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const refreshAppeals = useCallback(async (regNo: string) => {
    const res = await loadStudentAppeals(regNo);
    setAppeals(res.appeals);
    setMessages(res.messages);
    return res.appeals;
  }, []);

  const loadStudentData = useCallback(
    async (s: Student) => {
      setLoading(true);
      try {
        const [{ data: examRows }, { data: subRows }] = await Promise.all([
          supabase
            .from("exams")
            .select(
              "id, title, test_number, created_at, end_time, published, results_published, results_published_at, assignment_mode",
            )
            // A paper is usually closed (`published = false`) once the sitting is
            // over, which is exactly when its marks are published. Filtering on
            // `published` too hid every finished paper from the appeal page.
            // `results_published` is the gate: a student may only complain about
            // marks they are allowed to see.
            .eq("results_published", true)
            .order("created_at", { ascending: false })
            .limit(80),
          supabase
            .from("submissions")
            .select("exam_id, score, max_score, submitted_at")
            .eq("reg_no", s.reg_no),
        ]);
        const list = (examRows || []) as ExamRow[];
        setExams(list);
        // A deep link may point at a paper whose marks are no longer published,
        // or whose appeal window the teacher has not opened. Drop the preselect
        // rather than submit against an exam the student cannot appeal.
        const preselected = examParam ? list.find((e) => e.id === examParam) : null;
        if (
          examParam &&
          (!preselected ||
            !appealWindow(preselected.results_published_at, Date.now(), appealsOpened(preselected))
              .open)
        ) {
          setPickedExam("");
          setReason("");
        }
        const map: Record<string, SubmissionRow> = {};
        ((subRows || []) as SubmissionRow[]).forEach((r) => {
          map[r.exam_id] = r;
        });
        setSubs(map);
        const mine = await refreshAppeals(s.reg_no);
        setOpenId((prev) => prev ?? mine[0]?.id ?? null);
      } catch (e) {
        setError((e as Error).message || DB_DOWN_MESSAGE);
      } finally {
        setLoading(false);
      }
    },
    [refreshAppeals, examParam],
  );

  useEffect(() => {
    const saved = localStorage.getItem("student_reg");
    if (saved) setRegInput(saved.replace(/\s+$/, ""));
  }, []);

  const verify = async (reg: string, phone: string) => {
    setError("");
    if (!reg.trim()) return setError("Weka Reg Namba yako.");
    setBusy(true);
    try {
      const { rows, dbDown } = await findStudentsByQueryDetailed(reg);
      if (dbDown) {
        setBusy(false);
        return setError(DB_DOWN_MESSAGE);
      }
      if (rows.length === 0) {
        setBusy(false);
        return setError("Hakuna mwanafunzi anayelingana na Reg Namba hiyo.");
      }
      if (rows.length > 1) {
        setBusy(false);
        setMatches(rows as Student[]);
        return;
      }
      const found = rows[0] as Student;
      if (!phone.trim()) {
        // No phone yet: keep the page locked. Showing the exam list here would
        // hand anyone who knows a Reg Namba the marks behind it.
        setBusy(false);
        setRegInput(found.reg_no);
        setError("Weka namba ya simu uliyosajiliwa ili kuthibitisha ni wewe.");
        return;
      }
      const res = await verifyStudentByPhone(found.reg_no, phone.trim());
      setBusy(false);
      if (!res.ok) {
        setError(
          res.reason === "no_phone"
            ? "Hakuna namba ya simu kwenye taarifa zako. Nenda Akaunti uongeze namba, kisha ujaribu tena."
            : "Namba ya simu hailingani na ile uliyosajiliwa.",
        );
        return;
      }
      localStorage.setItem("student_reg", found.reg_no);
      setStudent(found);
      await loadStudentData(found);
    } catch (e) {
      setBusy(false);
      setError((e as Error).message || DB_DOWN_MESSAGE);
    }
  };

  const send = async (appealId: string) => {
    const body = draft[appealId] || "";
    if (!body.trim()) return;
    setSending(true);
    const res = await postAppealMessage(appealId, "student", body);
    setSending(false);
    if (!res.ok) return toast.error(res.message || "Imeshindikana kutuma");
    setDraft((d) => ({ ...d, [appealId]: "" }));
    if (student) await refreshAppeals(student.reg_no);
  };

  const file = async () => {
    if (!student) return;
    if (!pickedExam) return toast.error("Chagua mtihani kwanza.");
    if (!reason) return toast.error("Chagua sababu moja.");
    if (pickedWindow && !pickedWindow.open) {
      return toast.error(
        "Muda wa kuwasilisha malalamiko ya mtihani huu umekwisha (siku moja baada ya matokeo kutangazwa).",
      );
    }
    setBusy(true);
    const exam = exams.find((e) => e.id === pickedExam);
    const res = await submitAppeal({
      regNo: student.reg_no,
      studentId: student.id ?? null,
      examId: pickedExam,
      reason,
      examEndsAt: exam?.end_time ?? null,
    });
    setBusy(false);
    if (!res.ok) return toast.error(res.message);
    toast.success("Malalamiko yako yamewasilishwa. Mwalimu atakujibu hapa.");
    setPickedExam("");
    setReason("");
    setTruthConfirmed(false);
    const mine = await refreshAppeals(student.reg_no);
    setOpenId(mine[0]?.id ?? null);
  };

  const examById = useMemo(() => {
    const m: Record<string, ExamRow> = {};
    exams.forEach((e) => {
      m[e.id] = e;
    });
    return m;
  }, [exams]);

  // The teacher opens the window per paper; one day later it shuts by itself.
  const windows = useMemo(() => {
    const m: Record<string, AppealWindow> = {};
    for (const e of exams) {
      m[e.id] = appealWindow(e.results_published_at, now, appealsOpened(e));
    }
    return m;
  }, [exams, now]);

  const pickedWindow = pickedExam ? windows[pickedExam] : undefined;
  // Only papers whose window is actually open can be chosen. A closed paper is
  // not a disabled row: the whole form is replaced by the closed notice.
  const openExams = exams.filter((e) => windows[e.id]?.open);
  const hasOpenWindow = openExams.length > 0;
  // The clock shows the paper the student is on, else the next one still open.
  const clockExam = (pickedExam ? examById[pickedExam] : undefined) ?? openExams[0] ?? exams[0];
  const clockWindow = clockExam ? windows[clockExam.id] : undefined;

  // A window can expire while the page is open. Drop the selection so the form
  // cannot submit against a paper that has just shut.
  useEffect(() => {
    if (pickedExam && windows[pickedExam] && !windows[pickedExam].open) {
      setPickedExam("");
      setReason("");
    }
  }, [pickedExam, windows]);

  const liveAppeal = appeals.find((a) => isOpenStatus(a.status));
  const openAppealExamIds = new Set(
    appeals.filter((a) => isOpenStatus(a.status)).map((a) => a.exam_id),
  );

  useEffect(() => {
    if (!student || !openId) return;
    const appeal = appeals.find((a) => a.id === openId);
    if (appeal)
      void markSeen(appeal.id, "student").then(() => {
        if (isOpenStatus(appeal.status)) announceAppealsSeen();
      });
  }, [openId, appeals, student]);

  // A reply only exists inside the system, so the open page has to go and look
  // for it; the student should not have to reload to see the teacher's answer.
  useEffect(() => {
    if (!student) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshAppeals(student.reg_no);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [student, refreshAppeals]);

  const counts = appealCounts(appeals);
  const myAppealIds = appeals.map((a) => a.id);
  const reply = latestAdminReply(messages, myAppealIds);
  const replyAppeal = reply ? appeals.find((a) => a.id === reply.appeal_id) : null;

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl space-y-5 px-4 py-8">
        <section className="relative overflow-hidden rounded-3xl border-2 border-primary/20 bg-gradient-to-br from-primary/12 via-card to-secondary/15 p-6 shadow-lg">
          <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-primary/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />
          <div className="relative">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
              <ShieldQuestion className="h-3 w-3" /> Malalamiko · Mtihani
            </span>
            <h1 className="mt-3 text-2xl font-black tracking-tight md:text-3xl">
              Malalamiko ya Mtihani
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Ulifanya mtihani lakini alama hazionekani, au zinaonekana si sahihi? Mfumo
              unalinganisha na rekodi yako ya mtihani, na mwalimu anakujibu hapa hapa.
            </p>
            {student && (
              <div className="mt-4 flex flex-wrap gap-2">
                <StatChip label="Zinaendelea" value={counts.open + counts.in_review} tone="amber" />
                <StatChip label="Zimetatuliwa" value={counts.resolved} tone="emerald" />
                <StatChip label="Jumla" value={counts.total} tone="slate" />
              </div>
            )}
          </div>
        </section>

        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-300/60 bg-rose-50/70 px-4 py-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
          <p className="text-xs leading-relaxed text-rose-900">
            <b>Angalizo:</b> kila malalamiko huchunguzwa na teknolojia ya mfumo, na mhadhiri
            anathibitisha. Ukibainika umedanganya, unaweza kufutiwa matokeo yako — lengo ni kulinda
            haki ya mtihani kwa wanafunzi wote.
          </p>
        </div>

        {!student && (
          <div className="grid gap-4 md:grid-cols-[1.15fr_0.85fr]">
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
                    <Label htmlFor="reg" className="text-xs font-semibold uppercase tracking-wide">
                      Reg Namba
                    </Label>
                    <Input
                      id="reg"
                      value={regInput}
                      onChange={(e) => setRegInput(e.target.value.toUpperCase())}
                      placeholder="MUM2025-04-14106"
                      className="mt-1 h-11"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void verify(regInput, phoneInput);
                      }}
                    />
                  </div>
                  <div>
                    <Label
                      htmlFor="phone"
                      className="text-xs font-semibold uppercase tracking-wide"
                    >
                      Namba ya simu
                    </Label>
                    <Input
                      id="phone"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="0781 535 530"
                      inputMode="tel"
                      className="mt-1 h-11"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void verify(regInput, phoneInput);
                      }}
                    />
                  </div>
                </div>
                <Button
                  className="w-full"
                  size="lg"
                  onClick={() => void verify(regInput, phoneInput)}
                  disabled={busy}
                >
                  {busy ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <BadgeCheck className="mr-2 h-4 w-4" />
                  )}
                  Thibitisha
                </Button>
                <p className="text-xs text-muted-foreground">
                  Namba ya simu ni ile uliyosajiliwa nayo. Ni ulinzi wa mazungumzo yako — mtu
                  asiyekujua hawezi kufungua malalamiko yako.
                </p>
                {error && (
                  <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card className="border-border/60 bg-muted/25">
              <CardContent className="space-y-4 p-5">
                <p className="text-sm font-bold">Jinsi inavyofanya kazi</p>
                {[
                  { n: 1, t: "Thibitisha", d: "Reg Namba na simu yako." },
                  { n: 2, t: "Chagua mtihani", d: "Chagua mtihani na sababu moja." },
                  { n: 3, t: "Mwalimu anajibu", d: "Uamuzi unaonekana hapa na kwenye Matokeo." },
                ].map((step) => (
                  <div key={step.n} className="flex gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-black text-primary">
                      {step.n}
                    </span>
                    <div>
                      <p className="text-sm font-semibold leading-tight">{step.t}</p>
                      <p className="text-xs text-muted-foreground">{step.d}</p>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        )}

        {matches.length > 0 && !student && (
          <StudentMatchesPicker
            matches={matches}
            onConfirm={(s) => {
              setMatches([]);
              setRegInput(s.reg_no);
              void verify(s.reg_no, phoneInput);
            }}
            onCancel={() => setMatches([])}
          />
        )}

        {student && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/20 bg-card p-4 shadow-sm">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-emerald-600 text-sm font-black text-white shadow">
                  {initials(student.full_name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-bold leading-tight">{student.full_name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {student.reg_no.replace(/\s+$/, "")}
                    {formatAcademicSummary(student as never)
                      ? ` · ${formatAcademicSummary(student as never)}`
                      : ""}
                  </p>
                </div>
              </div>
              <Button variant="outline" size="sm" asChild>
                <Link to="/results">Matokeo yangu</Link>
              </Button>
            </div>

            {reply && (
              <section className="relative overflow-hidden rounded-2xl border-2 border-emerald-400/40 bg-gradient-to-r from-emerald-50 via-card to-emerald-50/40 p-4 shadow-sm">
                <div className="flex gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow">
                    <MessageSquare className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                        Jibu la mwalimu
                      </p>
                      <span className="text-[11px] text-muted-foreground">
                        {timeAgo(reply.created_at)}
                      </span>
                      {replyAppeal && (
                        <Badge
                          variant="outline"
                          className="gap-1 border-emerald-500/40 bg-white/70 text-[10px] text-emerald-800"
                        >
                          {STATUS_LABELS[replyAppeal.status]}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-emerald-950">
                      {reply.body}
                    </p>
                    <button
                      type="button"
                      onClick={() => setOpenId(reply.appeal_id)}
                      className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 underline decoration-emerald-600/40 underline-offset-2"
                    >
                      Fungua mazungumzo
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </section>
            )}

            {loading && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Inapakia…
              </p>
            )}

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <MessageSquare className="h-4 w-4 text-primary" /> Malalamiko yako
                </h2>
                <span className="text-xs text-muted-foreground">
                  {counts.total === 0 ? "Hakuna bado" : `${counts.total} jumla`}
                </span>
              </div>

              {appeals.length === 0 && (
                <div className="rounded-2xl border border-dashed border-border/70 bg-muted/20 p-8 text-center">
                  <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10">
                    <Inbox className="h-5 w-5 text-primary" />
                  </span>
                  <p className="mt-3 text-sm font-semibold">Hujawahi kuwasilisha malalamiko.</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Chagua mtihani hapa chini kuanza.
                  </p>
                </div>
              )}

              {appeals.map((a) => {
                const StatusIcon = STATUS_ICON[a.status];
                const thread = messages.filter((m) => m.appeal_id === a.id);
                const isOpenCard = openId === a.id;
                const last = latestThreadMessage(messages, a.id);
                const unseen = unseenCount(a, messages, "student");
                const exam = examById[a.exam_id];
                return (
                  <article
                    key={a.id}
                    className="relative overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm"
                  >
                    <span className={`absolute inset-y-0 left-0 w-1.5 ${RAIL[a.status]}`} />
                    <div className="p-4 pl-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold">
                            {exam ? examName(exam) : "Mtihani"}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {reasonLabel(a.reason)} · {timeAgo(a.created_at)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {unseen > 0 && (
                            <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white">
                              {unseen} mpya
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${STATUS_STYLE[a.status]}`}
                          >
                            <StatusIcon className="h-3 w-3" /> {STATUS_LABELS[a.status]}
                          </span>
                        </div>
                      </div>

                      {a.admin_note && (
                        <p className="mt-3 rounded-xl border border-emerald-300/50 bg-emerald-50/70 p-3 text-sm text-emerald-950">
                          <span className="font-semibold">Uamuzi wa mwalimu: </span>
                          {a.admin_note}
                        </p>
                      )}

                      {!isOpenCard && last && (
                        <p className="mt-3 line-clamp-2 rounded-xl bg-muted/40 p-2.5 text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">
                            {last.author === "admin" ? "Mwalimu: " : "Wewe: "}
                          </span>
                          {last.body}
                        </p>
                      )}

                      <button
                        type="button"
                        onClick={() => setOpenId(isOpenCard ? null : a.id)}
                        className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-primary"
                      >
                        {isOpenCard ? "Ficha mazungumzo" : "Fungua mazungumzo"}
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${isOpenCard ? "rotate-180" : ""}`}
                        />
                        <span className="text-muted-foreground">({thread.length})</span>
                      </button>

                      {isOpenCard && (
                        <div className="mt-3 space-y-3">
                          <div className="max-h-80 space-y-2 overflow-y-auto rounded-2xl bg-muted/40 p-3">
                            <div className="rounded-2xl rounded-tl-sm bg-card p-3 text-sm shadow-sm">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                Sababu uliyoweka
                              </p>
                              <p className="mt-0.5">{reasonLabel(a.reason)}</p>
                            </div>
                            {thread.length === 0 && (
                              <p className="py-2 text-center text-xs text-muted-foreground">
                                Bado hakuna majibu. Mwalimu ataona malalamiko yako.
                              </p>
                            )}
                            {thread.map((m) => (
                              <div
                                key={m.id}
                                className={`max-w-[85%] rounded-2xl p-3 text-sm shadow-sm ${
                                  m.author === "student"
                                    ? "ml-auto rounded-br-sm bg-primary text-primary-foreground"
                                    : "rounded-bl-sm bg-card"
                                }`}
                              >
                                <p className="mb-1 text-[10px] font-bold uppercase tracking-wider opacity-70">
                                  {m.author === "student" ? "Wewe" : "Mwalimu"}
                                </p>
                                <p className="whitespace-pre-wrap">{m.body}</p>
                                <p className="mt-1 text-[10px] opacity-60">{stamp(m.created_at)}</p>
                              </div>
                            ))}
                          </div>
                          <div className="flex items-end gap-2">
                            <Textarea
                              value={draft[a.id] || ""}
                              onChange={(e) => setDraft((d) => ({ ...d, [a.id]: e.target.value }))}
                              placeholder="Andika ujumbe kwa mwalimu…"
                              rows={2}
                              className="rounded-2xl"
                            />
                            <Button
                              className="h-11 w-11 shrink-0 rounded-2xl p-0"
                              onClick={() => void send(a.id)}
                              disabled={sending || !(draft[a.id] || "").trim()}
                              aria-label="Tuma"
                            >
                              <Send className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>

            <Card className="border-2 border-primary/20 shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10">
                    <FilePlus2 className="h-4 w-4 text-primary" />
                  </span>
                  Malalamiko mapya
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                {!hasOpenWindow ? (
                  <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border/70 bg-muted/20 p-8 text-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-muted">
                      <Lock className="h-5 w-5 text-muted-foreground" />
                    </span>
                    <div>
                      <p className="text-sm font-bold">Rufaa imefungwa</p>
                      <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                        {exams.length === 0
                          ? "Hakuna mtihani uliotangazwa bado. Dirisha la rufaa halijafunguliwa."
                          : "Dirisha la rufaa kwa ajili ya mtihani halijafunguliwa, au muda wake umekwisha. Malalamiko mapya hayakubaliki kwa sasa."}
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {clockExam && clockWindow && (
                      <div
                        className={`rounded-2xl border-2 p-3 ${
                          clockWindow.open
                            ? "border-amber-300/70 bg-gradient-to-br from-amber-50 to-card"
                            : "border-rose-300/70 bg-gradient-to-br from-rose-50 to-card"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${
                              clockWindow.open ? "text-amber-900" : "text-rose-900"
                            }`}
                          >
                            <Timer className="h-3.5 w-3.5" />
                            {clockWindow.open ? "Muda wa malalamiko" : "Muda umekwisha"}
                          </span>
                          <span className="truncate text-xs font-semibold text-muted-foreground">
                            {examName(clockExam)}
                          </span>
                        </div>
                        {clockWindow.open ? (
                          <div className="mt-2">
                            <Countdown window={clockWindow} />
                            <p className="mt-1.5 text-[11px] text-amber-900/80">
                              Malalamiko hufungwa saa 24 baada ya matokeo kutangazwa.
                            </p>
                          </div>
                        ) : (
                          <p className="mt-1 text-xs text-rose-900">
                            Malalamiko mapya ya mtihani huu hayakubaliki tena. Unaweza kuona majibu
                            uliyopewa awali chini.
                          </p>
                        )}
                      </div>
                    )}

                    <div>
                      <StepTitle n={1} text="Chagua mtihani" />
                      <div className="mt-2 max-h-72 space-y-2 overflow-y-auto rounded-2xl border border-border/60 bg-muted/20 p-2">
                        {openExams.map((e) => {
                          const sub = subs[e.id];
                          const hasLive = openAppealExamIds.has(e.id);
                          const picked = pickedExam === e.id;
                          const win = windows[e.id];
                          const scoreText = sub
                            ? sub.score === null
                              ? "Uliweka jibu · halijahakikiwa"
                              : e.results_published
                                ? `Alama zako: ${sub.score}/${sub.max_score ?? "?"}`
                                : "Matokeo bado hayajatangazwa"
                            : "Hakuna rekodi yako ya mtihani huu";
                          return (
                            <button
                              key={e.id}
                              type="button"
                              disabled={hasLive}
                              onClick={() => setPickedExam(e.id)}
                              className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition ${
                                picked
                                  ? "border-primary bg-primary/5 shadow-sm"
                                  : "border-border/60 bg-card hover:bg-muted/40"
                              } ${hasLive ? "cursor-not-allowed opacity-55" : ""}`}
                            >
                              <span
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 ${
                                  picked
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border"
                                }`}
                              >
                                {picked ? <Check className="h-4 w-4" /> : null}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold">
                                  {examName(e)}
                                </span>
                                <span className="block truncate text-xs text-muted-foreground">
                                  {scoreText}
                                  {hasLive ? " · Una malalamiko yanayoendelea" : ""}
                                  {!hasLive && win?.deadline != null
                                    ? ` · Muda: ${formatAppealWindow(win)}`
                                    : ""}
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <StepTitle n={2} text="Chagua sababu moja" />
                      <div className="mt-2 space-y-2">
                        {APPEAL_REASONS.map((r) => (
                          <label
                            key={r.code}
                            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                              reason === r.code
                                ? "border-primary bg-primary/5 shadow-sm"
                                : "border-border/60 hover:bg-muted/40"
                            }`}
                          >
                            <input
                              type="radio"
                              name="appeal-reason"
                              className="mt-1 accent-[var(--primary)]"
                              checked={reason === r.code}
                              onChange={() => setReason(r.code)}
                            />
                            <span>
                              <span className="block text-sm font-semibold">{r.label}</span>
                              <span className="block text-xs text-muted-foreground">{r.hint}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div>
                      <StepTitle n={3} text="Wasilisha" />
                      <div className="mt-2 rounded-2xl border-2 border-rose-300/70 bg-rose-50/80 p-4">
                        <p className="flex items-center gap-2 text-sm font-bold text-rose-900">
                          <AlertTriangle className="h-4 w-4 shrink-0" /> Angalizo: malalamiko
                          huchunguzwa
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-rose-900">
                          Mfumo unachunguza rekodi yako — muda wa kuwasilisha, mahudhurio, majibu
                          uliyoweka na kile kitufe cha mtihani kiliona — kisha{" "}
                          <b>mhadhiri anathibitisha</b> kabla ya uamuzi. Ukibainika umedanganya
                          (mfano kusema umefanya mtihani ambao hukufanya, au kugeuza ukweli kuhusu
                          alama zako), unaweza <b>kufutiwa matokeo yako</b>. Lengo si kukuadhibu: ni
                          kulinda haki ya mtihani kwa kila mwanafunzi aliyefanya kwa uaminifu.
                        </p>
                        <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs font-semibold text-rose-950">
                          <input
                            type="checkbox"
                            className="mt-0.5 h-4 w-4 accent-rose-600"
                            checked={truthConfirmed}
                            onChange={(e) => setTruthConfirmed(e.target.checked)}
                          />
                          <span>
                            Nakubali kwamba taarifa nilizoweka ni za kweli, na nikibainika
                            nimezungumza uongo naweza kufutiwa matokeo yangu.
                          </span>
                        </label>
                      </div>
                      <Button
                        className="mt-3 w-full"
                        size="lg"
                        onClick={() => void file()}
                        disabled={
                          busy ||
                          !pickedExam ||
                          !reason ||
                          !truthConfirmed ||
                          (!!pickedWindow && !pickedWindow.open)
                        }
                      >
                        {busy ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <Send className="mr-2 h-4 w-4" />
                        )}
                        Wasilisha malalamiko
                      </Button>
                      {liveAppeal && (
                        <p className="mt-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
                          Una malalamiko yanayoendelea. Subiri jibu la mwalimu kabla ya kuwasilisha
                          jingine kwa mtihani huo.
                        </p>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </main>
    </div>
  );
}

function StatChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "amber" | "emerald" | "slate";
}) {
  const tones = {
    amber: "border-amber-400/40 bg-amber-50 text-amber-900",
    emerald: "border-emerald-400/40 bg-emerald-50 text-emerald-900",
    slate: "border-border bg-card text-foreground",
  } as const;
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm ${tones[tone]}`}
    >
      <span className="text-base font-black leading-none tabular-nums">{value}</span>
      {label}
    </span>
  );
}

function Countdown({ window }: { window: AppealWindow }) {
  const cells = [
    { label: "Siku", value: window.days },
    { label: "Saa", value: window.hours },
    { label: "Dakika", value: window.minutes },
    { label: "Sekunde", value: window.seconds },
  ];
  return (
    <div className="flex gap-1.5">
      {cells.map((c) => (
        <div
          key={c.label}
          className="flex-1 rounded-xl border border-amber-300/60 bg-background px-1.5 py-1.5 text-center shadow-sm"
        >
          <div className="font-mono text-xl font-black leading-none tabular-nums text-amber-950">
            {String(c.value).padStart(2, "0")}
          </div>
          <div className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900/70">
            {c.label}
          </div>
        </div>
      ))}
    </div>
  );
}

function StepTitle({ n, text }: { n: number; text: string }) {
  return (
    <p className="flex items-center gap-2 text-sm font-bold">
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-[11px] font-black text-primary">
        {n}
      </span>
      {text}
    </p>
  );
}
