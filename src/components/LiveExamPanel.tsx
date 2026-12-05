import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { confirmAction } from "@/lib/alerts";
import { getDbStatus } from "@/lib/dbStatus";
import { forceSubmitSubmission, fetchFinishedStudents, loadLiveExams } from "@/lib/liveExamsApi";
import type { FinishedStudent } from "@/lib/liveExamsApi";
import type { LiveExam, LiveStudent } from "@/lib/liveExams";
import { toast } from "@/lib/toast";
import {
  Activity,
  CircleAlert,
  MapPin,
  MapPinOff,
  Radio,
  RefreshCw,
  Square,
  Users,
  UserMinus,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
} from "lucide-react";

/** How often the panel refreshes. A teacher watching a class needs seconds, not minutes. */
const REFRESH_MS = 15000;

export function LiveExamPanel() {
  const [exams, setExams] = useState<LiveExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const lastAttempt = useRef(0);

  const load = useCallback(async () => {
    // A query against a database that is not answering costs a 12-second timeout
    // plus a retry, so a 15-second poll would stack the next attempt on top of the
    // last one. While the database is down the panel probes once a minute instead,
    // which is also how it notices the outage ending.
    if (getDbStatus() === "down" && Date.now() - lastAttempt.current < 60_000) return;
    lastAttempt.current = Date.now();
    try {
      setExams(await loadLiveExams());
    } catch {
      // A failed poll must not clear the panel; the next tick will retry.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    timer.current = setInterval(() => void load(), REFRESH_MS);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [autoRefresh, load]);

  const totals = useMemo(() => {
    const live = exams.reduce((n, e) => n + e.live.length, 0);
    const stale = exams.reduce((n, e) => n + e.staleCount, 0);
    const abandoned = exams.reduce((n, e) => n + e.abandonedCount, 0);
    const done = exams.reduce((n, e) => n + e.submittedCount, 0);
    return { live, stale, abandoned, done };
  }, [exams]);

  const remove = async (student: LiveStudent) => {
    if (
      !(await confirmAction(
        `Katoa ${student.fullName || student.regNo}?`,
        "Mtihani wake utafungwa mara moja. Alama hazitabadilika — unaweza kumfanyia alama baadaye kama kawaida.",
        "Ndiyo, katoa",
      ))
    )
      return;
    setRemoving(student.submissionId);
    const ok = await forceSubmitSubmission(student.submissionId);
    setRemoving(null);
    if (ok) {
      toast.success(`${student.fullName || student.regNo} ametolewa kwenye mtihani`);
      await load();
    } else {
      toast.error("Imeshindikana kumtoa");
    }
  };

  return (
    <Card className="overflow-hidden border-primary/25">
      <CardHeader className="border-b border-primary/15 bg-gradient-to-r from-primary/10 via-transparent to-secondary/10 pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-70" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
          </span>
          <Radio className="h-4 w-4 text-primary" />
          Live Test — Wanafunzi Wanaofanya Sasa
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Badge variant={totals.live > 0 ? "default" : "secondary"} className="tabular-nums">
              {totals.live} wanaandika sasa
            </Badge>
            {totals.abandoned > 0 && (
              <Badge
                variant="outline"
                className="tabular-nums border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              >
                {totals.abandoned} hawajamaliza
              </Badge>
            )}
            {totals.stale > 0 && (
              <Badge variant="destructive" className="tabular-nums">
                {totals.stale} kimya
              </Badge>
            )}
          </span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Inasasishwa kila sekunde 15. "Wanaandika sasa" ni wale ambao kivinjari chao kilituma
          ishara ndani ya dakika 10. "Hawajamaliza" ni wale waliofungua mtihani wakaondoka bila
          kutuma — hawapo tena darasani. "Kimya" ni aliye darasani lakini hajaandika kwa sekunde 90.
        </p>
      </CardHeader>

      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void load()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" /> Sasisha
          </Button>
          <Button
            size="sm"
            variant={autoRefresh ? "default" : "outline"}
            onClick={() => setAutoRefresh((v) => !v)}
          >
            <Activity className="mr-1 h-3.5 w-3.5" />
            {autoRefresh ? "Inasasisha yenyewe" : "Imesimama"}
          </Button>
          <span className="text-xs text-muted-foreground">
            {totals.done} wamewasilisha kati ya mitihani inayoonekana
          </span>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Inapakia…</p>
        ) : exams.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 py-8 text-center">
            <Users className="mx-auto h-7 w-7 text-muted-foreground/60" />
            <p className="mt-2 text-sm text-muted-foreground">
              Hakuna mwanafunzi anayefanya mtihani kwa sasa.
            </p>
          </div>
        ) : (
          exams.map((exam) => (
            <ExamLiveCard key={exam.examId} exam={exam} onRemove={remove} removing={removing} />
          ))
        )}
      </CardContent>
    </Card>
  );
}

