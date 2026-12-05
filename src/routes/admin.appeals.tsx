import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { confirmAction } from "@/lib/alerts";
import { getDbStatus } from "@/lib/dbStatus";
import { announceAppealsSeen } from "@/lib/appealNotifications";
import { appealCounts, initials, latestThreadMessage, timeAgo } from "@/lib/appealView";
import {
  STATUS_LABELS,
  markSeen,
  postAppealMessage,
  reasonLabel,
  setAppealStatus,
  setExamResultsPublished,
  unseenCount,
  type AppealMessage,
  type AppealRow,
  type AppealStatus,
  type AppealFinding,
} from "@/lib/appeals";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Inbox,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldQuestion,
  XCircle,
} from "lucide-react";

export const Route = createFileRoute("/admin/appeals")({
  component: Page,
});

type StudentInfo = { reg_no: string; full_name: string; phone: string | null };
type ExamInfo = {
  id: string;
  title: string;
  test_number: number | null;
  results_published: boolean;
};

const STATUS_TABS: { value: "all" | AppealStatus; label: string }[] = [
  { value: "all", label: "Zote" },
  { value: "open", label: "Inasubiri" },
  { value: "in_review", label: "Inakaguliwa" },
  { value: "resolved", label: "Imetatuliwa" },
  { value: "rejected", label: "Imekataliwa" },
];

