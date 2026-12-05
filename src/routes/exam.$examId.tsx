import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { getDeviceId } from "@/lib/device-id";
import { gradeShortAnswer, explainAnswer } from "@/lib/grading.functions";
import { gradeLocally } from "@/lib/ai-grader";
import { withDeadline } from "@/lib/deadline";
import { buildReferenceAnswer } from "@/lib/referenceAnswer";
import { toast } from "@/lib/toast";
import SignatureCanvas from "react-signature-canvas";
import {
  Camera,
  MapPin,
  Mic,
  Clock,
  Eye,
  MonitorSmartphone,
  RefreshCw,
  Send,
  ShieldCheck,
  Loader2,
} from "lucide-react";
import { RichTextEditor } from "@/components/RichTextEditor";
import { StudentIdentityCard } from "@/components/StudentIdentityCard";
import { phoneDigitsForSearch } from "@/lib/studentLookup";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Users } from "lucide-react";
import { formatAcademicSummary } from "@/lib/academicTargeting";
import { areaMessage, formatDistance, type AreaVerdict } from "@/lib/geo";
import {
  advanceGate,
  gateStatusFromVerdict,
  INITIAL_GATE,
  judgeFence,
  resolveExamFence,
  verdictDistanceM,
  type ExamFence,
  type GateStatus,
  type LocationGate,
} from "@/lib/examFence";
import { ExamAnswerField } from "@/components/ExamAnswerField";
import { answerRatio, formatAnswerForPaper, isAutoGraded } from "@/lib/examQuestions";
import { retryRowsWithoutMissingColumns } from "@/lib/schema-retry";
import { retryTransient } from "@/lib/retryTransient";
import {
  assessGpsSamples,
  enterFullscreen,
  exitFullscreen,
  gpsFlagLabel,
  isFullscreen,
  isFullscreenSupported,
  judgeFrame,
  monitorCamera,
  onFullscreenChange,
  type CameraVerdict,
  type GpsSample,
} from "@/lib/proctoring";
import {
  faceVerdictLabel,
  isFaceDetectionSupported,
  monitorFaces,
  type FaceVerdict,
} from "@/lib/proctorFaces";
import { monitorAudio, talkingShare, type AudioVerdict } from "@/lib/proctorAudio";
import { storageGet, storageRemove, storageSet } from "@/lib/safe-storage";
import { HEARTBEAT_MS, touchSubmission, writeLiveLocation } from "@/lib/liveExamsApi";
import { DB_DOWN_MESSAGE, isDbDownMessage } from "@/lib/dbStatus";
import {
  earliestDeadline,
  formatEatFull,
  splitDeadline,
  type DeadlineParts,
} from "@/lib/examDeadline";
import { submitHold, type Hold } from "@/lib/submitHold";
import { ExamClock } from "@/components/ExamClock";
import { syncServerClock, useServerClock } from "@/lib/serverClock";
import { ExamDeadlineBar } from "@/components/ExamDeadlineBar";
import { ExamLocationLock, ExamLocationPill } from "@/components/ExamLocationLock";
import { ExamPresenceBar } from "@/components/ExamPresenceBar";
import {
  ExamStepper,
  ExamProgress,
  QuestionPalette,
  type ExamStep,
} from "@/components/ExamStepper";

export const Route = createFileRoute("/exam/$examId")({
  component: ExamPage,
  validateSearch: (s: Record<string, unknown>) => ({
    qid: typeof s.qid === "string" ? s.qid : undefined,
    mode: s.mode === "assignment" ? "assignment" : undefined,
  }),
});

/**
 * Whether a saved answer counts as an answer.
 *
 * Module level on purpose. It is read by the heartbeat effect, which runs even
 * while the start gate is on screen — and the gate returns before the body of
 * the component reaches its later declarations, so a `const` there is still in
 * its temporal dead zone when the effect fires.
 */
function isAnswered(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return true;
}