function ExamLiveCard({
  exam,
  onRemove,
  removing,
}: {
  exam: LiveExam;
  onRemove: (s: LiveStudent) => void;
  removing: string | null;
}) {
  const pct =
    exam.startedCount + exam.submittedCount > 0
      ? Math.round((exam.submittedCount / (exam.startedCount + exam.submittedCount)) * 100)
      : 0;

  // The finished roll. Loaded the first time the teacher opens it, then kept for the
  // life of the card: the live poll below does not touch it, so a paper handed in
  // stays on the list instead of vanishing from the panel.
  const [showFinished, setShowFinished] = useState(false);
  const [showAbandoned, setShowAbandoned] = useState(false);
  const [finished, setFinished] = useState<FinishedStudent[] | null>(null);
  const [loadingFinished, setLoadingFinished] = useState(false);

  const toggleFinished = async () => {
    const next = !showFinished;
    setShowFinished(next);
    if (!next || finished !== null) return;
    setLoadingFinished(true);
    try {
      setFinished(await fetchFinishedStudents(exam.examId));
    } catch {
      setFinished([]);
    } finally {
      setLoadingFinished(false);
    }
  };

  return (
    <div className="rounded-xl border border-border/70 bg-card/60">
      <div className="border-b border-border/60 px-3 py-2.5">
        <div className="flex items-start gap-2">
          <span className="min-w-0 flex-1 text-sm font-semibold" title={exam.title}>
            {exam.title}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{pct}%</span>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="tabular-nums">
            {exam.live.length} wanaandika
          </Badge>
          {exam.abandonedCount > 0 && (
            <Badge
              variant="outline"
              className="tabular-nums border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
            >
              {exam.abandonedCount} hawajamaliza
            </Badge>
          )}
          <Badge variant="secondary" className="tabular-nums">
            {exam.submittedCount} wamemaliza
          </Badge>
          {exam.outsideCount > 0 && (
            <Badge variant="destructive" className="tabular-nums">
              {exam.outsideCount} nje ya eneo
            </Badge>
          )}
        </div>
      </div>
      <Progress value={pct} className="h-1 rounded-none" />

      {exam.live.length === 0 ? (
        <p className="px-3 py-4 text-xs text-muted-foreground">
          {exam.closed
            ? "Mtihani umefungwa — hakuna anayeweza kuandika sasa."
            : exam.abandonedCount > 0
              ? `Hakuna anayefanya sasa. ${exam.abandonedCount} waliacha bila kumaliza.`
              : exam.submittedCount > 0
                ? "Wote wamemaliza."
                : "Hakuna anayefanya sasa."}
        </p>
      ) : (
        <ul className="divide-y divide-border/50">
          {exam.live.map((s) => (
            <li key={s.submissionId} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-bold text-primary">
                {initials(s.fullName)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium">{s.fullName || s.regNo}</span>
                  {s.idleSeconds > 90 && (
                    <span title={`Kimya kwa sekunde ${s.idleSeconds}`}>
                      <CircleAlert className="h-3.5 w-3.5 shrink-0 text-destructive" />
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                  <span className="font-mono">{s.regNo}</span>
                  <span>• ameanza {new Date(s.startedAt).toLocaleTimeString("sw-TZ")}</span>
                  {s.liveDistanceM != null ? (
                    <span
                      className={`inline-flex items-center gap-0.5 ${
                        s.outsideArea ? "font-semibold text-destructive" : ""
                      }`}
                    >
                      •{" "}
                      {s.outsideArea ? (
                        <MapPinOff className="h-3 w-3" />
                      ) : (
                        <MapPin className="h-3 w-3" />
                      )}{" "}
                      {Math.round(s.liveDistanceM)} m
                      {s.outsideArea && exam.radiusM > 0 ? ` (ndani ${exam.radiusM} m)` : ""}
                    </span>
                  ) : (
                    s.gpsDistanceM != null && (
                      <span className="inline-flex items-center gap-0.5">
                        • <MapPin className="h-3 w-3" /> {Math.round(s.gpsDistanceM)} m
                      </span>
                    )
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {s.answeredCount === null
                    ? `—/${s.questionCount}`
                    : `${s.answeredCount}/${s.questionCount}`}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-destructive hover:bg-destructive/10"
                  disabled={removing === s.submissionId}
                  onClick={() => onRemove(s)}
                >
                  <Square className="mr-1 h-3 w-3" />
                  {removing === s.submissionId ? "Inatoa…" : "Katoa"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {exam.abandonedCount > 0 && (
        <div className="border-t border-border/60">
          <button
            type="button"
            onClick={() => setShowAbandoned((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold text-amber-700 transition hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200"
          >
            <span className="inline-flex items-center gap-1.5">
              <UserMinus className="h-3.5 w-3.5" /> Hawajamaliza ({exam.abandonedCount})
            </span>
            {showAbandoned ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
          {showAbandoned && (
            <ul className="max-h-72 divide-y divide-border/50 overflow-y-auto">
              {exam.abandoned.map((s) => (
                <li key={s.submissionId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                    <UserMinus className="h-3 w-3" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{s.fullName || s.regNo}</div>
                    <div className="text-[11px] text-muted-foreground">
                      <span className="font-mono">{s.regNo}</span> • ameacha {ago(s.idleSeconds)}
                      {s.answeredCount !== null && (
                        <>
                          {" "}
                          • {s.answeredCount}/{s.questionCount} majibu
                        </>
                      )}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-destructive hover:bg-destructive/10"
                    disabled={removing === s.submissionId}
                    onClick={() => onRemove(s)}
                  >
                    <Square className="mr-1 h-3 w-3" />
                    {removing === s.submissionId ? "Inatoa…" : "Katoa"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="border-t border-border/60">
        <button
          type="button"
          onClick={toggleFinished}
          className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:text-foreground"
        >
          <span className="inline-flex items-center gap-1.5">
            <ClipboardCheck className="h-3.5 w-3.5" /> Waliofanya ({exam.submittedCount})
          </span>
          {showFinished ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
        {showFinished &&
          (loadingFinished ? (
            <p className="px-3 pb-3 text-xs text-muted-foreground">Inapakia…</p>
          ) : finished && finished.length > 0 ? (
            <ul className="max-h-72 divide-y divide-border/50 overflow-y-auto">
              {finished.map((f) => (
                <li key={f.submissionId} className="flex items-center gap-2 px-3 py-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    <Check className="h-3 w-3" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{f.fullName || f.regNo}</div>
                    <div className="text-[11px] text-muted-foreground">
                      <span className="font-mono">{f.regNo}</span> • amemaliza{" "}
                      {new Date(f.submittedAt).toLocaleTimeString("sw-TZ")}
                    </div>
                  </div>
                  {f.score != null && (
                    <span className="shrink-0 text-xs font-bold tabular-nums">
                      {Number(f.score).toFixed(1)}
                      <span className="text-muted-foreground">/{f.maxScore ?? "—"}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 pb-3 text-xs text-muted-foreground">Hakuna aliyemaliza bado.</p>
          ))}
      </div>
    </div>
  );
}

/** "dakika 12 zilizopita" — how long a paper has been silent. */
function ago(seconds: number): string {
  if (seconds < 120) return `sekunde ${Math.max(0, Math.round(seconds))} zilizopita`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `dakika ${minutes} zilizopita`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `saa ${hours} zilizopita`;
  return `siku ${Math.round(hours / 24)} zilizopita`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
