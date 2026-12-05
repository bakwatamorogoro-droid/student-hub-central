import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { confirmAction } from "@/lib/alerts";
import { getDbStatus } from "@/lib/dbStatus";
import { announceAppealsSeen } from "@/lib/appealNotifications";
import {
  STATUS_LABELS,
  isOpenStatus,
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
  CheckCircle2,
  Clock,
  Inbox,
  Loader2,
  MessageSquare,
  RefreshCw,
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

  const openCount = appeals.filter((a) => isOpenStatus(a.status)).length;
  const finding = (current?.finding || {}) as AppealFinding;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Malalamiko ya Mitihani</h1>
          <p className="text-sm text-muted-foreground">
            Mwanafunzi anayedai alifanya mtihani lakini alama hazionekani. Mfumo unalinganisha na
            rekodi yake, nawe unajibu hapa.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="gap-1">
            <Inbox className="h-3.5 w-3.5" /> {openCount} zinaendelea
          </Badge>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {STATUS_TABS.map((t) => (
          <Button
            key={t.value}
            size="sm"
            variant={tab === t.value ? "default" : "outline"}
            onClick={() => setTab(t.value)}
          >
            {t.label}
          </Button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Orodha</CardTitle>
          </CardHeader>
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
            {!loading && !schemaMissing && filtered.length === 0 && (
              <p className="p-3 text-sm text-muted-foreground">
                Hakuna malalamiko kwenye kichujio hiki.
              </p>
            )}
            {filtered.map((a) => {
              const unread = unseenCount(a, messages, "admin");
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelected(a.id)}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    selected === a.id
                      ? "border-primary bg-primary/5"
                      : "border-border/60 hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate text-sm font-semibold">
                      {students[a.reg_no]?.full_name || a.reg_no.replace(/\s+$/, "")}
                    </p>
                    {unread > 0 && (
                      <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">
                        {unread}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {exams[a.exam_id]?.title || "Mtihani"} · {reasonLabel(a.reason)}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{stamp(a.created_at)}</p>
                </button>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-4 p-4">
            {!current && (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Chagua malalamiko upande wa kushoto.
              </p>
            )}
            {current && (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-bold">
                      {students[current.reg_no]?.full_name || "Mwanafunzi"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {current.reg_no.replace(/\s+$/, "")}
                      {students[current.reg_no]?.phone
                        ? ` · ${students[current.reg_no]?.phone}`
                        : ""}
                    </p>
                    <p className="mt-1 text-sm">
                      <span className="font-semibold">
                        {exams[current.exam_id]?.title || "Mtihani"}
                      </span>
                      {" · "}
                      {reasonLabel(current.reason)}
                    </p>
                  </div>
                  <Badge variant="outline">{STATUS_LABELS[current.status]}</Badge>
                </div>

                <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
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
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    Ilirekodiwa {stamp(current.created_at)} — ni picha ya wakati mwanafunzi
                    alipowasilisha.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-50/70 px-3 py-2">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Matokeo kwa wanafunzi
                    </p>
                    <p className="text-sm font-semibold">
                      {currentExam?.results_published
                        ? "Yametangazwa — mwanafunzi anaona alama zake"
                        : "Yamefichwa — mwanafunzi haoni alama hadi utangaze"}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={currentExam?.results_published ? "outline" : "default"}
                    onClick={() => void toggleResults()}
                    disabled={!currentExam}
                  >
                    {currentExam?.results_published ? "Ficha matokeo" : "Tangaza matokeo"}
                  </Button>
                </div>

                <div>
                  <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    <MessageSquare className="h-4 w-4 text-primary" /> Mazungumzo
                  </p>
                  <div className="max-h-72 space-y-2 overflow-y-auto rounded-xl bg-muted/40 p-3">
                    <div className="rounded-xl bg-white p-3 text-sm shadow-sm">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Sababu aliyoweka mwanafunzi
                      </p>
                      <p>{reasonLabel(current.reason)}</p>
                    </div>
                    {thread.length === 0 && (
                      <p className="py-2 text-center text-xs text-muted-foreground">
                        Bado hakuna ujumbe.
                      </p>
                    )}
                    {thread.map((m) => (
                      <div
                        key={m.id}
                        className={`max-w-[85%] rounded-2xl p-3 text-sm shadow-sm ${
                          m.author === "admin"
                            ? "ml-auto bg-primary text-primary-foreground"
                            : "bg-white"
                        }`}
                      >
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide opacity-70">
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
                      placeholder="Jibu mwanafunzi…"
                      rows={2}
                    />
                    <Button onClick={() => void send()} disabled={sending || !reply.trim()}>
                      <Send className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 rounded-xl border border-border/60 p-3">
                  <p className="text-sm font-semibold">Uamuzi</p>
                  <Textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Maelezo ya uamuzi (yanamwonekana mwanafunzi)…"
                    rows={2}
                  />
                  <div className="flex flex-wrap gap-2">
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
                  <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Clock className="h-3 w-3" /> Mwisho kubadilishwa {stamp(current.updated_at)}
                  </p>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