function stamp(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("sw-TZ", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Page() {
  const [appeals, setAppeals] = useState<AppealRow[]>([]);
  const [messages, setMessages] = useState<AppealMessage[]>([]);
  const [students, setStudents] = useState<Record<string, StudentInfo>>({});
  const [exams, setExams] = useState<Record<string, ExamInfo>>({});
  const [loading, setLoading] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [tab, setTab] = useState<"all" | AppealStatus>("open");
  const [selected, setSelected] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    if (getDbStatus() === "down") {
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data, error } = await (supabase as any)
      .from("appeals")
      .select(
        "id, reg_no, student_id, exam_id, reason, status, finding, admin_note, admin_seen_at, student_seen_at, created_at, updated_at",
      )
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) {
      setLoading(false);
      if (error.code === "42P01" || error.code === "PGRST205") {
        setSchemaMissing(true);
        toast.error("Jedwali la malalamiko halipo. Endesha migration ya appeals kwanza.");
        return;
      }
      setSchemaMissing(false);
      toast.error(error.message);
      return;
    }
    const rows = (data || []) as AppealRow[];
    setAppeals(rows);

    if (rows.length > 0) {
      const [{ data: msgs }, { data: stds }, { data: exs }] = await Promise.all([
        (supabase as any)
          .from("appeal_messages")
          .select("id, appeal_id, author, body, created_at")
          .in(
            "appeal_id",
            rows.map((r) => r.id),
          )
          .order("created_at"),
        supabase
          .from("students")
          .select("reg_no, full_name, phone")
          .in("reg_no", Array.from(new Set(rows.map((r) => r.reg_no)))),
        supabase
          .from("exams")
          .select("id, title, test_number, results_published")
          .in("id", Array.from(new Set(rows.map((r) => r.exam_id)))),
      ]);
      setMessages((msgs || []) as AppealMessage[]);
      const sm: Record<string, StudentInfo> = {};
      ((stds || []) as StudentInfo[]).forEach((s) => {
        sm[s.reg_no] = s;
      });
      setStudents(sm);
      const em: Record<string, ExamInfo> = {};
      ((exs || []) as ExamInfo[]).forEach((e) => {
        em[e.id] = e;
      });
      setExams(em);
      setSelected((prev) => prev ?? rows[0]?.id ?? null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(
    () => (tab === "all" ? appeals : appeals.filter((a) => a.status === tab)),
    [appeals, tab],
  );

  // A filter that no longer contains the open appeal must not leave it on screen:
  // the list would say "nothing here" while the panel showed a resolved thread.
  useEffect(() => {
    if (!selected) return;
    if (filtered.some((a) => a.id === selected)) return;
    setSelected(filtered[0]?.id ?? null);
  }, [filtered, selected]);

  const current = appeals.find((a) => a.id === selected) || null;
  const currentExam = current ? exams[current.exam_id] : undefined;

  const toggleResults = async () => {
    if (!current || !currentExam) return;
    const publish = !currentExam.results_published;
    if (
      publish &&
      !(await confirmAction(
        "Tangaza matokeo ya mtihani huu?",
        `${currentExam.title} — wanafunzi wote wataanza kuona alama zao.`,
        "Ndiyo, tangaza",
      ))
    )
      return;
    const res = await setExamResultsPublished(current.exam_id, publish);
    if (!res.ok) return toast.error(res.message || "Imeshindikana.");
    setExams((prev) => ({
      ...prev,
      [current.exam_id]: { ...currentExam, results_published: publish },
    }));
    toast.success(publish ? "Matokeo yametangazwa." : "Matokeo yamefichwa.");
  };

  const thread = useMemo(
    () => messages.filter((m) => m.appeal_id === selected),
    [messages, selected],
  );

  useEffect(() => {
    if (!current) return;
    setNote(current.admin_note || "");
    if (unseenCount(current, messages, "admin") > 0) {
      void markSeen(current.id, "admin").then(announceAppealsSeen);
    }
  }, [current, messages]);

  const send = async () => {
    if (!current || !reply.trim()) return;
    setSending(true);
    const res = await postAppealMessage(current.id, "admin", reply);
    setSending(false);
    if (!res.ok) return toast.error(res.message || "Imeshindikana kutuma");
    setReply("");
    await load();
  };

  const decide = async (status: AppealStatus) => {
    if (!current) return;
    const res = await setAppealStatus(current.id, status, note);
    if (!res.ok) return toast.error(res.message || "Imeshindikana");
    toast.success(`Malalamiko: ${STATUS_LABELS[status]}`);
    await load();
  };

  const counts = appealCounts(appeals);
  const openCount = counts.open + counts.in_review;
  const finding = (current?.finding || {}) as AppealFinding;
  const currentStudent = current ? students[current.reg_no] : undefined;
  const currentName = currentStudent?.full_name || current?.reg_no.replace(/\s+$/, "") || "";
  const currentThread = current ? messages.filter((m) => m.appeal_id === current.id) : [];

  const needle = q.trim().toLowerCase();
  const visible = filtered.filter((a) => {
    if (!needle) return true;
    const name = (students[a.reg_no]?.full_name || "").toLowerCase();
    const exam = (exams[a.exam_id]?.title || "").toLowerCase();
    return (
      name.includes(needle) ||
      a.reg_no.toLowerCase().includes(needle) ||
      exam.includes(needle) ||
      reasonLabel(a.reason).toLowerCase().includes(needle)
    );
  });

  return (
    <div className="space-y-5 p-4 md:p-6">
      <section className="relative overflow-hidden rounded-3xl border-2 border-primary/20 bg-gradient-to-br from-primary/12 via-card to-secondary/15 p-6 shadow-lg">
        <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-primary/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-rose-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
              <ShieldQuestion className="h-3 w-3" /> Malalamiko
            </span>
            <h1 className="mt-3 text-2xl font-black tracking-tight md:text-3xl">
              Malalamiko ya Mitihani
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Mwanafunzi anayedai alifanya mtihani lakini alama hazionekani. Mfumo unalinganisha na
              rekodi yake, nawe unajibu hapa.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 md:shrink-0">
            <Kpi label="Zinaendelea" value={openCount} tone="amber" />
            <Kpi label="Zimetatuliwa" value={counts.resolved} tone="emerald" />
            <Kpi label="Jumla" value={counts.total} tone="slate" />
            <Button
              variant="outline"
              size="sm"
              className="h-9 rounded-xl bg-card"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Tafuta jina, reg au mtihani…"
                className="h-10 rounded-xl pl-9"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {STATUS_TABS.map((t) => {
              const n = t.value === "all" ? counts.total : (counts[t.value as AppealStatus] ?? 0);
              const on = tab === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTab(t.value)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                    on
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  }`}
                >
                  {t.label}
                  <span
                    className={`rounded-full px-1.5 text-[10px] font-black tabular-nums ${
                      on ? "bg-primary-foreground/20" : "bg-muted"
                    }`}
                  >
                    {n}
                  </span>
                </button>
              );
            })}
          </div>

          <Card className="overflow-hidden">
            <CardContent className="max-h-[70vh] space-y-2 overflow-y-auto p-2">
              {loading && appeals.length === 0 && (
                <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Inapakia…
                </p>
              )}
              {schemaMissing && (
                <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
                  Jedwali la malalamiko halipo kwenye database. Endesha
                  <span className="font-mono">
                    {" "}
                    supabase/migrations/20261204120000_appeals.sql
                  </span>{" "}
                  kwenye Supabase SQL editor, kisha bonyeza Refresh.
                </p>
              )}
              {!loading && !schemaMissing && visible.length === 0 && (
                <div className="p-8 text-center">
                  <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-muted">
                    <Inbox className="h-5 w-5 text-muted-foreground" />
                  </span>
                  <p className="mt-3 text-sm font-semibold">Hakuna malalamiko hapa.</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Badilisha kichujio au tafuta jina lingine.
                  </p>
                </div>
              )}
              {visible.map((a) => {
                const unread = unseenCount(a, messages, "admin");
                const on = selected === a.id;
                const name = students[a.reg_no]?.full_name || a.reg_no.replace(/\s+$/, "");
                const last = latestThreadMessage(messages, a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelected(a.id)}
                    className={`flex w-full gap-3 rounded-2xl border p-3 text-left transition ${
                      on
                        ? "border-primary bg-primary/5 shadow-sm"
                        : "border-border/60 bg-card hover:border-primary/40 hover:bg-muted/40"
                    }`}
                  >
                    <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-xs font-black text-primary">
                      {initials(name)}
                      <span
                        className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-card ${DOT[a.status]}`}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{name}</span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {timeAgo(a.updated_at)}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {exams[a.exam_id]?.title || "Mtihani"}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_CHIP[a.status]}`}
                        >
                          {STATUS_LABELS[a.status]}
                        </span>
                        {unread > 0 && (
                          <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            {unread} mpya
                          </span>
                        )}
                        {last && (
                          <span className="truncate text-[10px] text-muted-foreground">
                            {last.author === "admin" ? "Wewe: " : ""}
                            {last.body}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </CardContent>
          </Card>
        </div>

        <Card className="overflow-hidden">
          {!current && (
            <CardContent className="p-12 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10">
                <MessageSquare className="h-5 w-5 text-primary" />
              </span>
              <p className="mt-3 text-sm font-semibold">Chagua malalamiko upande wa kushoto</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Utaona rekodi ya mwanafunzi, majibu yake na uamuzi.
              </p>
            </CardContent>
          )}
          {current && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 bg-muted/25 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-emerald-600 text-sm font-black text-white shadow">
                    {initials(currentName)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-base font-bold">{currentName}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {current.reg_no.replace(/\s+$/, "")}
                      {currentStudent?.phone ? ` · ${currentStudent.phone}` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${STATUS_STYLE[current.status]}`}
                  >
                    {STATUS_LABELS[current.status]}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {timeAgo(current.created_at)}
                  </span>
                </div>
              </div>

              <div className="space-y-4 p-4">
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/40 px-3 py-2">
                  <FileText className="h-4 w-4 shrink-0 text-primary" />
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                    {exams[current.exam_id]?.title || "Mtihani"}
                  </p>
                  <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                    {reasonLabel(current.reason)}
                  </span>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Mfumo umelinganisha
                    </p>
                    <p className="mt-1 flex items-start gap-2 text-sm font-semibold">
                      {finding.hasSubmission ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      )}
                      {finding.headline || "Hakuna taarifa"}
                    </p>
                    {finding.detail && (
                      <p className="mt-1 text-xs text-muted-foreground">{finding.detail}</p>
                    )}
                    {finding.late && (
                      <p className="mt-2 rounded-lg bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">
                        Imewasilishwa baada ya muda wa kumaliza.
                      </p>
                    )}
                    <p className="mt-2 text-[10px] text-muted-foreground">
                      Picha ya wakati mwanafunzi alipowasilisha · {stamp(current.created_at)}
                    </p>
                  </div>

                  <div
                    className={`rounded-2xl border p-3 ${
                      currentExam?.results_published
                        ? "border-emerald-400/40 bg-emerald-50/60"
                        : "border-amber-400/40 bg-amber-50/70"
                    }`}
                  >
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Matokeo kwa wanafunzi
                    </p>
                    <p className="mt-1 flex items-start gap-2 text-sm font-semibold">
                      {currentExam?.results_published ? (
                        <Eye className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      )}
                      {currentExam?.results_published
                        ? "Yametangazwa — mwanafunzi anaona alama zake"
                        : "Yamefichwa — mwanafunzi haoni alama hadi utangaze"}
                    </p>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      Bendera ile ile ya ukurasa wa Matokeo.
                    </p>
                    <Button
                      size="sm"
                      variant={currentExam?.results_published ? "outline" : "default"}
                      className="mt-2 w-full"
                      onClick={() => void toggleResults()}
                      disabled={!currentExam}
                    >
                      {currentExam?.results_published ? "Ficha matokeo" : "Tangaza matokeo"}
                    </Button>
                  </div>
                </div>

                <div>
                  <p className="mb-2 flex items-center gap-2 text-sm font-bold">
                    <MessageSquare className="h-4 w-4 text-primary" /> Mazungumzo
                  </p>
                  <div className="max-h-72 space-y-2 overflow-y-auto rounded-2xl bg-muted/40 p-3">
                    <div className="rounded-2xl rounded-tl-sm bg-card p-3 text-sm shadow-sm">
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Sababu aliyoweka mwanafunzi
                      </p>
                      <p>{reasonLabel(current.reason)}</p>
                    </div>
                    {currentThread.length === 0 && (
                      <p className="py-2 text-center text-xs text-muted-foreground">
                        Bado hakuna ujumbe.
                      </p>
                    )}
                    {currentThread.map((m) => (
                      <div
                        key={m.id}
                        className={`max-w-[85%] rounded-2xl p-3 text-sm shadow-sm ${
                          m.author === "admin"
                            ? "ml-auto rounded-br-sm bg-primary text-primary-foreground"
                            : "rounded-bl-sm bg-card"
                        }`}
                      >
                        <p className="mb-1 text-[10px] font-bold uppercase tracking-wider opacity-70">
                          {m.author === "admin" ? "Wewe" : "Mwanafunzi"}
                        </p>
                        <p className="whitespace-pre-wrap">{m.body}</p>
                        <p className="mt-1 text-[10px] opacity-60">{stamp(m.created_at)}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex items-end gap-2">
                    <Textarea
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      placeholder="Jibu mwanafunzi… (anaona hapa na kwenye Malalamiko)"
                      rows={2}
                      className="rounded-2xl"
                    />
                    <Button
                      className="h-11 w-11 shrink-0 rounded-2xl p-0"
                      onClick={() => void send()}
                      disabled={sending || !reply.trim()}
                      aria-label="Tuma"
                    >
                      <Send className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="rounded-2xl border border-border/70 bg-card p-3">
                  <p className="text-sm font-bold">Uamuzi</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Maelezo yanaonekana kwa mwanafunzi kwenye ukurasa wa Malalamiko.
                  </p>
                  <Textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Maelezo ya uamuzi…"
                    rows={2}
                    className="mt-2 rounded-xl"
                  />
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void decide("in_review")}
                      disabled={current.status === "in_review"}
                    >
                      <ShieldQuestion className="mr-1 h-4 w-4" /> Inakaguliwa
                    </Button>
                    <Button
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700"
                      onClick={() => void decide("resolved")}
                      disabled={current.status === "resolved"}
                    >
                      <CheckCircle2 className="mr-1 h-4 w-4" /> Imetatuliwa
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => void decide("rejected")}
                      disabled={current.status === "rejected"}
                    >
                      <XCircle className="mr-1 h-4 w-4" /> Imekataliwa
                    </Button>
                  </div>
                  <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-rose-50 p-2 text-[11px] leading-relaxed text-rose-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      Mfumo unawasilisha rekodi (muda, mahudhurio, majibu) na wewe ndiye
                      unayethibitisha. Mwanafunzi ameambiwa kwamba uongo unaweza kumfutia matokeo.
                      Ukibaini uongo, kataa malalamiko na futa matokeo yake kwenye ukurasa wa
                      Mwanafunzi.
                    </span>
                  </p>
                  <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Clock className="h-3 w-3" /> Mwisho kubadilishwa {stamp(current.updated_at)}
                  </p>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

const DOT: Record<AppealStatus, string> = {
  open: "bg-amber-400",
  in_review: "bg-sky-400",
  resolved: "bg-emerald-500",
  rejected: "bg-rose-400",
};

const STATUS_CHIP: Record<AppealStatus, string> = {
  open: "bg-amber-100 text-amber-900",
  in_review: "bg-sky-100 text-sky-900",
  resolved: "bg-emerald-100 text-emerald-900",
  rejected: "bg-rose-100 text-rose-900",
};

const STATUS_STYLE: Record<AppealStatus, string> = {
  open: "border-amber-300/60 bg-amber-50 text-amber-900",
  in_review: "border-sky-300/60 bg-sky-50 text-sky-900",
  resolved: "border-emerald-300/60 bg-emerald-50 text-emerald-900",
  rejected: "border-rose-300/60 bg-rose-50 text-rose-900",
};

function Kpi({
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
