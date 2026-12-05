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
  APPEAL_REASONS,
  STATUS_LABELS,
  isOpenStatus,
  loadStudentAppeals,
  markSeen,
  postAppealMessage,
  reasonLabel,
  submitAppeal,
  type AppealMessage,
  type AppealRow,
  type AppealStatus,
} from "@/lib/appeals";
import { formatAcademicSummary } from "@/lib/academicTargeting";
import { announceAppealsSeen } from "@/lib/appealNotifications";
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  MessageSquare,
  Send,
  ShieldQuestion,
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
  const [draft, setDraft] = useState<Record<string, string>>({});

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
            .select("id, title, test_number, created_at, end_time, published, results_published")
            .eq("published", true)
            // A student may only complain about marks they are allowed to see.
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
        // A deep link may point at a paper that is no longer published; drop the
        // preselect rather than submit against an exam the student cannot see.
        if (examParam && !list.some((e) => e.id === examParam)) {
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

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <section className="mb-6 overflow-hidden rounded-3xl border border-primary/20 bg-gradient-to-br from-primary/10 via-background to-emerald-50/60 p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow">
              <ShieldQuestion className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight">Malalamiko ya Mtihani</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Ulifanya mtihani lakini alama hazionekani, au zinaonekana si sahihi? Wasilisha
                malalamiko hapa. Mfumo unalinganisha na rekodi yako ya mtihani, na mwalimu anakujibu
                hapa hapa.
              </p>
            </div>
          </div>
        </section>

        {!student && (
          <Card className="border-2 border-primary/25">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Lock className="h-5 w-5" /> Thibitisha ni wewe
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="reg">Reg Namba</Label>
                  <Input
                    id="reg"
                    value={regInput}
                    onChange={(e) => setRegInput(e.target.value.toUpperCase())}
                    placeholder="MUM2025-04-14106"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void verify(regInput, phoneInput);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="phone">Namba ya simu</Label>
                  <Input
                    id="phone"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="0781 535 530"
                    inputMode="tel"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void verify(regInput, phoneInput);
                    }}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Namba ya simu ni ile uliyosajiliwa nayo. Ni ulinzi wa mazungumzo yako — mtu
                asiyekujua hawezi kufungua malalamiko yako.
              </p>
              <Button onClick={() => void verify(regInput, phoneInput)} disabled={busy}>
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Thibitisha
              </Button>
              {error && (
                <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {matches.length > 0 && !student && (
          <div className="mt-4">
            <StudentMatchesPicker
              matches={matches}
              onConfirm={(s) => {
                setMatches([]);
                setRegInput(s.reg_no);
                void verify(s.reg_no, phoneInput);
              }}
              onCancel={() => setMatches([])}
            />
          </div>
        )}

        {student && (
          <div className="space-y-6">
            <Card className="border-primary/20">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div className="flex items-center gap-3">
                  <BadgeCheck className="h-9 w-9 text-primary" />
                  <div>
                    <p className="font-bold leading-tight">{student.full_name}</p>
                    <p className="text-xs text-muted-foreground">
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
              </CardContent>
            </Card>

            {loading && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Inapakia…
              </p>
            )}

            {appeals.length > 0 && (
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-lg font-bold">
                  <MessageSquare className="h-5 w-5 text-primary" /> Malalamiko yako
                </h2>
                {appeals.map((a) => {
                  const StatusIcon = STATUS_ICON[a.status];
                  const thread = messages.filter((m) => m.appeal_id === a.id);
                  const isOpenCard = openId === a.id;
                  return (
                    <Card key={a.id} className={`border ${STATUS_STYLE[a.status]}`}>
                      <CardHeader className="pb-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <CardTitle className="text-base">
                              {examById[a.exam_id]?.title || "Mtihani"}
                            </CardTitle>
                            <p className="mt-1 text-xs opacity-80">{reasonLabel(a.reason)}</p>
                          </div>
                          <Badge variant="outline" className="gap-1 border-current/30 bg-white/60">
                            <StatusIcon className="h-3.5 w-3.5" /> {STATUS_LABELS[a.status]}
                          </Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <p className="text-xs opacity-70">Imeanzishwa {stamp(a.created_at)}</p>

                        {a.admin_note && (
                          <p className="rounded-xl bg-white/70 p-3 text-sm">
                            <span className="font-semibold">Uamuzi wa mwalimu: </span>
                            {a.admin_note}
                          </p>
                        )}

                        <Button
                          variant="ghost"
                          size="sm"
                          className="px-0 text-xs underline"
                          onClick={() => setOpenId(isOpenCard ? null : a.id)}
                        >
                          {isOpenCard ? "Ficha mazungumzo" : `Mazungumzo (${thread.length})`}
                        </Button>

                        {isOpenCard && (
                          <div className="space-y-3">
                            <div className="max-h-80 space-y-2 overflow-y-auto rounded-xl bg-white/60 p-3">
                              <div className="rounded-xl bg-white p-3 text-sm shadow-sm">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                  Sababu uliyoweka
                                </p>
                                <p>{reasonLabel(a.reason)}</p>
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
                                      ? "ml-auto bg-primary text-primary-foreground"
                                      : "bg-white"
                                  }`}
                                >
                                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide opacity-70">
                                    {m.author === "student" ? "Wewe" : "Mwalimu"}
                                  </p>
                                  <p className="whitespace-pre-wrap">{m.body}</p>
                                  <p className="mt-1 text-[10px] opacity-60">
                                    {stamp(m.created_at)}
                                  </p>
                                </div>
                              ))}
                            </div>
                            <div className="flex items-end gap-2">
                              <Textarea
                                value={draft[a.id] || ""}
                                onChange={(e) =>
                                  setDraft((d) => ({ ...d, [a.id]: e.target.value }))
                                }
                                placeholder="Andika ujumbe kwa mwalimu…"
                                rows={2}
                              />
                              <Button
                                onClick={() => void send(a.id)}
                                disabled={sending || !(draft[a.id] || "").trim()}
                              >
                                <Send className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
              </section>
            )}

            <section>
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Wasilisha malalamiko mapya</CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div>
                    <Label className="mb-2 block">1. Chagua mtihani</Label>
                    <div className="max-h-64 space-y-2 overflow-y-auto rounded-xl border border-border/60 p-2">
                      {exams.length === 0 && (
                        <p className="p-3 text-sm text-muted-foreground">
                          Hakuna mitihani iliyotangazwa bado.
                        </p>
                      )}
                      {exams.map((e) => {
                        const sub = subs[e.id];
                        const hasLive = openAppealExamIds.has(e.id);
                        return (
                          <button
                            key={e.id}
                            type="button"
                            disabled={hasLive}
                            onClick={() => setPickedExam(e.id)}
                            className={`w-full rounded-xl border p-3 text-left transition ${
                              pickedExam === e.id
                                ? "border-primary bg-primary/5"
                                : "border-border/60 hover:bg-muted/40"
                            } ${hasLive ? "opacity-50" : ""}`}
                          >
                            <p className="text-sm font-semibold">{examName(e)}</p>
                            <p className="text-xs text-muted-foreground">
                              {sub
                                ? sub.score === null
                                  ? "Uliweka jibu · halijahakikiwa"
                                  : e.results_published
                                    ? `Alama zako: ${sub.score}/${sub.max_score ?? "?"}`
                                    : "Matokeo bado hayajatangazwa"
                                : "Hakuna rekodi yako ya mtihani huu"}
                              {hasLive ? " · Una malalamiko yanayoendelea" : ""}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <Label className="mb-2 block">2. Chagua sababu moja</Label>
                    <div className="space-y-2">
                      {APPEAL_REASONS.map((r) => (
                        <label
                          key={r.code}
                          className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                            reason === r.code
                              ? "border-primary bg-primary/5"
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
                    <p className="mt-2 text-xs text-muted-foreground">
                      Sababu moja tu inaruhusiwa kwa kila malalamiko.
                    </p>
                  </div>

                  <Button
                    className="w-full"
                    onClick={() => void file()}
                    disabled={busy || !pickedExam || !reason}
                  >
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Wasilisha malalamiko
                  </Button>

                  {liveAppeal && (
                    <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
                      Una malalamiko yanayoendelea. Subiri jibu la mwalimu kabla ya kuwasilisha
                      jingine kwa mtihani huo.
                    </p>
                  )}
                </CardContent>
              </Card>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