function ExamPage() {
  const { examId } = Route.useParams();
  const { qid: pickedQid, mode } = Route.useSearch();
  const isAssignment = mode === "assignment" && !!pickedQid;
  const nav = useNavigate();
  const grade = gradeShortAnswer;
  const [exam, setExam] = useState<any>(null);
  const [questions, setQuestions] = useState<any[]>([]);
  const [student, setStudent] = useState<any>(null);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [timeLeft, setTimeLeft] = useState<number>(0);
  // The two limits on a paper, kept apart because they answer different
  // questions. `durationLeft` is how long the student has been given;
  // `windowLeft` is when the exam shuts for everyone. The paper ends at whichever
  // comes first, but the student is shown both: "42 minutes of your hour left,
  // and the hall closes at 16:30" is a different instruction from "42 minutes".
  const [durationLeft, setDurationLeft] = useState<DeadlineParts | null>(null);
  const [windowLeft, setWindowLeft] = useState<DeadlineParts | null>(null);
  const [windowEndsAt, setWindowEndsAt] = useState<string | null>(null);
  // The absolute moment the student's own time runs out, so the panel can print
  // a date and a clock time rather than only a countdown. Fixed at start, so it
  // does not drift with the ticks.
  const [durationEndsAt, setDurationEndsAt] = useState<string | null>(null);
  const [gps, setGps] = useState<{ lat?: number; lng?: number }>({});
  const [area, setArea] = useState<{
    lat: number | null;
    lng: number | null;
    radiusM: number;
  } | null>(null);
  const [areaVerdict, setAreaVerdict] = useState<AreaVerdict | null>(null);
  // The fence this paper is judged against, resolved once the exam and the
  // school settings are both known. Null means "sat anywhere".
  const [fence, setFence] = useState<ExamFence | null>(null);
  // Live enforcement: whether the student is inside right now, and whether they
  // have been outside long enough for the paper to lock.
  const [gate, setGate] = useState<LocationGate>(INITIAL_GATE);
  const [rechecking, setRechecking] = useState(false);
  const [camOk, setCamOk] = useState(false);
  const [audioOk, setAudioOk] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [started, setStarted] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const sigRef = useRef<SignatureCanvas>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef<Date>(new Date());
  const containerRef = useRef<HTMLDivElement>(null);
  const autosaveKey = `exam_autosave_${examId}`;
  // The phone's clock cannot be trusted for "has the hall closed": it is set by
  // hand on a lot of them, and an hour out is enough to hide an open paper. The
  // offset comes from the server, and the deadline effect below converts the
  // window into device time so one basis is used throughout.
  const clockOffset = useServerClock();
  const [refreshing, setRefreshing] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  // The submit gate. `autoSubmitIn` is the visible countdown: null is idle, a
  // number is the seconds left before the paper goes on its own. It lives in
  // state rather than a bare `setTimeout` so the number on screen and the number
  // that fires the submit are the same one; a background tab throttles timers and
  // would otherwise let the label and the timer drift apart.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [autoSubmitIn, setAutoSubmitIn] = useState<number | null>(null);
  const gradingRef = useRef<ReturnType<typeof gradeAll> | null>(null);
  const pendingTimeUpSubmit = useRef(false);
  // Two separate agreements, because they say different things. `ackOwn` is the
  // one that always matters: the student is confirming the work is theirs, which
  // is the whole point of a proctored paper. `ackUnanswered` only appears when
  // there is something to warn about. Gating on a single checkbox would either
  // lose the ownership statement on a fully answered paper, or demand a warning
  // the student has nothing to act on.
  const [ackOwn, setAckOwn] = useState(false);
  const [ackUnanswered, setAckUnanswered] = useState(false);
  const [groupMembers, setGroupMembers] = useState<any[]>([]);
  const [selectedShareIds, setSelectedShareIds] = useState<Set<string>>(new Set());
  const [forgottenQ, setForgottenQ] = useState("");
  const [forgottenResults, setForgottenResults] = useState<any[]>([]);
  const [searchingForgotten, setSearchingForgotten] = useState(false);
  // Integrity state. `fsLost` counts how many times the student left fullscreen;
  // it is reported to the teacher rather than blocking the exam, because a phone
  // call or a notification legitimately drops fullscreen for a moment.
  const [fsLost, setFsLost] = useState(0);
  const [camVerdict, setCamVerdict] = useState<CameraVerdict | null>(null);
  // Audio and face state. Both are reported, never enforced: the teacher judges,
  // the system only records. `audioTalkingPct` is the share of the readings that
  // counted as speech, which distinguishes "a word was heard" from "a
  // conversation happened".
  const [audioVerdict, setAudioVerdict] = useState<AudioVerdict | null>(null);
  const [audioTalkingPct, setAudioTalkingPct] = useState(0);
  const [faceVerdict, setFaceVerdict] = useState<FaceVerdict | null>(null);
  const [faceCount, setFaceCount] = useState(0);
  // Two kinds of GPS note, kept apart because they have different lifetimes.
  // `gpsFixFlags` describe one measurement and are replaced by the next one;
  // `gpsDeviceFlags` describe the phone (permission refused, no fix at all) and
  // must survive the readings that follow them, or the evidence disappears the
  // moment a fix finally arrives.
  const [gpsFixFlags, setGpsFixFlags] = useState<string[]>([]);
  const [gpsDeviceFlags, setGpsDeviceFlags] = useState<string[]>([]);
  const addGpsDeviceFlag = (flag: string) =>
    setGpsDeviceFlags((f) => (f.includes(flag) ? f : [...f, flag]));
  const gpsFlags = useMemo(
    () => [...gpsDeviceFlags, ...gpsFixFlags],
    [gpsDeviceFlags, gpsFixFlags],
  );
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [gpsLive, setGpsLive] = useState<{ lat: number; lng: number; accuracy: number } | null>(
    null,
  );

  /**
   * Loads the paper: who is sitting it, the exam row, the fence, the questions.
   *
   * Separate from the mount effect so the refresh control can run it again. A
   * page reload is what a student reaches for when the screen disagrees with the
   * hall, and on a phone that reload costs the camera permission prompt and the
   * fullscreen lock — so refreshing here re-reads the data without dropping the
   * proctoring session.
   *
   * `restoreAnswers` is false on a refresh: the autosaved copy is the same as
   * what is in memory, except in the seconds between a keystroke and the save,
   * and those are the seconds a student would lose.
   */
  const loadPaper = useCallback(
    async ({ restoreAnswers }: { restoreAnswers: boolean }): Promise<boolean> => {
      const reg = storageGet("student_reg");
      if (!reg) {
        nav({ to: "/register" });
        return false;
      }
      // Four reads that do not depend on each other. They go out together because
      // "everyone starts at once" is the one moment that matters: ten thousand
      // students each waiting four round trips in a row is four times the queue
      // for the same four answers.
      // Usually a Reg Namba, but a student who identified by phone keeps that
      // value here too — both spellings are accepted rather than sending them
      // back to register.
      const phoneKey = phoneDigitsForSearch(reg);
      const studentReq = (
        phoneKey
          ? supabase
              .from("students")
              .select("*")
              .or(`reg_no.ilike.${reg},phone.ilike.%${phoneKey}%`)
          : supabase.from("students").select("*").ilike("reg_no", reg)
      ).maybeSingle();
      const examReq = supabase.from("exams").select("*").eq("id", examId).maybeSingle();
      const areaReq = loadArea();
      const questionsReq = supabase
        .from("questions")
        .select("*")
        .eq("exam_id", examId)
        .order("position");

      const { data: s, error: studentError } = await studentReq;
      // An unreachable database returns no row either. Saying "hujajisajili" then
      // tells a registered student their record is gone and sends them to
      // register again, which is the worst possible answer during an outage.
      if (isDbDownMessage(studentError?.message)) {
        toast.error(DB_DOWN_MESSAGE);
        return false;
      }
      if (!s) {
        toast.error("Hujajisajili");
        nav({ to: "/register" });
        return false;
      }
      // Kifaa chochote kinaruhusiwa - hakuna kizuizi cha device
      setStudent(s);
      const { data: e, error: examError } = await examReq;
      if (isDbDownMessage(examError?.message)) {
        toast.error(DB_DOWN_MESSAGE);
        return false;
      }
      if (!e) {
        toast.error("Mtihani haupo");
        nav({ to: "/exams" });
        return false;
      }
      // An unpublished test is hidden from students. Without this guard the list
      // hid it but a bookmarked URL still opened it, so a half-built paper could
      // be sat by anyone holding the link.
      if (!e.published) {
        toast.error("Mtihani huu haujachapishwa bado.");
        nav({ to: "/exams" });
        return false;
      }
      setExam(e);
      // Only the first load sets the clock. A refresh must not snap a running
      // countdown back to the full duration for the second it takes the tick to
      // correct it, and must not re-arm the auto-submit that already fired.
      if (restoreAnswers) setTimeLeft(e.duration_minutes * 60);
      // The hall's closing time, if the paper has one. A paper published without
      // a window keeps its duration as the only limit, which is how every paper
      // behaved before this existed.
      setWindowEndsAt(typeof e.end_time === "string" && e.end_time ? e.end_time : null);

      // Eneo la chuo: kituo kimoja, umbali wa mtihani. Safu za eneo la mtihani
      // huenda hazipo bado kwenye hifadhidata, kwa hivyo zikikataliwa tunarudi kwenye
      // kituo pekee (kinachojulikana kuwepo) na umbali wa kawaida. Mtihani hauvunjiki,
      // na geofence inaanza kufanya kazi mara kituo kinapowekwa.
      async function loadArea() {
        const full = await supabase
          .from("app_settings")
          .select("attendance_lat,attendance_lng,exam_radius_m,exam_gps_required")
          .eq("id", 1)
          .maybeSingle();
        if (!full.error && full.data) return full.data as Record<string, unknown>;
        // No point asking again with fewer columns when the server is not
        // answering: the retry would cost another timeout and return the same.
        if (isDbDownMessage(full.error?.message)) return null;
        const lean = await supabase
          .from("app_settings")
          .select("attendance_lat,attendance_lng")
          .eq("id", 1)
          .maybeSingle();
        return (lean.data as Record<string, unknown> | null) ?? null;
      }

      try {
        const row = await areaReq;
        const school = row
          ? {
              lat: (row.attendance_lat as number | null) ?? null,
              lng: (row.attendance_lng as number | null) ?? null,
              radiusM: Number(row.exam_radius_m) || 300,
              // Only an explicit `false` turns the fence off. `exam_gps_required`
              // arrives with a migration production has not applied, so the key is
              // simply absent there — treating that as "off" is what let a student
              // start an exam from anywhere. Absent means the safe default.
              required: row.exam_gps_required !== false,
            }
          : null;

        // The paper's own switch wins when it has one; a paper written before
        // the switch existed inherits the school row, exactly as before.
        const resolved = resolveExamFence(
          {
            area_mode: (e as { area_mode?: string | null }).area_mode ?? null,
            area_lat: (e as { area_lat?: number | null }).area_lat ?? null,
            area_lng: (e as { area_lng?: number | null }).area_lng ?? null,
            area_radius_m: (e as { area_radius_m?: number | null }).area_radius_m ?? null,
          },
          school,
          // The row just loaded, not `exam` state: that is still null here, and
          // reading it threw into the swallow-all below, which left every paper
          // unfenced. Silent by design, so it hid itself.
          (e as { require_gps?: boolean | null }).require_gps !== false,
        );
        setFence(resolved);
        // `area` stays the shape the start gate and the submission row already
        // use. With no fence it keeps the school centre for the checkout record
        // but is never enforced.
        setArea(
          resolved && resolved.lat != null && resolved.lng != null
            ? { lat: resolved.lat, lng: resolved.lng, radiusM: resolved.radiusM }
            : school
              ? { lat: school.lat, lng: school.lng, radiusM: school.radiusM }
              : null,
        );
      } catch (err) {
        console.error("Eneo la mtihani halikuweza kupimwa", err);
      }
      const { data: qs } = await questionsReq;
      const all = qs || [];
      // In group-assignment mode, show ONLY the chosen question
      setQuestions(isAssignment ? all.filter((x: any) => x.id === pickedQid) : all);
      if (!e.autosave_disabled && restoreAnswers) {
        try {
          const saved = storageGet(autosaveKey);
          if (saved) setAnswers(JSON.parse(saved));
        } catch {}
      }
      return true;
    },
    [examId, nav, isAssignment, pickedQid, autosaveKey],
  );

  useEffect(() => {
    void loadPaper({ restoreAnswers: true });
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [loadPaper]);

  /**
   * Re-reads the paper and the clock without reloading the page.
   *
   * The complaint this answers is "the exam says it is closed on my phone". Two
   * things cause it: a phone whose clock is wrong, and a paper whose window the
   * teacher has just changed. A reload fixes both but costs the camera prompt and
   * the fullscreen lock on a phone, so the refresh does the work in place.
   */
  const refreshPaper = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await syncServerClock(true);
      if (await loadPaper({ restoreAnswers: false })) toast.success("Imesasishwa");
    } catch {
      toast.error("Imeshindwa kusasisha. Angalia mtandao kisha ujaribu tena.");
    } finally {
      setRefreshing(false);
    }
  };

  // Autosave
  useEffect(() => {
    if (!exam || exam.autosave_disabled) return;
    if (!started) return;
    try {
      storageSet(autosaveKey, JSON.stringify(answers));
    } catch {}
  }, [answers, exam, started, autosaveKey]);

  // Load group members (for share-marks list) when in assignment mode
  useEffect(() => {
    if (!isAssignment || !student) return;
    (async () => {
      // Pata WANAFUNZI WOTE wenye semina + group sawa moja kwa moja kutoka students table.
      const { data: stu } = await supabase
        .from("students")
        .select("id, reg_no, full_name, semina, student_group, phone")
        .eq("semina", student.semina)
        .eq("student_group", student.student_group)
        .order("full_name")
        .range(0, 49999);
      const merged = ((stu as any[]) || []).map((s) => ({
        student_id: s.id,
        reg_no: s.reg_no,
        full_name: s.full_name,
        semina: s.semina,
        student_group: s.student_group,
        phone: s.phone || "",
      }));
      if (!merged.find((m) => m.student_id === student.id)) {
        merged.unshift({
          student_id: student.id,
          reg_no: student.reg_no,
          full_name: student.full_name,
          semina: student.semina,
          student_group: student.student_group,
          phone: student.phone || "",
        });
      }
      setGroupMembers(merged);
      // AUTO: tick wote — hamna haja ya mtumiaji kutiki tena.
      setSelectedShareIds(new Set(merged.map((m) => m.student_id)));
    })();
  }, [isAssignment, student, examId]);

  // Tafuta mwanafunzi aliyesahaulika (kwa reg_no au jina) kuongeza kwenye list ya share-marks.
  useEffect(() => {
    if (!isAssignment || !student) return;
    const term = forgottenQ.trim();
    if (term.length < 2) {
      setForgottenResults([]);
      return;
    }
    let cancelled = false;
    setSearchingForgotten(true);
    const t = setTimeout(async () => {
      const { data } = await supabase
        .from("students")
        .select("id, reg_no, full_name, semina, student_group, phone")
        .eq("semina", student.semina)
        .or(`reg_no.ilike.%${term}%,full_name.ilike.%${term}%`)
        .limit(8);
      if (cancelled) return;
      const existingIds = new Set(groupMembers.map((m) => m.student_id));
      setForgottenResults(((data as any[]) || []).filter((s) => !existingIds.has(s.id)));
      setSearchingForgotten(false);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [forgottenQ, isAssignment, student, groupMembers]);

  const addForgotten = (s: any) => {
    const member = {
      student_id: s.id,
      reg_no: s.reg_no,
      full_name: s.full_name,
      semina: s.semina,
      student_group: s.student_group,
      phone: s.phone || "",
    };
    setGroupMembers((prev) => (prev.find((m) => m.student_id === s.id) ? prev : [...prev, member]));
    setSelectedShareIds((prev) => {
      const n = new Set(prev);
      n.add(s.id);
      return n;
    });
    setForgottenQ("");
    setForgottenResults([]);
    toast.success(`${s.full_name} ameongezwa`);
  };

  // Zima copy/paste/right-click/select wakati mtihani unaendelea
  useEffect(() => {
    if (!started) return;
    const block = (e: Event) => {
      e.preventDefault();
      return false;
    };
    const keyBlock = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && ["c", "v", "x", "a", "p", "s", "u"].includes(k)) {
        e.preventDefault();
        toast.error("Copy/Paste hairuhusiwi kwenye mtihani");
      }
      if (k === "f12") e.preventDefault();
    };
    document.addEventListener("copy", block);
    document.addEventListener("cut", block);
    document.addEventListener("paste", block);
    document.addEventListener("contextmenu", block);
    document.addEventListener("selectstart", block);
    document.addEventListener("keydown", keyBlock);
    return () => {
      document.removeEventListener("copy", block);
      document.removeEventListener("cut", block);
      document.removeEventListener("paste", block);
      document.removeEventListener("contextmenu", block);
      document.removeEventListener("selectstart", block);
      document.removeEventListener("keydown", keyBlock);
    };
  }, [started]);

  // Fullscreen: entered when the exam starts and re-entered when the student comes
  // back to the tab. Every exit is counted, and the count travels with the
  // submission so the teacher can see it. iPhone Safari will not grant fullscreen
  // to a normal page, so a refusal is not treated as a failure.
  useEffect(() => {
    if (!started) return;
    let wasFull = isFullscreen();
    void enterFullscreen();
    const off = onFullscreenChange(() => {
      const now = isFullscreen();
      if (wasFull && !now) setFsLost((n) => n + 1);
      wasFull = now;
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") void enterFullscreen();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      off();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [started]);

  // Attach the live stream to the preview once the element exists. The start
  // handler cannot do this: it runs before the <video> is rendered, so the ref is
  // still null there and the preview stayed black for the whole exam.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !streamRef.current) return;
    if (el.srcObject !== streamRef.current) el.srcObject = streamRef.current;
    void el.play().catch(() => {});
  }, [camOk, started]);

  // Camera presence: a covered lens and a scene that never changes are the two
  // signals worth reporting. The verdict is shown to the student immediately so
  // it reads as a reminder, not a trap.
  useEffect(() => {
    if (!started || !camOk || !streamRef.current) return;
    const stop = monitorCamera(streamRef.current, {
      intervalMs: 5000,
      window: 2,
      onVerdict: (verdict) => setCamVerdict(verdict),
    });
    return stop;
  }, [started, camOk]);

  // Faces: how many, and is the student looking at the screen. This is the
  // "people around him" half of the request. Chromium-only — when the browser
  // has no detector we say so in the strip rather than showing a check that
  // silently never runs.
  useEffect(() => {
    if (!started || !camOk || !streamRef.current) return;
    if (!isFaceDetectionSupported()) return;
    const stop = monitorFaces(streamRef.current, {
      intervalMs: 4000,
      window: 2,
      onVerdict: (verdict, count) => {
        setFaceVerdict(verdict);
        setFaceCount(count);
      },
    });
    return stop;
  }, [started, camOk]);

  // Audio: whether anyone is talking in the room. The analyser reads one
  // loudness number per tick and the sample is thrown away — nothing is
  // recorded and nothing is transcribed, so this reports a pattern rather than
  // a conversation. See the note at the top of `proctorAudio.ts`.
  useEffect(() => {
    if (!started || !audioOk || !streamRef.current) return;
    const stop = monitorAudio(streamRef.current, {
      intervalMs: 2000,
      window: 3,
      onVerdict: (verdict, _level) => setAudioVerdict(verdict),
      onHistory: (levels) => setAudioTalkingPct(Math.round(talkingShare(levels) * 100)),
    });
    return stop;
  }, [started, audioOk]);

  // GPS, kept fresh, and — when the paper is fenced — enforced.
  //
  // `getCurrentPosition` on a timer is fine for "where did he start", but it
  // cannot answer "is he still in the room", which is what the teacher actually
  // asked for. `watchPosition` reports every time the device's own position
  // changes, so leaving the building shows up within seconds instead of at the
  // next 45-second poll.
  //
  // The gate, not the raw fix, decides what happens: one wild reading while
  // indoors is normal, so a student has to stay outside for the grace period
  // before the paper locks. See `advanceGate`.
  useEffect(() => {
    if (!started) return;
    // No fence means the teacher opened the paper up. Watching the position
    // anyway would raise a permission prompt for data nothing reads, which is
    // exactly the annoyance the switch is meant to remove.
    if (!fence) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    const samples: GpsSample[] = [];
    const enforced = !!fence && fence.enforced;
    let lastWrite = 0;
    // A phone that never got a fix is not evidence of leaving; a phone that had
    // one and stopped is. The difference is whether this flag is set.
    let hadFix = false;
    // The most recent verdict, so the watchdog below can age it. A student who
    // walks out and then stands still sends no further fixes, and without this
    // the paper would never lock on a stationary breach.
    let lastStatus: GateStatus | null = null;

    const handleFix = (pos: GeolocationPosition) => {
      hadFix = true;
      const fix = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy ?? 999,
      };
      samples.push({ ...fix, at: Date.now() });
      if (samples.length > 8) samples.shift();
      setGpsLive({ lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy });
      const assessment = assessGpsSamples(samples);
      if (assessment) setGpsFixFlags(assessment.flags.map(gpsFlagLabel));

      if (!enforced) return;

      const verdict = judgeFence(fence, fix);
      setAreaVerdict(verdict);
      const status = gateStatusFromVerdict(verdict);
      lastStatus = status;
      setGate((prev) => advanceGate(prev, status, Date.now()));

      // The teacher's live panel needs the current point, but a write per
      // position change would be several a second in a moving car. One every
      // few seconds is enough to see a student leave.
      if (submissionId && Date.now() - lastWrite > 7000) {
        lastWrite = Date.now();
        void writeLiveLocation(submissionId, fix, verdictDistanceM(verdict));
      }
    };

    // Watch errors are ignored here: the periodic read below distinguishes a
    // refused permission from a dead spot, and a browser drops a watch when the
    // tab is hidden, which is not a breach.
    const watchId = navigator.geolocation.watchPosition(handleFix, () => {}, {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 20000,
    });

    // Ages the last verdict without needing a new fix, so a student who leaves
    // and then stops moving still locks once the grace period is up.
    const watchdog = setInterval(() => {
      if (!enforced || !lastStatus) return;
      setGate((prev) => advanceGate(prev, lastStatus!, Date.now()));
    }, 4000);

    // A backstop for devices whose watch never fires (some Android browsers
    // only report on a significant move). Two minutes, not 45 seconds: the
    // watch is the fast path, this only keeps the teacher's panel fresh.
    const timer = setInterval(() => {
      navigator.geolocation.getCurrentPosition(
        handleFix,
        (err) => {
          // PERMISSION_DENIED is the one error a student chose. It cannot lock
          // the paper — a stale verdict is not proof they moved — but it does
          // flag the run for the teacher. The other codes are the environment
          // (a tunnel, a dead spot, a timeout), so they only update the pill.
          if (!enforced || !hadFix) return;
          setAreaVerdict({ status: "missing_fix" });
          if (err && err.code === 1) addGpsDeviceFlag("GPS imezimwa");
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
      );
    }, 120000);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      clearInterval(timer);
      clearInterval(watchdog);
    };
  }, [started, fence, submissionId]);

  /**
   * Re-measures on demand, so the lock screen has a button that does something.
   *
   * The watch usually notices before a student can press it; this exists for the
   * phone whose watch has gone quiet, and for the student who walked back and
   * does not want to wait for the next reading.
   */
  const recheckLocation = () => {
    if (!fence || typeof navigator === "undefined" || !navigator.geolocation) return;
    setRechecking(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const verdict = judgeFence(fence, {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? null,
        });
        setAreaVerdict(verdict);
        setGate((prev) => advanceGate(prev, gateStatusFromVerdict(verdict), Date.now()));
        setRechecking(false);
      },
      () => setRechecking(false),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  // Heartbeat: tells the teacher's live panel this browser is still on the page,
  // and how many questions have an answer. The count is read from a ref so the
  // interval is not torn down and rebuilt on every keystroke.
  const answeredCountRef = useRef(0);
  useEffect(() => {
    answeredCountRef.current = questions.filter((q) => isAnswered(answers[q.id])).length;
  }, [answers, questions]);
  useEffect(() => {
    if (!started || !submissionId) return;
    void touchSubmission(submissionId, answeredCountRef.current);
    // A jittered beat rather than a fixed interval. Ten thousand papers opened in
    // the same minute would otherwise send ten thousand updates in the same second
    // a minute later — a spike the panel does not need and the database pays for.
    // ±20% spreads them over twelve seconds.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const beat = (delay: number) => {
      timer = setTimeout(async () => {
        if (stopped) return;
        await touchSubmission(submissionId, answeredCountRef.current);
        if (!stopped) beat(HEARTBEAT_MS * (0.8 + Math.random() * 0.4));
      }, delay);
    };
    beat(HEARTBEAT_MS * (0.8 + Math.random() * 0.4));
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [started, submissionId]);

  const beginExam = async () => {
    // Zuia kufanya mtihani mara mbili (kwa reg_no AU full_name)
    try {
      // The two lookups do not depend on each other, so they go out together: the
      // start of a paper is the busiest second of the term.
      const [prevRes, sameNameRes] = await Promise.all([
        supabase
          .from("submissions")
          .select("id, reg_no")
          .eq("exam_id", examId)
          .or(`reg_no.eq.${student.reg_no},student_id.eq.${student.id}`)
          .not("submitted_at", "is", null)
          .limit(1),
        // Pia angalia kwa jina kamili (kuzuia mtu mwingine kutumia reg tofauti lakini jina lile lile)
        supabase
          .from("students")
          .select("id")
          .ilike("full_name", student.full_name)
          .neq("id", student.id),
      ]);
      const prev = prevRes.data;
      if (prev && prev.length > 0) {
        toast.error("Tayari umeshafanya mtihani huu. Hauruhusiwi kurudia.");
        nav({ to: "/results" });
        return;
      }
      const sameName = sameNameRes.data;
      if (sameName && sameName.length > 0) {
        const ids = sameName.map((x: any) => x.id);
        const { data: prevByName } = await supabase
          .from("submissions")
          .select("id")
          .eq("exam_id", examId)
          .in("student_id", ids)
          .not("submitted_at", "is", null)
          .limit(1);
        if (prevByName && prevByName.length > 0) {
          toast.error("Mtihani huu umeshafanywa kwa jina lako. Wasiliana na admin.");
          nav({ to: "/results" });
          return;
        }
      }
    } catch {}

    // GPS: chukua mahali, kisha linganisha na eneo la mwalimu. Kama mwanafunzi
    // yuko nje ya umbali, mtihani hauanzi — ndiyo kazi ya "Eneo langu". A paper
    // the teacher opened up ("popote") has no fence: no fix is asked for, and
    // none is enforced. `fence === null` is that decision, not a missing setting.
    if (fence) {
      // Three independent fixes, not one. A single reading can be a cached or a
      // spoofed value; a real receiver jitters by a metre or two between reads,
      // so the spread and the reported accuracy tell the two apart. See
      // `assessGpsSamples`.
      const samples: GpsSample[] = [];
      const takeFix = (highAccuracy: boolean) =>
        new Promise<GpsSample | null>((resolve) => {
          if (typeof navigator === "undefined" || !navigator.geolocation) {
            resolve(null);
            return;
          }
          navigator.geolocation.getCurrentPosition(
            (pos) =>
              resolve({
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracy: pos.coords.accuracy ?? 999,
                at: Date.now(),
              }),
            () => resolve(null),
            { enableHighAccuracy: highAccuracy, timeout: 15000, maximumAge: 0 },
          );
        });

      // Three fixes at once, not one after another: the old 700 ms gap added a
      // second and a half to every start and told us nothing extra.
      samples.push(
        ...(await Promise.all([takeFix(true), takeFix(true), takeFix(true)])).filter(
          (x): x is GpsSample => !!x,
        ),
      );
      // A classroom often yields nothing from the GPS chip but a usable network
      // fix. Falling back keeps a covered room examinable; the reading is coarser
      // and its accuracy says so.
      if (samples.length === 0) {
        samples.push(
          ...(await Promise.all([takeFix(false), takeFix(false)])).filter(
            (x): x is GpsSample => !!x,
          ),
        );
      }

      const assessment = assessGpsSamples(samples);
      if (assessment) {
        setGps({ lat: assessment.best.lat, lng: assessment.best.lng });
        setGpsLive({
          lat: assessment.best.lat,
          lng: assessment.best.lng,
          accuracy: assessment.best.accuracy,
        });
        setGpsFixFlags(assessment.flags.map(gpsFlagLabel));
      }

      if (!assessment || !assessment.usable) {
        // The fence only stops a student when there is a centre to measure from AND
        // the teacher asked for GPS. Otherwise a missing fix is a flag, not a locked
        // door: refusing here is how "washa mtihani" became a dead button on a phone
        // whose location was switched off.
        if (fence.enforced) {
          setAreaVerdict({ status: "missing_fix" });
          toast.error(
            assessment?.flags.includes("too_vague")
              ? "GPS yako ni hafifu mno. Toka nje kidogo au washa GPS sahihi."
              : "Ruhusu GPS (location) ili mfumo upime eneo lako, kisha ujaribu tena.",
          );
          return;
        }
        addGpsDeviceFlag("hakuna kipimo cha GPS");
      } else if (fence) {
        const verdict = judgeFence(fence, {
          lat: assessment.best.lat,
          lng: assessment.best.lng,
          accuracy: assessment.best.accuracy,
        });
        setAreaVerdict(verdict);
        if (verdict?.status === "outside") {
          toast.error(areaMessage(verdict));
          return;
        }
        if (verdict?.status === "near_edge") {
          setGpsFixFlags((f) => (f.includes("mpakani wa eneo") ? f : [...f, "mpakani wa eneo"]));
        }
      }
    }
    if (exam.require_camera || exam.require_audio) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: exam.require_camera,
          audio: exam.require_audio,
        });
        streamRef.current = stream;
        setCamOk(exam.require_camera);
        setAudioOk(exam.require_audio);
      } catch (err) {
        // Name the permission that failed and what to do about it. The old single
        // sentence left a student with a blocked camera and a permanently dead start
        // button, with no idea which of the two to unblock.
        const name = (err as { name?: string })?.name ?? "";
        if (name === "NotAllowedError" || name === "SecurityError") {
          toast.error(
            exam.require_camera && exam.require_audio
              ? "Kamera na sauti zimezuiwa. Fungua lock ya kizindua (address bar) na ruhusu Kamera na Maikrofoni, kisha ujaribu tena."
              : exam.require_camera
                ? "Kamera imezuiwa. Fungua lock ya kizindua na ruhusu Kamera, kisha ujaribu tena."
                : "Maikrofoni imezuiwa. Fungua lock ya kizindua na ruhusu Maikrofoni, kisha ujaribu tena.",
          );
        } else if (name === "NotFoundError" || name === "OverconstrainedError") {
          toast.error("Hakuna kamera/maikrofoni iliyopatikana kwenye kifaa hiki.");
        } else if (name === "NotReadableError") {
          toast.error("Kamera inatumiwa na app nyingine. Funga app nyingine, kisha ujaribu tena.");
        } else {
          toast.error("Imeshindwa kufungua kamera/sauti. Jaribu tena.");
        }
        return;
      }
    }
    startedAtRef.current = new Date();
    setDurationEndsAt(
      new Date(startedAtRef.current.getTime() + exam.duration_minutes * 60_000).toISOString(),
    );

    // Create the row now, not at submit. The teacher's live panel reads
    // "started but not submitted", so without this the student stays invisible
    // until the moment they finish. A failure here is ignored: losing live
    // tracking must never stop an exam.
    try {
      const { data: created } = await supabase
        .from("submissions")
        .upsert(
          {
            exam_id: examId,
            student_id: student.id,
            reg_no: student.reg_no,
            answers: {},
            started_at: startedAtRef.current.toISOString(),
            submitted_at: null,
            device_id: getDeviceId(),
          },
          { onConflict: "exam_id,student_id" },
        )
        .select("id")
        .maybeSingle();
      if (created?.id) setSubmissionId(created.id as string);
    } catch {
      /* live tracking is optional */
    }

    // The student just proved they are inside, so the live gate starts there
    // rather than at "unknown". Without this the first outside reading after a
    // start already inside could be read as an open-ended run.
    setGate(
      fence && fence.enforced ? advanceGate(INITIAL_GATE, "inside", Date.now()) : INITIAL_GATE,
    );
    setStarted(true);
  };

  useEffect(() => {
    if (!started) return;
    // The clock reads deadlines rather than counting ticks: a background tab
    // throttles timers to about once a minute, so a decremented counter would
    // hand back minutes the student no longer has.
    const durationEnd = startedAtRef.current.getTime() + exam.duration_minutes * 60_000;
    // `windowEndsAt` is stamped by the server; the countdown runs on the device.
    // Converting once keeps both in the same basis, so a phone that is an hour
    // out neither believes the hall shut an hour ago nor counts down to it.
    const windowEnd = windowEndsAt ? new Date(windowEndsAt).getTime() - clockOffset : null;
    // The paper ends at whichever limit arrives first. A student with an hour of
    // paper left but ten minutes of hall left has ten minutes, and the clock must
    // say so rather than counting down an hour that will never be used.
    const deadline = earliestDeadline(
      durationEnd,
      windowEnd !== null && Number.isFinite(windowEnd) ? windowEnd : null,
    );
    const tick = () => {
      const now = Date.now();
      setDurationLeft(splitDeadline(durationEnd - now));
      if (windowEnd !== null && Number.isFinite(windowEnd)) {
        setWindowLeft(splitDeadline(windowEnd - now));
      }
      setTimeLeft((prev) => {
        const left = deadline === null ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000));
        if (left === 0 && prev > 0) doSubmit();
        return left;
      });
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, windowEndsAt, clockOffset]);

  const setAns = (qid: string, v: any) => setAnswers((a) => ({ ...a, [qid]: v }));

  /**
   * How long the marking service gets before the paper is saved with local marks.
   *
   * Submitting must feel like a button, not a request. Everything that can be
   * decided on the device — every multiple-choice, true/false and matching
   * question, and the local grader's opinion of every short answer — is decided
   * before this budget is spent, so the fallback is a real mark rather than a
   * zero. Only the model's *wording* of the feedback is lost when the network is
   * slow, and `results.tsx` already re-marks anything it finds unconfirmed.
   */
  const SUBMIT_GRADING_BUDGET_MS = 3500;

  /**
   * Marks the whole paper. Separate from `doSubmit` so the work can start the
   * moment the student confirms, while the five-second countdown is still on
   * screen: marking is the slow half of a submission, and running it after the
   * countdown would make "sent in five seconds" mean eight.
   *
   * `gradingRef` carries the result across to `doSubmit`. It is dropped on every
   * path that returns the student to the answers, because marks taken before an
   * edit are marks for a paper that no longer exists.
   */
  const gradeAll = async () => {
    // Swali tupu = sifuri (hakuna kujazwa na AI)
    const filledAnswers: Record<string, any> = { ...answers };
    const aiAutoFilled: Record<string, string> = {};

    let maxScore = 0;
    let autoScore = 0;
    let aiScore = 0;
    const feedback: Record<string, any> = {};
    const fmt = (v: any) =>
      v == null
        ? ""
        : typeof v === "object"
          ? Object.entries(v)
              .map(([k, x]) => `${k} → ${x}`)
              .join("; ")
          : String(v);
    await Promise.all(
      questions.map(async (q: any) => {
        maxScore += Number(q.points);
        const ans = filledAnswers[q.id];
        if (isAutoGraded(q.question_type)) {
          // One helper decides partial credit for every machine-marked type, so
          // the builder, the student's page and the marker cannot drift apart.
          const ratio = answerRatio(q, ans);
          autoScore += ratio * Number(q.points);
          const isCorrect = ratio === 1;
          const reason = await withDeadline(
            explainAnswer({
              question: q.body,
              correctAnswer: fmt(q.correct_answer),
              studentAnswer: fmt(ans),
              isCorrect,
            }),
            gradeLocally({
              question: q.body,
              correctAnswer: fmt(q.correct_answer),
              studentAnswer: fmt(ans),
              points: 1,
              knownCorrect: isCorrect,
            }).feedback,
            SUBMIT_GRADING_BUDGET_MS,
          );
          feedback[q.id] = {
            score: ratio * Number(q.points),
            isCorrect,
            feedback: reason,
            points: Number(q.points),
          };
        } else if (q.question_type === "short_answer") {
          try {
            const rawAns = typeof ans === "string" ? ans.replace(/<[^>]+>/g, "").trim() : "";
            if (!rawAns) {
              feedback[q.id] = {
                score: 0,
                isCorrect: false,
                feedback: "❌ Hakuna jibu — alama 0.",
                points: Number(q.points),
              };
              return;
            }
            // The teacher may have left the answer blank, or may have written
            // one. Either way the bank is tried first: it knows the topic's
            // rubric, so it supplies the concepts the answer is marked against
            // even when the teacher wrote the answer themselves. Only a question
            // the bank cannot place reaches the AI, which spends a request.
            let referenceAnswer = String(q.correct_answer || "").trim();
            let concepts: string[] | undefined = Array.isArray(q.concepts)
              ? (q.concepts as string[])
              : undefined;
            const known = buildReferenceAnswer(String(q.body || ""));
            if (known.matched) {
              if (!referenceAnswer) referenceAnswer = known.answer;
              // The bank's rubric is the fairer marking scheme — it names every
              // idea a good answer carries, in the class's own words — so it
              // wins over a teacher's hand-typed list when both exist.
              if (known.concepts.length) concepts = known.concepts;
            } else if (!referenceAnswer) {
              // Also budgeted: this call spends one of the shared daily AI
              // requests and is the slowest thing in the submit path. When it
              // does not answer in time the local grader marks the answer
              // against the question's own concepts, which it already knows.
              const asked = await withDeadline(
                supabase.functions
                  .invoke("ai-answer", { body: { question: q.body, context: exam.title } })
                  .then(({ data }) => (data?.answer ? String(data.answer) : ""))
                  .catch(() => ""),
                "",
                SUBMIT_GRADING_BUDGET_MS,
              );
              if (asked) referenceAnswer = asked;
            }
            const r = await withDeadline(
              grade({
                question: q.body,
                correctAnswer: referenceAnswer,
                studentAnswer: String(ans || ""),
                points: Number(q.points),
                concepts,
              }),
              gradeLocally({
                question: q.body,
                correctAnswer: referenceAnswer,
                studentAnswer: String(ans || ""),
                points: Number(q.points),
                concepts,
              }),
              SUBMIT_GRADING_BUDGET_MS,
            );
            aiScore += r.score;
            feedback[q.id] = { ...r, points: Number(q.points), aiAutoFilled: !!aiAutoFilled[q.id] };
          } catch {
            feedback[q.id] = { score: 0, feedback: "AI imeshindwa", points: Number(q.points) };
          }
        }
      }),
    );
    return {
      filledAnswers,
      feedback,
      maxScore,
      autoScore,
      aiScore,
      totalScore: autoScore + aiScore,
    };
  };

  // Recomputed every render from the live verdicts, so the moment the room goes
  // quiet the button comes back without anyone pressing anything.
  const hold = submitHold({
    faceVerdict,
    audioVerdict,
    audioRequired: !!exam?.require_audio,
  });

  // A send that was blocked by the hold at time-up fires as soon as the room is
  // clear. Only that case retries: a send that failed on the network must not
  // loop, so it goes back to the student with a message instead.
  useEffect(() => {
    if (!pendingTimeUpSubmit.current) return;
    if (hold || submitting) return;
    pendingTimeUpSubmit.current = false;
    void doSubmit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold, submitting]);

  const doSubmit = async () => {
    if (submitting) return;
    // Refuse to send with someone else in frame or talking beside the student.
    // Checked here as well as on the button because the countdown calls this
    // directly, and a countdown that fires through the hold would defeat it.
    if (hold) {
      setAutoSubmitIn(null);
      gradingRef.current = null;
      // Time up with a full frame is the one case where waiting would hand the
      // student free minutes, so the send is remembered and fired the moment the
      // room clears. Without this the clock would hit zero, refuse, and the paper
      // would sit unsent forever — the student would keep an open paper with no
      // countdown running against them.
      if (timeLeft === 0) pendingTimeUpSubmit.current = true;
      toast.error(hold.title);
      return;
    }
    setSubmitting(true);
    if (exam.require_signature && (!sigRef.current || sigRef.current.isEmpty())) {
      toast.error("Lazima usaini kabla ya kutuma");
      setSubmitting(false);
      // Leave the countdown so the student is looking at the form the message
      // refers to, not at a spinner over a dialog that will never finish.
      setAutoSubmitIn(null);
      return;
    }
    const graded = await (gradingRef.current ?? gradeAll());
    gradingRef.current = null;
    const { filledAnswers, feedback, maxScore, autoScore, aiScore, totalScore } = graded;
    let sigData: string | null = null;
    if (sigRef.current && !sigRef.current.isEmpty()) {
      sigData = sigRef.current.toDataURL("image/png");
    }
    // In group-assignment mode: ONLY ticked members share marks.
    // Each ticked member gets the FULL score (e.g. 10 -> each receives 10).
    let memberRows: any[] = [
      { student_id: student.id, reg_no: student.reg_no, full_name: student.full_name },
    ];
    if (isAssignment) {
      const picked = groupMembers.filter((m) => selectedShareIds.has(m.student_id));
      if (picked.length === 0) {
        toast.error("Tick angalau mwanachama mmoja wa kushare marks");
        setSubmitting(false);
        setAutoSubmitIn(null);
        gradingRef.current = null;
        return;
      }
      memberRows = picked;
    }
    const shareCount = memberRows.length;
    const perMember = totalScore; // FULL score for each ticked member

    const rows = memberRows.map((m) => ({
      exam_id: examId,
      student_id: m.student_id,
      reg_no: m.reg_no,
      answers: filledAnswers,
      ai_feedback: {
        ...feedback,
        _group: {
          share_count: shareCount,
          full_score: totalScore,
          per_member: perMember,
          submitted_by: student.full_name,
          members: memberRows.map((x) => ({
            name: x.full_name,
            reg: x.reg_no,
            phone: x.phone || "",
          })),
        },
      },
      score: perMember,
      max_score: maxScore,
      auto_score: autoScore,
      ai_score: aiScore,
      ai_confirmed: true,
      signature_data: sigData,
      gps_lat: gps.lat,
      gps_distance_m: areaVerdict && "distanceM" in areaVerdict ? areaVerdict.distanceM : null,
      gps_radius_m: fence && fence.enforced ? fence.radiusM : null,
      gps_lng: gps.lng,
      device_id: getDeviceId(),
      started_at: startedAtRef.current.toISOString(),
      submitted_at: new Date().toISOString(),
      // Integrity signals travel with the submission, so a teacher reviewing it
      // later sees the same picture the student saw while writing.
      proctor: {
        fullscreen_exits: fsLost,
        camera: camVerdict,
        gps_flags: gpsFlags,
        audio: audioVerdict,
        audio_talking_pct: audioTalkingPct,
        faces: faceVerdict,
        face_count: faceCount,
        face_detection: isFaceDetectionSupported() ? "supported" : "unsupported",
        // Where the fence came from and how the student behaved inside it. A
        // teacher reading a result a week later needs to know whether "inside"
        // meant the school gate or a classroom.
        area: fence
          ? { source: fence.source, radius_m: fence.radiusM, enforced: fence.enforced }
          : { source: "none", enforced: false },
        outside_ms: gate.outsideMs,
        lock_breaches: gate.breaches,
      },
    }));
    // The columns the geofence writes (`gps_distance_m`, `gps_radius_m`) and the
    // proctor blob come from migrations that may not have been applied to
    // production. PostgREST refuses the whole array when one is unknown, which
    // would fail *every* submission, so the unknown column is dropped and the
    // write retried. A missing distance costs the teacher one detail; a missing
    // column must never cost the student their paper.
    // A whole cohort submitting in the same minute gets a few 429/503s. Those are
    // "the database is busy", not "your paper is lost": retry them here, with
    // backoff, instead of sending ten thousand students back to the submit button.
    const saved = await retryTransient(
      () =>
        retryRowsWithoutMissingColumns(rows, (body) =>
          supabase.from("submissions").upsert(body as never, { onConflict: "exam_id,student_id" }),
        ),
      (r) => r.last.error,
      { attempts: 5 },
    );
    const { last, dropped } = saved;
    const error = last.error;
    if (dropped.length) {
      console.warn(
        "Submission saved without columns the database does not have:",
        dropped.join(", "),
      );
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setSubmitting(false);
    if (error) {
      // The paper is still in `answers` and still autosaved, so this is a retry,
      // not a loss. Drop the countdown so the confirmation is actionable again.
      toast.error(
        `Majibu yako yapo salama na yamehifadhiwa kwenye kifaa. Gusa Tuma tena: ${(error as Error).message}`,
      );
      setAutoSubmitIn(null);
      gradingRef.current = null;
      return;
    }
    try {
      storageRemove(autosaveKey);
    } catch {}
    if (isAssignment && shareCount > 1) {
      toast.success(
        `Marks ${totalScore.toFixed(1)} zimeshare kwa wanachama ${shareCount} (kila mmoja: ${perMember})`,
      );
    } else {
      toast.success("Majibu yamewasilishwa!");
    }
    setConfirmOpen(false);
    nav({ to: "/results" });
  };

  // Five seconds after the student confirms, the paper is sent. The countdown is
  // the last chance to stop, so it is cancellable, and it does not begin until
  // the confirmation is answered — a timer that ran while the question was still
  // on screen would send a paper nobody had agreed to.
  useEffect(() => {
    if (autoSubmitIn == null) return;
    if (autoSubmitIn <= 0) {
      // The dialog stays open on 0 while the save runs, so the student sees
      // "Inatuma…" rather than the form snapping back to the confirmation they
      // just answered. It closes when `doSubmit` navigates away.
      doSubmit().catch((err) => {
        setAutoSubmitIn(null);
        gradingRef.current = null;
        setSubmitting(false);
        toast.error(err?.message || "Imeshindwa kutuma. Jaribu tena.");
      });
      return;
    }
    const t = setTimeout(() => setAutoSubmitIn((n) => (n == null ? null : n - 1)), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSubmitIn]);

  if (!exam || !student)
    return <div className="min-h-screen flex items-center justify-center">Inapakia...</div>;

  if (!started) {
    const steps: ExamStep[] = [
      {
        key: "identity",
        label: "Tambua mwanafunzi",
        hint: student ? `${student.full_name} · ${student.reg_no}` : "Inatafuta taarifa zako…",
        state: student ? "done" : "busy",
      },
    ];
    // No step when the teacher opened the paper up: asking for a location the
    // system will not use is just a permission prompt with no purpose.
    if (fence) {
      // A fix alone is not success: a student 1 km away has a fix and still may
      // not start. Only an accepted verdict clears this step, otherwise the
      // checklist shows a green tick while the start button stays refused.
      const allowed = areaVerdict?.status === "inside" || areaVerdict?.status === "near_edge";
      steps.push({
        key: "gps",
        label: fence.source === "exam" ? "Ruhusu mahali (darasa)" : "Ruhusu mahali (GPS)",
        hint:
          areaVerdict && areaVerdict.status !== "no_fence"
            ? areaMessage(areaVerdict)
            : `Mfumo unahitaji kujua uko ndani ya ${formatDistance(fence.radiusM)} kutoka kituo.`,
        state: allowed ? "done" : "active",
      });
    }
    if (exam.require_camera)
      steps.push({
        key: "camera",
        label: "Ruhusu kamera",
        hint: "Kamera inasaidia kuthibitisha uko peke yako.",
        state: camOk ? "done" : "active",
      });
    if (exam.require_audio)
      steps.push({
        key: "audio",
        label: "Ruhusu sauti",
        hint: "Sauti inasaidia kuthibitisha mazingira ya mtihani.",
        state: audioOk ? "done" : "active",
      });
    steps.push({
      key: "start",
      label: "Anza mtihani",
      hint: `${exam.duration_minutes} dakika · maswali ${questions.length}`,
      state: "todo",
    });

    const blockers = steps.filter((s) => s.state !== "done" && s.key !== "start").length;
    // Distance and permission are different refusals with different fixes: one
    // is "walk back", the other is "tap allow". One label for both made the
    // student argue with a permission that was already granted.
    const gpsBlocked = !!fence && areaVerdict?.status === "outside";

    return (
      <div className="screen-min bg-gradient-to-br from-background via-background to-secondary/10">
        <SiteHeader />
        <main className="mx-auto w-full max-w-3xl space-y-5 px-3 py-6 sm:px-4 sm:py-8">
          <div className="relative overflow-hidden rounded-3xl border-2 border-primary/25 bg-gradient-to-br from-primary/12 via-card to-secondary/15 p-6 shadow-lg">
            <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/15 blur-3xl" />
            <div className="relative">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
                Islamic Studies Test Online
              </span>
              <h1 className="mt-3 text-2xl font-black tracking-tight md:text-3xl">{exam.title}</h1>
              {exam.description && (
                <p className="mt-1 text-sm text-muted-foreground">{exam.description}</p>
              )}
              <div className="mt-4 flex flex-wrap gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-background/70 px-2.5 py-1.5 font-semibold">
                  <Clock className="h-3.5 w-3.5 text-primary" /> {exam.duration_minutes} dakika
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-background/70 px-2.5 py-1.5 font-semibold">
                  Maswali {questions.length}
                </span>
                {exam.require_camera && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-background/70 px-2.5 py-1.5 font-semibold">
                    <Camera className="h-3.5 w-3.5 text-primary" /> Kamera
                  </span>
                )}
                {exam.require_gps && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-background/70 px-2.5 py-1.5 font-semibold">
                    <MapPin className="h-3.5 w-3.5 text-primary" /> GPS
                  </span>
                )}
                {exam.require_audio && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-background/70 px-2.5 py-1.5 font-semibold">
                    <Mic className="h-3.5 w-3.5 text-primary" /> Sauti
                  </span>
                )}
              </div>
            </div>
          </div>

          <StudentIdentityCard student={student} />

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Hatua za Kuanza</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <ExamStepper steps={steps} />
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700">
                ⚠️ Copy, Paste na Right-click vimezuiwa wakati wa mtihani.
              </div>
              {(exam.require_audio || exam.require_camera) && (
                <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                  <p className="font-semibold text-foreground">Faragha yako</p>
                  <p className="mt-1">
                    Kamera na maikrofoni hazirekodiwi na hazitumwi popote. Mfumo unapima tu kama
                    kuna uso mmoja unaoonekana, na kama kuna sauti inayozungumzwa — kwa nambari, sio
                    maneno. Hakuna picha wala sauti inayohifadhiwa.
                  </p>
                </div>
              )}
              <Button onClick={beginExam} className="w-full" size="lg">
                {blockers > 0
                  ? gpsBlocked
                    ? "Rudi darasani kwanza"
                    : "Anza Mtihani (Ruhusu kwanza)"
                  : "Anza Mtihani"}
              </Button>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  const answeredCount = questions.filter((q) => isAnswered(answers[q.id])).length;
  const unansweredCount = questions.length - answeredCount;
  const unansweredNumbers = questions
    .map((q, i) => (isAnswered(answers[q.id]) ? null : i + 1))
    .filter((n): n is number => n !== null);

  return (
    <div
      ref={containerRef}
      className="screen-min bg-background pb-24 select-none sm:pb-6"
      style={{ userSelect: "none" }}
    >
      {started && gate.locked && (
        <ExamLocationLock verdict={areaVerdict} onRetry={recheckLocation} retrying={rechecking} />
      )}
      {/* The bar the student looks at for the whole paper: where they are, how
          long is left, and the one control that fixes a screen that disagrees
          with the hall. `env(safe-area-inset-top)` keeps it clear of a notch. */}
      <header
        className="sticky top-0 z-50 bg-primary text-primary-foreground shadow-lg"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold leading-tight">{exam.title}</p>
            <p className="text-[11px] font-medium text-primary-foreground/75">
              {answeredCount}/{questions.length} zimejibiwa
            </p>
          </div>
          <ExamClock seconds={timeLeft} />
          <button
            type="button"
            onClick={() => void refreshPaper()}
            disabled={refreshing}
            aria-label="Sasisha mtihani"
            title="Sasisha mtihani"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/10 ring-1 ring-primary-foreground/25 transition active:scale-95 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
        <div className="h-1 w-full bg-primary-foreground/20" aria-hidden="true">
          <div
            className="h-full bg-primary-foreground transition-[width] duration-500"
            style={{
              width: `${questions.length ? Math.round((answeredCount / questions.length) * 100) : 0}%`,
            }}
          />
        </div>
      </header>

      {started && (
        <ExamDeadlineBar
          durationLeft={durationLeft}
          durationEndsAt={durationEndsAt}
          windowLeft={windowLeft}
          windowEndsAt={windowEndsAt}
        />
      )}
      {camOk && (
        <div
          className="fixed right-3 z-40 space-y-1"
          style={{ bottom: "calc(5.5rem + env(safe-area-inset-bottom))" }}
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className={`h-20 w-24 rounded-lg border-2 bg-black object-cover sm:h-24 sm:w-32 ${
              camVerdict === "covered" ? "border-destructive" : "border-primary"
            }`}
          />
          {camVerdict && camVerdict !== "ok" && (
            <p className="max-w-[8rem] rounded bg-destructive px-1.5 py-0.5 text-[10px] font-semibold text-destructive-foreground">
              {camVerdict === "off"
                ? "Kamera imezimwa"
                : camVerdict === "covered"
                  ? "Kamera imezibwa"
                  : "Kamera haitoi picha"}
            </p>
          )}
        </div>
      )}

      {/* Integrity strip: what the proctoring sees, in the student's own view, so
          a warning is never a surprise at the end. */}
      {started && (
        <div className="flex flex-wrap items-center justify-center gap-2 border-b border-border/60 bg-card/70 px-3 py-1.5 text-[11px]">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
              isFullscreenSupported() && !isFullscreen()
                ? "bg-amber-500/15 text-amber-700"
                : "bg-emerald-500/15 text-emerald-700"
            }`}
          >
            <MonitorSmartphone className="h-3 w-3" />
            {isFullscreenSupported() && !isFullscreen() ? "Umetoka fullscreen" : "Fullscreen"}
          </span>
          {fsLost > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700">
              Umetoka mara {fsLost}
            </span>
          )}
          {fence && fence.enforced ? (
            <ExamLocationPill verdict={areaVerdict} accuracy={gpsLive?.accuracy ?? null} />
          ) : gpsLive ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">
              <MapPin className="h-3 w-3" /> ±{Math.round(gpsLive.accuracy)} m
            </span>
          ) : null}
          {gpsFlags.map((f) => (
            <span
              key={f}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700"
            >
              {f}
            </span>
          ))}
          {camOk && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                camVerdict === "off" ||
                camVerdict === "covered" ||
                (faceVerdict && faceVerdict !== "ok")
                  ? "bg-destructive/15 text-destructive"
                  : "bg-emerald-500/15 text-emerald-700"
              }`}
            >
              <Camera className="h-3 w-3" />
              {camVerdict === "off"
                ? "Kamera imezimwa"
                : camVerdict === "covered"
                  ? "Kamera imezibwa"
                  : camVerdict === "frozen"
                    ? "Kamera haitoi picha mpya"
                    : !isFaceDetectionSupported()
                      ? "Uso: hauwezi kupimwa kwenye kivinjari hiki"
                      : faceVerdict
                        ? faceVerdictLabel(faceVerdict, "sw")
                        : "Inapima uso…"}
            </span>
          )}
          {audioOk && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                audioVerdict === "muted"
                  ? "bg-destructive/15 text-destructive"
                  : audioVerdict === "talking"
                    ? "bg-amber-500/15 text-amber-700"
                    : "bg-emerald-500/15 text-emerald-700"
              }`}
            >
              <Mic className="h-3 w-3" />
              {audioVerdict === "muted"
                ? "Maikrofoni imezimwa"
                : audioVerdict === "talking"
                  ? `Sauti: kuna mtu anazungumza${audioTalkingPct > 0 ? ` (${audioTalkingPct}%)` : ""}`
                  : audioVerdict === "noisy"
                    ? "Sauti: kelele za mazingira"
                    : "Sauti: kimya"}
            </span>
          )}
        </div>
      )}
      <main className="mx-auto w-full max-w-3xl space-y-4 px-3 py-4 sm:px-4 sm:py-6">
        {started && <ExamPresenceBar examId={examId} active={started} />}
        {/* What the camera sees, said out loud. The pill in the corner is easy to
            miss while writing, and these are the two things a student can still
            fix: another person in the frame, or a lens that is off. A warning is
            better than a silent log entry, because the student cannot correct
            what nobody told them about. */}
        {started && (camVerdict === "off" || faceVerdict === "multiple" || hold) && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            <Camera className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-bold">
                {hold
                  ? hold.title
                  : camVerdict === "off"
                    ? "Kamera yako imezimwa"
                    : "Kuna watu zaidi ya mmoja kwenye kamera"}
              </p>
              <p className="mt-0.5 text-xs font-medium opacity-90">
                {hold
                  ? hold.detail
                  : camVerdict === "off"
                    ? "Washa kamera tena. Mtihani unaendelea, lakini mwalimu ataona kuwa kamera ilizimwa."
                    : "Kaa peke yako mbele ya kamera. Mwalimu anaona idadi ya watu kwenye picha."}
              </p>
            </div>
          </div>
        )}
        {!isAssignment && questions.length > 0 && (
          <div className="sticky top-[3.75rem] z-30 space-y-3 rounded-2xl border border-primary/20 bg-card/95 p-3 shadow-sm backdrop-blur sm:p-4">
            <ExamProgress answered={answeredCount} total={questions.length} />
            <QuestionPalette
              items={questions.map((q) => ({ id: q.id, answered: isAnswered(answers[q.id]) }))}
              onJump={(id) =>
                document.getElementById(`q-${id}`)?.scrollIntoView({
                  behavior: "smooth",
                  block: "start",
                })
              }
            />
          </div>
        )}
        {isAssignment && (
          <div className="rounded-xl border-2 border-secondary/50 bg-gradient-to-br from-secondary/10 to-primary/5 p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-secondary-foreground/80">
              📚 Assignment ya Group
            </div>
            <h2 className="text-lg font-bold mt-1">
              Andika kazi yako kwa undani kwenye eneo kubwa hapa chini.
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Tumia rich text format (bold, italic, orodha, vichwa). Maandishi yako yataonekana wazi
              wakati unaendelea kuandika.
            </p>
          </div>
        )}
        {isAssignment && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" /> Wanachama wa Group ({groupMembers.length}
                )
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="text-xs text-muted-foreground">
                <b>Automatic:</b> wanachama <u>wote</u> waliopo kwenye group wamejumuishwa moja kwa
                moja na watapata marks kamili — hamna haja ya kutiki. Hata waliobadilisha group hivi
                karibuni wanaonekana hapa. Unaweza kuondoa tu kama unataka.
              </p>
              {groupMembers.length === 0 && (
                <p className="text-xs text-amber-600">
                  Hakuna wanachama wengine wamejiunga bado — wewe tu utapata marks.
                </p>
              )}
              <div className="grid sm:grid-cols-2 gap-2">
                {groupMembers.map((m) => {
                  const checked = selectedShareIds.has(m.student_id);
                  return (
                    <label
                      key={m.student_id}
                      className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition ${checked ? "border-primary bg-primary/5" : "border-border"}`}
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) => {
                          setSelectedShareIds((prev) => {
                            const next = new Set(prev);
                            if (v) next.add(m.student_id);
                            else next.delete(m.student_id);
                            return next;
                          });
                        }}
                        className="mt-1"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold truncate">
                          {m.full_name}
                          {m.student_id === student.id && (
                            <span className="ml-1 text-[10px] text-primary">(wewe)</span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground font-mono">
                          {m.reg_no}
                        </div>
                        {m.phone && (
                          <a
                            href={`tel:${m.phone}`}
                            className="text-[11px] text-primary hover:underline"
                          >
                            📞 {m.phone}
                          </a>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
              <div className="text-xs font-semibold text-primary">
                Watapata marks: {selectedShareIds.size} / {groupMembers.length}
              </div>

              <div className="pt-3 border-t mt-2 space-y-2">
                <div className="text-xs font-bold flex items-center gap-1">
                  ➕ Ongeza mwanafunzi aliyesahaulika
                </div>
                <Input
                  value={forgottenQ}
                  onChange={(e) => setForgottenQ(e.target.value)}
                  placeholder="Andika reg no AU jina (semina hiyo hiyo)…"
                  className="h-9"
                />
                {searchingForgotten && (
                  <div className="text-[11px] text-muted-foreground">Inatafuta…</div>
                )}
                {forgottenResults.length > 0 && (
                  <div className="border rounded-lg divide-y max-h-48 overflow-auto">
                    {forgottenResults.map((s) => (
                      <button
                        type="button"
                        key={s.id}
                        onClick={() => addForgotten(s)}
                        className="w-full text-left px-3 py-2 hover:bg-muted text-xs flex items-center justify-between gap-2"
                      >
                        <span className="min-w-0">
                          <span className="font-semibold block truncate">{s.full_name}</span>
                          <span className="text-muted-foreground font-mono">
                            {s.reg_no} • {s.student_group}
                          </span>
                        </span>
                        <span className="text-primary font-bold shrink-0">+ Ongeza</span>
                      </button>
                    ))}
                  </div>
                )}
                {forgottenQ.trim().length >= 2 &&
                  !searchingForgotten &&
                  forgottenResults.length === 0 && (
                    <div className="text-[11px] text-muted-foreground">Hakuna matokeo mapya.</div>
                  )}
              </div>
            </CardContent>
          </Card>
        )}
        {questions.map((q, i) => (
          <Card
            key={q.id}
            id={`q-${q.id}`}
            className="scroll-mt-32 overflow-hidden rounded-2xl border-border/70 shadow-sm"
          >
            <CardHeader className="flex flex-row items-center gap-2.5 space-y-0 pb-2">
              {/* The number is the thing a student looks for when the palette
                  sends them here, so it is a target, not a word in a heading. */}
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-black ${
                  isAnswered(answers[q.id])
                    ? "bg-emerald-500/15 text-emerald-600"
                    : "bg-primary/12 text-primary"
                }`}
              >
                {i + 1}
              </span>
              <CardTitle className="min-w-0 flex-1 truncate text-sm font-bold sm:text-base">
                {isAssignment ? "Assignment question" : "Question"}
              </CardTitle>
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                {q.points} {q.points === 1 ? "mark" : "marks"}
              </span>
            </CardHeader>
            <CardContent>
              <p
                className={
                  isAssignment
                    ? "mb-4 text-base font-semibold"
                    : "mb-3 text-[15px] font-medium leading-relaxed sm:text-base"
                }
              >
                {q.body}
              </p>
              {q.question_type === "short_answer" && isAssignment ? (
                <RichTextEditor
                  value={answers[q.id] || ""}
                  onChange={(html) => setAns(q.id, html)}
                  placeholder="Write your assignment here in detail…"
                  minHeight={400}
                />
              ) : (
                <ExamAnswerField
                  question={q}
                  value={answers[q.id]}
                  onChange={(v) => setAns(q.id, v)}
                  isAssignment={isAssignment}
                />
              )}
            </CardContent>
          </Card>
        ))}

        {exam.require_signature && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Sahihi yako</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="border-2 border-dashed rounded bg-white">
                <SignatureCanvas
                  ref={sigRef}
                  canvasProps={{ width: 500, height: 150, className: "w-full" }}
                />
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => sigRef.current?.clear()}
              >
                Futa Sahihi
              </Button>
            </CardContent>
          </Card>
        )}

        {!isAssignment && questions.length > 0 && unansweredCount > 0 && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700">
            Bado hujajibu maswali <b>{unansweredCount}</b>. Unaweza kuwasilisha, lakini maswali hayo
            yatapata alama 0.
          </div>
        )}

        {hold && (
          <div
            role="alert"
            className="rounded-2xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            <p className="flex items-center gap-2 font-bold">
              <Users className="h-4 w-4 shrink-0" /> {hold.title}
            </p>
            <p className="mt-1 text-xs font-medium opacity-90">{hold.detail}</p>
            <p className="mt-1.5 text-xs font-semibold">
              Kitufe cha kutuma kitafunguka mara tatizo linapotulia.
            </p>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            onClick={() => setPreviewOpen(true)}
            className="flex-1 rounded-xl"
            size="lg"
          >
            <Eye className="mr-2 h-4 w-4" /> Hakiki Majibu Kabla
          </Button>
          <Button
            onClick={() => {
              setAckOwn(false);
              setAckUnanswered(false);
              setConfirmOpen(true);
            }}
            disabled={submitting || !!hold}
            size="lg"
            className="group relative flex-1 overflow-hidden rounded-xl bg-gradient-to-br from-primary via-primary to-primary/85 font-bold shadow-[0_1px_2px_-1px_rgb(var(--shadow-brand)/0.4),0_14px_32px_-16px_rgb(var(--shadow-brand)/0.65)] transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:shadow-[0_2px_4px_-1px_rgb(var(--shadow-brand)/0.45),0_20px_40px_-18px_rgb(var(--shadow-brand)/0.7)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <span className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
            {submitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Inatuma…
              </>
            ) : (
              <>
                <Send className="mr-2 h-4 w-4" /> Tuma Majibu
              </>
            )}
          </Button>
        </div>

        {/* The confirmation the owner asked for: nothing is sent until the student
            says the answers are theirs and complete. The dialog states what will
            happen and, when questions are blank, names them instead of only
            counting them — "swali 3, 7" is actionable, "2 hazijajibiwa" is not. */}
        <Dialog
          open={confirmOpen}
          onOpenChange={(open) => {
            if (!open) {
              setConfirmOpen(false);
              setAutoSubmitIn(null);
              gradingRef.current = null;
              // Closing is a decision not to send, so the agreements must not
              // survive to the next attempt: a pre-ticked "these answers are
              // mine" is not an agreement.
              setAckOwn(false);
              setAckUnanswered(false);
            }
          }}
        >
          <DialogContent className="dialog-fit-viewport flex max-w-md flex-col gap-0 overflow-hidden p-0">
            <DialogHeader className="shrink-0 border-b border-border px-4 py-3 text-left sm:px-6 sm:py-4">
              <DialogTitle className="flex items-center gap-2 pr-8 text-base sm:text-lg">
                <ShieldCheck className="h-5 w-5 shrink-0 text-primary" /> Thibitisha Kutuma
              </DialogTitle>
            </DialogHeader>

            {autoSubmitIn == null ? (
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4">
                <p className="text-sm text-muted-foreground">
                  Mtihani utatumwa mara moja na hautaweza kuubadilisha baadaye.
                </p>
                <div className="rounded-xl border border-border bg-muted/40 p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Umejibu</span>
                    <span className="font-bold tabular-nums">
                      {answeredCount} / {questions.length}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-500"
                      style={{
                        width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>

                <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={ackOwn}
                    onChange={(e) => setAckOwn(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-primary/60 accent-primary"
                  />
                  <span className="min-w-0 break-words">
                    <span className="font-semibold">Majibu haya ni yangu mwenyewe.</span>{" "}
                    <span className="text-muted-foreground">
                      Nimeyajibu bila msaada wa mtu mwingine, na ninathibitisha kuwa nimekamilisha
                      kazi hii.
                    </span>
                  </span>
                </label>

                {unansweredCount > 0 && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                    <p className="font-semibold">
                      Bado {unansweredCount}{" "}
                      {unansweredCount === 1 ? "swali halijajibiwa" : "maswali hayajajibiwa"}:
                    </p>
                    <p className="mt-1 font-mono text-[11px] leading-relaxed">
                      {unansweredNumbers.map((n) => `Swali ${n}`).join(" · ")}
                    </p>
                    <p className="mt-1.5">
                      Swali tupu linapata alama 0. Rudia kuyajibu kwanza, au thibitisha kuwa unataka
                      kutuma hivi.
                    </p>
                    <label className="mt-2 flex cursor-pointer items-start gap-2 font-semibold">
                      <input
                        type="checkbox"
                        checked={ackUnanswered}
                        onChange={(e) => setAckUnanswered(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-600/60 accent-amber-600"
                      />
                      <span className="min-w-0 break-words">
                        Ndiyo, nataka kutuma maswali {unansweredCount} bila jibu
                      </span>
                    </label>
                  </div>
                )}
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 text-center sm:px-6">
                <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border-4 border-primary/20 bg-primary/5">
                  <span className="font-display text-3xl font-black tabular-nums text-primary">
                    {autoSubmitIn}
                  </span>
                </div>
                <div>
                  <p className="font-semibold">
                    {autoSubmitIn > 0 ? "Mtihani unatumwa…" : "Inatuma majibu…"}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {autoSubmitIn > 0
                      ? "Bonyeza «Simamisha» kama unahitaji kuangalia majibu yako tena."
                      : "Tafadhali subiri, usifunge ukurasa huu."}
                  </p>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-1000 ease-linear"
                    style={{ width: `${((5 - autoSubmitIn) / 5) * 100}%` }}
                  />
                </div>
              </div>
            )}

            <DialogFooter className="shrink-0 flex-col gap-2 border-t border-border px-4 py-3 sm:flex-row sm:px-6 sm:py-4">
              {autoSubmitIn == null ? (
                <>
                  {/* A disabled button with no reason reads as a broken button. On a
                      small phone the box it is waiting for can be scrolled out of
                      sight, so the footer says which one. */}
                  {(!ackOwn || (unansweredCount > 0 && !ackUnanswered)) && (
                    <p className="order-first w-full text-center text-[11px] leading-snug text-muted-foreground sm:order-none sm:w-auto sm:flex-1 sm:text-left">
                      {!ackOwn
                        ? "Weka tiki kwenye «Majibu haya ni yangu mwenyewe»."
                        : "Weka tiki kwenye «Ndiyo, nataka kutuma maswali bila jibu»."}
                    </p>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setConfirmOpen(false);
                      setAckOwn(false);
                      setAckUnanswered(false);
                    }}
                    className="w-full rounded-xl sm:flex-1"
                  >
                    Rudi kwenye majibu
                  </Button>
                  <Button
                    type="button"
                    disabled={!ackOwn || (unansweredCount > 0 && !ackUnanswered)}
                    onClick={() => {
                      // Start marking now, not when the countdown ends: the five
                      // seconds the student is watching are the five seconds the
                      // AI gets, so the paper is ready the moment the clock hits
                      // zero. A failure here is not fatal — `doSubmit` calls
                      // `gradeAll` again when the ref is empty.
                      gradingRef.current = gradeAll();
                      gradingRef.current.catch(() => {
                        gradingRef.current = null;
                      });
                      setAutoSubmitIn(5);
                    }}
                    className="w-full rounded-xl bg-gradient-to-br from-primary to-primary/85 font-bold sm:flex-1"
                  >
                    <Send className="mr-2 h-4 w-4" /> Ndiyo, tuma
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    // Cancelling means the student is going back to the answers,
                    // so marks taken a moment ago may already be stale. Drop
                    // them rather than save a paper marked against older answers.
                    gradingRef.current = null;
                    setAutoSubmitIn(null);
                  }}
                  disabled={autoSubmitIn <= 0}
                  className="w-full rounded-xl"
                >
                  Simamisha kutuma
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
          <DialogContent className="dialog-fit-viewport max-w-3xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Eye className="h-5 w-5 text-primary" /> Hakiki Majibu Yako
              </DialogTitle>
            </DialogHeader>
            <div className="text-xs text-muted-foreground mb-2">
              <b>{student.full_name}</b> • {student.reg_no} • {student.semina} •{" "}
              {student.student_group}
              {(student.course || student.study_year || student.academic_year) && (
                <span className="block mt-0.5">
                  {student.course}
                  {formatAcademicSummary(student) && (
                    <>
                      {student.course ? " • " : ""}
                      {formatAcademicSummary(student)}
                    </>
                  )}
                </span>
              )}
            </div>
            <div className="space-y-3">
              {questions.map((q, i) => {
                const a = answers[q.id];
                return (
                  <div key={q.id} className="rounded-lg border p-3 bg-muted/20">
                    <div className="text-[11px] font-bold text-primary mb-1">
                      {isAssignment ? "Assignment" : `Question ${i + 1}`}
                      {` • ${q.points} ${q.points === 1 ? "mark" : "marks"}`}
                    </div>
                    <div className="text-sm font-semibold mb-2">{q.body}</div>
                    <div className="text-sm bg-card rounded p-2 border-l-4 border-primary prose prose-sm dark:prose-invert max-w-none">
                      {q.question_type === "short_answer" && typeof a === "string" ? (
                        a ? (
                          <div dangerouslySetInnerHTML={{ __html: a }} />
                        ) : (
                          <em className="text-muted-foreground">(no answer)</em>
                        )
                      ) : a != null && formatAnswerForPaper(q.question_type, a) ? (
                        <span>{formatAnswerForPaper(q.question_type, a)}</span>
                      ) : (
                        <em className="text-muted-foreground">(no answer)</em>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <DialogFooter className="flex-col sm:flex-row gap-2 mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPreviewOpen(false)}
                className="flex-1"
              >
                Rudi kwenye majibu
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setPreviewOpen(false);
                  setAckUnanswered(false);
                  setConfirmOpen(true);
                }}
                disabled={submitting}
                className="flex-1 rounded-xl bg-gradient-to-br from-primary to-primary/85 font-bold"
              >
                Wasilisha Sasa
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>

      {/* Phones only: the two actions that matter, within reach of a thumb
          instead of a screenful of scrolling. `sm` keeps the desktop layout as
          it was, where both buttons already sit at the end of the paper. */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur sm:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center gap-2 px-3 py-2">
          <span className="shrink-0 text-[11px] font-bold tabular-nums text-muted-foreground">
            {answeredCount}/{questions.length}
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => setPreviewOpen(true)}
            className="h-11 flex-1 rounded-xl text-sm"
          >
            <Eye className="mr-1.5 h-4 w-4" /> Hakiki
          </Button>
          <Button
            type="button"
            onClick={() => {
              setAckOwn(false);
              setAckUnanswered(false);
              setConfirmOpen(true);
            }}
            disabled={submitting || !!hold}
            className="h-11 flex-1 rounded-xl text-sm font-bold"
          >
            {submitting ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Send className="mr-1.5 h-4 w-4" />
            )}
            Tuma
          </Button>
        </div>
      </div>
    </div>
  );
}
