import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { prepareUpload } from "@/lib/uploadGuard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FilePreview } from "@/components/FilePreview";
import { toast } from "@/lib/toast";
import { confirmAction } from "@/lib/alerts";
import {
  FileText,
  ExternalLink,
  Trash2,
  Upload,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Lock,
  LockOpen,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ACADEMIC_YEARS, STUDY_YEARS, SEMESTERS, isSemesterActive } from "@/lib/academicTargeting";
import { isMissingColumnError } from "@/lib/studentProfile";
import { GROUP_SUBMISSION_STATUS } from "@/lib/groupAssignmentSubmission";
import { AssignmentKindSelect } from "@/components/AssignmentKindSelect";
import {
  DEFAULT_ASSIGNMENT_KIND,
  assignmentKindFromUploadedBy,
  assignmentKindLabel,
  encodeAssignmentKind,
  type AssignmentKind,
} from "@/lib/assignmentKind";

export const Route = createFileRoute("/admin/pdf")({ component: Page });

function Page() {
  const [subs, setSubs] = useState<any[]>([]);
  const [exams, setExams] = useState<any[]>([]);
  const [grading, setGrading] = useState<any | null>(null);
  /**
   * The submission whose work is shown inline, in the list itself.
   *
   * One at a time on purpose: every open preview is a live pdfjs document with
   * its own canvases, and expanding a whole page of submissions at once would
   * be the memory blow-up the lazy page drawing exists to avoid. The admin
   * still gets the work on the page, without a dialog or a new tab.
   */
  const [openId, setOpenId] = useState<string | null>(null);
  /**
   * Whether the first work has been opened on its own yet.
   *
   * Only the first load may auto-open: a later `load()` (after saving a grade)
   * must not reopen a preview the admin deliberately closed.
   */
  const autoOpenedRef = useRef(false);
  const [uploadFor, setUploadFor] = useState<string>("");
  const [pdfTitle, setPdfTitle] = useState("");
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [examPdfs, setExamPdfs] = useState<any[]>([]);
  const [assignmentText, setAssignmentText] = useState("");
  const [correctAnswer, setCorrectAnswer] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [points, setPoints] = useState(100);
  const [targetStudyYear, setTargetStudyYear] = useState("all");
  const [targetAcademicYear, setTargetAcademicYear] = useState("all");
  const [targetSemester, setTargetSemester] = useState("all");
  /** "assignment" = kazi ya nyumbani, "semester" = swali la mtihani (PDF). */
  const [paperKind, setPaperKind] = useState<"assignment" | "semester">("assignment");
  /** Which of the three kinds the open assignment is. */
  const [assignmentKind, setAssignmentKind] = useState<AssignmentKind>("presentation_group");

  const isAssignment = paperKind === "assignment";

  const load = async () => {
    const [{ data: s }, { data: e }, { data: ep }] = await Promise.all([
      supabase
        .from("pdf_submissions" as any)
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("exams")
        .select("id,title,test_number")
        .order("created_at", { ascending: false }),
      supabase
        .from("exam_pdfs" as any)
        .select("*")
        .order("created_at", { ascending: false }),
    ]);
    // A group's work is a `pdf_submissions` row too, but it belongs to the whole
    // group and is reviewed on /admin/group-assignments. Keeping it out of this
    // list stops one group's file appearing as if one student sent it.
    const rows = ((s as any[]) || []).filter((r) => r.status !== GROUP_SUBMISSION_STATUS);
    setSubs(rows);
    // Open the first work straight away: the owner asked for the file to be
    // there when the page opens, not one click later. Only the first, because
    // each open preview is a live pdfjs document with its own canvases, and
    // only on the first load, so a save does not reopen a closed preview.
    if (!autoOpenedRef.current) {
      autoOpenedRef.current = true;
      const first = rows.find((r) => r.file_url);
      if (first) setOpenId(first.id);
    }
    setExams(e || []);
    setExamPdfs((ep as any[]) || []);
  };
  useEffect(() => {
    load();
  }, []);

  const saveGrade = async () => {
    if (!grading) return;
    const { error } = await supabase
      .from("pdf_submissions" as any)
      .update({
        score: Number(grading.score) || 0,
        max_score: Number(grading.max_score) || 100,
        feedback: grading.feedback || "",
        status: "graded",
        teacher_confirmed: true,
        graded_at: new Date().toISOString(),
      })
      .eq("id", grading.id);
    if (error) toast.error(error.message);
    else {
      toast.success("Imehifadhiwa");
      setGrading(null);
      load();
    }
  };

  const confirmAi = async (s: any) => {
    await supabase
      .from("pdf_submissions" as any)
      .update({
        score: s.ai_suggested_score,
        max_score: s.max_score || 100,
        feedback: s.ai_suggested_feedback,
        status: "graded",
        teacher_confirmed: true,
        graded_at: new Date().toISOString(),
      })
      .eq("id", s.id);
    toast.success("Umethibitisha alama ya AI");
    load();
  };

  const del = async (id: string) => {
    if (!(await confirmAction("Futa jibu hili?", "Haitarudishwa."))) return;
    await supabase
      .from("pdf_submissions" as any)
      .delete()
      .eq("id", id);
    load();
  };

  const delPdf = async (id: string) => {
    if (!(await confirmAction("Futa kazi/PDF hii?", "Haitarudishwa."))) return;
    await supabase
      .from("exam_pdfs" as any)
      .delete()
      .eq("id", id);
    load();
  };

  /**
   * Closes or reopens an assignment for the students.
   *
   * Closing is `active = false`, which every student screen already reads; the
   * row is not deleted, so the work, its submissions and its marks stay where
   * they are and the assignment can be opened again.
   */
  const setAssignmentOpen = async (row: any, open: boolean) => {
    if (
      !open &&
      !(await confirmAction(
        "Funga kazi hii?",
        "Wanafunzi hawataweza kuwasilisha kazi hii tena. Unaweza kuifungua tena baadaye.",
      ))
    ) {
      return;
    }
    const { error } = await supabase
      .from("exam_pdfs" as any)
      .update({ active: open })
      .eq("id", row.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(
      open ? "Kazi imefunguliwa tena" : "Kazi imefungwa — wanafunzi hawawezi kuwasilisha",
    );
    load();
  };

  const uploadExamPdf = async () => {
    if (!pdfTitle) {
      toast.error(isAssignment ? "Andika jina la assignment" : "Andika jina la swali");
      return;
    }
    if (isAssignment && !assignmentText && !pdfFile) {
      toast.error("Andika swali AU pakia PDF ya maswali");
      return;
    }
    if (!isAssignment && !pdfFile) {
      toast.error("Pakia PDF ya maswali");
      return;
    }
    if (pdfFile && pdfFile.type !== "application/pdf") {
      toast.error("Faili lazima iwe PDF");
      return;
    }
    let ready = pdfFile;
    if (pdfFile) {
      const prepared = await prepareUpload(pdfFile, { compress: false });
      if (!prepared.ok) {
        toast.error(prepared.message);
        return;
      }
      ready = prepared.file;
    }
    setUploading(true);
    let fileUrl = "";
    let fileName = "";
    if (ready) {
      const folder = isAssignment ? "assignments" : "semester";
      const path = `exam-pdfs/${folder}/${Date.now()}-${ready.name}`;
      const { error: upErr } = await supabase.storage
        .from("exam-media")
        .upload(path, ready, { contentType: "application/pdf" });
      if (upErr) {
        setUploading(false);
        toast.error(upErr.message);
        return;
      }
      const { data: pub } = supabase.storage.from("exam-media").getPublicUrl(path);
      fileUrl = pub.publicUrl;
      fileName = ready.name;
    }
    const base: Record<string, unknown> = {
      exam_id: uploadFor || null,
      title: pdfTitle,
      file_url: fileUrl,
      file_name: fileName,
      // The kind of assignment rides here: the live project cannot add a column
      // to `exam_pdfs`, and this one had a constant "admin" and no readers.
      uploaded_by: encodeAssignmentKind(assignmentKind),
      is_assignment: isAssignment,
      active: true,
      target_study_year: targetStudyYear === "all" ? null : Number(targetStudyYear),
      target_academic_year: targetAcademicYear === "all" ? null : targetAcademicYear,
    };
    const detail: Record<string, unknown> = {
      ...base,
      assignment_text: assignmentText || null,
      correct_answer: correctAnswer || null,
      due_at: dueAt ? new Date(dueAt).toISOString() : null,
      points: Number(points) || 100,
      target_semester: targetSemester === "all" ? null : targetSemester,
    };
    let { error: insErr } = await (supabase as any).from("exam_pdfs").insert(detail);
    if (insErr && isMissingColumnError(insErr)) {
      // target_semester arrives with the stats/semester migration.
      const { target_semester: _drop, ...withoutSemester } = detail;
      const retry = await (supabase as any).from("exam_pdfs").insert(withoutSemester);
      insErr = retry.error;
    }
    setUploading(false);
    if (insErr) {
      toast.error(insErr.message);
      return;
    }
    toast.success(isAssignment ? "Kazi imepandishwa" : "Swali la semester limepakiwa");
    setPdfFile(null);
    setPdfTitle("");
    setAssignmentText("");
    setCorrectAnswer("");
    setDueAt("");
    setPoints(100);
    setTargetStudyYear("all");
    setTargetAcademicYear("all");
    setTargetSemester("all");
    setAssignmentKind(DEFAULT_ASSIGNMENT_KIND);
    load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">
          {isAssignment
            ? "📝 Assignment — Sehemu Tofauti na Mtihani"
            : "📄 Maswali ya Semester (PDF)"}
        </h2>
        <div className="flex rounded-lg border p-1 text-sm">
          {(
            [
              { key: "assignment", label: "📝 Kazi (Assignment)" },
              { key: "semester", label: "📄 Swali la Semester" },
            ] as const
          ).map((k) => (
            <button
              key={k.key}
              type="button"
              onClick={() => setPaperKind(k.key)}
              className={`rounded-md px-3 py-1.5 font-bold transition-colors ${paperKind === k.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Upload className="h-4 w-4" />{" "}
            {isAssignment ? "Unda Assignment Mpya" : "Pakia Swali la Semester"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {isAssignment
              ? "Kazi ya nyumbani — itaonekana home page; wanafunzi watapakia majibu; AI itakagua."
              : 'Swali la mtihani kama PDF — litaonekana kwenye ukurasa wa "Maswali ya Semester" kwa wanafunzi wa semester uliyochagua.'}
          </p>
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <Label>Unganisha na Mtihani (hiari)</Label>
              <select
                className="w-full border rounded-md px-3 py-2 bg-background"
                value={uploadFor}
                onChange={(e) => setUploadFor(e.target.value)}
              >
                <option value="">Assignment pekee (haihusiani na mtihani)</option>
                {exams.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.test_number ? `Test ${e.test_number} — ` : ""}
                    {e.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Jina la Kazi/PDF</Label>
              <Input
                value={pdfTitle}
                onChange={(e) => setPdfTitle(e.target.value)}
                placeholder="Mfano: Kazi 1 — Hijrah"
              />
            </div>
          </div>
          {isAssignment && (
            <>
              <div>
                <Label htmlFor="assignment-kind">Aina ya Kazi</Label>
                <AssignmentKindSelect
                  id="assignment-kind"
                  value={assignmentKind}
                  onChange={setAssignmentKind}
                  className="mt-1"
                />
              </div>
              <div>
                <Label>Swali / Maelekezo</Label>
                <Textarea
                  rows={3}
                  value={assignmentText}
                  onChange={(e) => setAssignmentText(e.target.value)}
                  placeholder="Mfano: Andika kwa kifupi historia ya Hijrah..."
                />
              </div>
              <div>
                <Label>Jibu Sahihi (AI itatumia kupima)</Label>
                <Textarea
                  rows={3}
                  value={correctAnswer}
                  onChange={(e) => setCorrectAnswer(e.target.value)}
                  placeholder="Muhtasari wa jibu sahihi..."
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Tarehe ya Mwisho</Label>
                  <Input
                    type="datetime-local"
                    value={dueAt}
                    onChange={(e) => setDueAt(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Alama za Juu</Label>
                  <Input
                    type="number"
                    value={points}
                    onChange={(e) => setPoints(Number(e.target.value))}
                  />
                </div>
              </div>
            </>
          )}
          <div className="grid md:grid-cols-3 gap-3">
            <div>
              <Label>Semester</Label>
              <Select value={targetSemester} onValueChange={setTargetSemester}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semester zote</SelectItem>
                  {SEMESTERS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                      {!isSemesterActive(s) && " (bado)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Mwaka wa Masomo</Label>
              <Select value={targetStudyYear} onValueChange={setTargetStudyYear}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Miaka yote</SelectItem>
                  {STUDY_YEARS.map((year) => (
                    <SelectItem key={year} value={String(year)}>
                      Mwaka wa {year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Mwaka wa Kitaaluma</Label>
              <Select value={targetAcademicYear} onValueChange={setTargetAcademicYear}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Miaka yote</SelectItem>
                  {ACADEMIC_YEARS.map((year) => (
                    <SelectItem key={year} value={year}>
                      {year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <Label>{isAssignment ? "PDF ya Maswali (hiari)" : "PDF ya Maswali (lazima)"}</Label>
            <Input
              type="file"
              accept="application/pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
            />
          </div>
          <Button onClick={uploadExamPdf} disabled={uploading} className="w-full">
            {uploading ? "Inapakia..." : isAssignment ? "Pandisha Kazi" : "Pakia Swali la Semester"}
          </Button>
          {examPdfs.length > 0 && (
            <div className="pt-3 border-t">
              <p className="text-xs font-bold mb-2">Kazi/PDF zilizopo ({examPdfs.length})</p>
              <ul className="space-y-1">
                {examPdfs.map((p) => {
                  const closed = p.active === false;
                  return (
                    <li
                      key={p.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-sm transition-colors ${
                        closed
                          ? "border-slate-700/40 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-white"
                          : "border-border bg-card hover:border-primary/40 hover:shadow-sm"
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-semibold">
                            {p.is_assignment ? "📝" : "📄"} {p.title}
                          </span>
                          {p.is_assignment && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                closed
                                  ? "bg-white/15 text-white ring-1 ring-white/25"
                                  : "bg-primary/10 text-primary"
                              }`}
                            >
                              {closed ? "Imefungwa" : "Wazi"}
                            </span>
                          )}
                        </span>
                        <span
                          className={`mt-0.5 block text-[10px] font-bold ${
                            closed ? "text-white/70" : "text-primary"
                          }`}
                        >
                          {p.is_assignment ? `KAZI • ${p.points}p` : "SWALI LA SEMESTER"} • Mwaka{" "}
                          {p.target_study_year || "yote"}
                          {p.target_semester ? ` • ${p.target_semester}` : ""} •{" "}
                          {p.target_academic_year || "yote"}
                        </span>
                        {p.is_assignment && (
                          <span
                            className={`text-[10px] font-bold ${
                              closed ? "text-white/60" : "text-violet-700 dark:text-violet-300"
                            }`}
                          >
                            {assignmentKindLabel(assignmentKindFromUploadedBy(p.uploaded_by))}
                          </span>
                        )}
                      </span>

                      <div className="flex shrink-0 items-center gap-1">
                        {p.is_assignment && (
                          <Button
                            size="sm"
                            variant={closed ? "default" : "outline"}
                            className={`h-7 gap-1 px-2 text-[11px] font-bold ${
                              closed
                                ? "bg-white text-slate-900 hover:bg-white/90"
                                : "border-slate-300"
                            }`}
                            onClick={() => setAssignmentOpen(p, closed)}
                            title={closed ? "Fungua kazi kwa wanafunzi" : "Funga kazi"}
                          >
                            {closed ? (
                              <>
                                <LockOpen className="h-3 w-3" /> Fungua
                              </>
                            ) : (
                              <>
                                <Lock className="h-3 w-3" /> Funga
                              </>
                            )}
                          </Button>
                        )}
                        {p.file_url && (
                          <a
                            href={p.file_url}
                            target="_blank"
                            rel="noreferrer"
                            className={`flex items-center gap-1 text-xs ${
                              closed ? "text-white/80" : "text-primary"
                            }`}
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className={`h-6 px-2 ${closed ? "text-white/80 hover:bg-white/10 hover:text-white" : ""}`}
                          onClick={() => delPdf(p.id)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <FileText className="h-4 w-4" /> Majibu ya Wanafunzi — {subs.length}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {subs.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">
              Hakuna kazi iliyopakiwa bado.
            </p>
          ) : (
            <ul className="space-y-2">
              {subs.map((s) => {
                const exam = exams.find((e) => e.id === s.exam_id);
                return (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 p-3 bg-muted/40 rounded-lg"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold truncate">
                        {s.full_name}{" "}
                        <span className="text-xs text-muted-foreground">({s.reg_no})</span>
                      </div>
                      <div className="text-xs text-muted-foreground truncate">
                        {exam?.test_number ? `Test ${exam.test_number} — ` : ""}
                        {exam?.title || "—"} • {s.semina} • {s.student_group}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(s.created_at).toLocaleString("sw-TZ")}
                      </div>
                      {s.ai_suggested_feedback && !s.teacher_confirmed && (
                        <div className="text-[11px] mt-1 p-2 rounded bg-primary/10 border-l-2 border-primary flex items-start gap-1">
                          <Sparkles className="h-3 w-3 text-primary shrink-0 mt-0.5" />
                          <span>
                            <b>
                              AI ({Number(s.ai_suggested_score || 0).toFixed(0)}/
                              {s.max_score || 100}):
                            </b>{" "}
                            {s.ai_suggested_feedback}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {s.teacher_confirmed || s.status === "graded" ? (
                        <span className="text-xs bg-emerald-500/20 text-emerald-700 px-2 py-1 rounded font-bold">
                          {s.score}/{s.max_score}
                        </span>
                      ) : (
                        <span className="text-xs bg-yellow-500/20 text-yellow-700 px-2 py-1 rounded">
                          Subiri
                        </span>
                      )}
                      <a href={s.file_url} target="_blank" rel="noreferrer">
                        <Button size="sm" variant="outline">
                          <ExternalLink className="h-3 w-3 mr-1" /> Fungua
                        </Button>
                      </a>
                      {s.file_url && (
                        <Button
                          size="sm"
                          variant="outline"
                          aria-expanded={openId === s.id}
                          onClick={() => setOpenId((cur) => (cur === s.id ? null : s.id))}
                        >
                          {openId === s.id ? (
                            <>
                              <ChevronUp className="h-3 w-3 mr-1" /> Ficha
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3 w-3 mr-1" /> Onyesha hapa
                            </>
                          )}
                        </Button>
                      )}
                      {s.ai_suggested_score != null && !s.teacher_confirmed && (
                        <Button size="sm" variant="secondary" onClick={() => confirmAi(s)}>
                          <Sparkles className="h-3 w-3 mr-1" /> Thibitisha AI
                        </Button>
                      )}
                      <Button
                        size="sm"
                        onClick={() =>
                          setGrading({
                            ...s,
                            score: s.score ?? s.ai_suggested_score ?? "",
                            max_score: s.max_score ?? 100,
                            feedback: s.feedback ?? s.ai_suggested_feedback ?? "",
                          })
                        }
                      >
                        Sahihisha
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => del(s.id)}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>

                    {openId === s.id && s.file_url && (
                      <div className="w-full pt-1">
                        <FilePreview src={s.file_url} fileName={s.file_name} height={480} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!grading} onOpenChange={(o) => !o && setGrading(null)}>
        <DialogContent className="dialog-fit-viewport flex max-w-3xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 border-b border-border px-6 py-4">
            <DialogTitle>Sahihisha — {grading?.full_name}</DialogTitle>
          </DialogHeader>
          {grading && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">
              {grading.file_url ? (
                <FilePreview
                  src={grading.file_url}
                  fileName={grading.file_name}
                  height={360}
                  expand
                />
              ) : (
                <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  Kazi hii haikuwa na faili.
                </p>
              )}
              {grading.ai_suggested_feedback && (
                <div className="text-xs p-2 rounded bg-primary/10 border border-primary/30">
                  <b className="inline-flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> Pendekezo la AI:
                  </b>{" "}
                  {grading.ai_suggested_feedback}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Alama</Label>
                  <Input
                    type="number"
                    value={grading.score}
                    onChange={(e) => setGrading({ ...grading, score: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Jumla</Label>
                  <Input
                    type="number"
                    value={grading.max_score}
                    onChange={(e) => setGrading({ ...grading, max_score: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label>Maoni</Label>
                <Textarea
                  rows={4}
                  value={grading.feedback}
                  onChange={(e) => setGrading({ ...grading, feedback: e.target.value })}
                />
              </div>
              <Button className="w-full" onClick={saveGrade}>
                Hifadhi Alama
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
