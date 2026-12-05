import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { alertSuccess, alertWarning } from "@/lib/alerts";
import {
  UserCog,
  Clock,
  Search,
  ArrowLeft,
  ArrowRight,
  Loader2,
  Lock,
  Unlock,
  AlertTriangle,
  CheckCircle2,
  Users,
  LayoutGrid,
  Save,
} from "lucide-react";
import { findStudentsByQueryDetailed } from "@/lib/studentSearch";
import { DB_DOWN_MESSAGE } from "@/lib/dbStatus";
import { StudentMatchesPicker } from "@/components/StudentMatchesPicker";
import { updateStudentProfile } from "@/lib/studentProfile";
import { retryWithoutMissingColumns } from "@/lib/schema-retry";
import { CURRENT_ACADEMIC_YEAR, SEMESTERS, isSemesterActive } from "@/lib/academicTargeting";
import { DEFAULT_PROGRAM_YEARS, studyYearFromReg } from "@/lib/studyYear";
import { useI18n } from "@/lib/i18n";
import { loadDirectory } from "@/lib/directory";
import { assignStudentGroup, consumeStudentEdit, saveStudentSeat } from "@/lib/groupRoster";
import {
  GROUP_NAMES,
  REGISTERING_COHORT,
  SEMINARS,
  isCurrentSeminar,
  isInCohort,
  normalizeGender,
  openGroupNamesFor,
  openSeatsForCohort,
} from "@/lib/groupAssignment";
import { invalidateRosterCache, useRoster } from "@/lib/useRoster";
import { GroupRosterView } from "@/components/GroupRosterView";
import { OpenSeatsPanel } from "@/components/OpenSeatsPanel";
import {
  canEdit,
  hasGrant,
  isEditSpent,
  requestHistory,
  unlockedAtFor,
  usedAtFor,
} from "@/lib/editPermission";
import { FIELD_LABELS } from "@/lib/requestDiff";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { storageGet, storageSet } from "@/lib/safe-storage";

export const Route = createFileRoute("/student")({
  component: Page,
  head: () => ({
    meta: [
      { title: "Update Taarifa — Islamic Studies Test" },
      {
        name: "description",
        content: "Update taarifa zako na wasilisha changamoto kwa wanafunzi wa Islamic Studies.",
      },
      { property: "og:title", content: "Update Taarifa — Islamic Studies Test" },
    ],
  }),
});

function Page() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<any>(null);
  const [courseList, setCourseList] = useState<string[]>([]);
  // The programme length, so a derived study year is clamped to it rather than reading
  // as year 12 for a student admitted years ago.
  const [programYears, setProgramYears] = useState<number>(DEFAULT_PROGRAM_YEARS);
  const [reg, setReg] = useState("");
  const [student, setStudent] = useState<any>(null);
  const [matches, setMatches] = useState<any[]>([]);
  // edit form. Semina and group live in their own state (editSemina/editGroup), and the
  // study year is derived from the Reg Namba, so there is nothing for the student to
  // choose here. Carrying seeded copies in this object is what once let the form submit
  // the student's own values as though they were corrections.
  const [edit, setEdit] = useState({
    new_reg_no: "",
    new_full_name: "",
    new_course: "",
    new_semester: "",
    new_academic_year: "",
    new_phone: "",
  });
  // 1 = Reg Namba, 2 = edit your details and pick your seminar and group,
  // 3 = see the group you landed in and finish.
  const [step, setStep] = useState(1);
  // The first thing on the page is a choice: look at which groups are still open, or go
  // straight to updating your own details. Students arriving to register want the list;
  // students who already have a seat want the form. One dropdown serves both.
  const [mode, setMode] = useState<"seats" | "update">("seats");
  const [editStatus, setEditStatus] = useState<any[]>([]);
  // The request history the student reads. `editStatus` is the same rows plus any grant the
  // admin left, which is what the unlock check reads.
  const [editHistory, setEditHistory] = useState<any[]>([]);
  // The student picks their own seminar and group. Seeded from their row on lookup.
  const [editSemina, setEditSemina] = useState("");
  const [editGroup, setEditGroup] = useState("");
  // Bumped after a save to remount the group card against the fresh roster.
  const [rosterEpoch, setRosterEpoch] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [askConfirm, setAskConfirm] = useState(false);

  useEffect(() => {
    supabase
      .from("app_settings")
      .select("*")
      .eq("id", 1)
      .single()
      .then(({ data }: { data: any }) => {
        setSettings(data);
        setCourseList((data?.course_list as string[]) || []);
        loadDirectory(data).then((dir) => {
          if (dir.courses.length) setCourseList(dir.courses);
        });
        setProgramYears(Number(data?.program_years) || DEFAULT_PROGRAM_YEARS);
      });
    const saved = storageGet("student_reg");
    if (saved) {
      setReg(saved);
      lookup(saved);
    }
  }, []);

  // Old bookmarks to /student#group-yangu still land on the group step of the
  // wizard, even though the header now points at /group.
  useEffect(() => {
    const openGroup = () => {
      if (window.location.hash === "#group-yangu") {
        setMode("update");
        setStep(2);
      }
    };
    openGroup();
    window.addEventListener("hashchange", openGroup);
    return () => window.removeEventListener("hashchange", openGroup);
  }, []);

  // The admin can open one student's form while Update Taarifa is off for everyone else.
  // The grant is `students.edit_unlocked_at`, read straight off the row the page already
  // loads; before `20261104120000_student_edit_grant.sql` is applied it is a
  // `profile_update_requests` row instead. `unlockedAtFor` reads whichever is present. A
  // grant is spent by the save, so this re-derives every time the student's rows are
  // re-read.
  const grantAt = unlockedAtFor(student, editStatus);
  const usedAt = usedAtFor(student);
  const editUnlocked = hasGrant({
    globallyEnabled: !!settings?.profile_edits_enabled,
    unlockedAt: grantAt,
  });
  const editable = canEdit({
    globallyEnabled: !!settings?.profile_edits_enabled,
    unlockedAt: grantAt,
    usedAt,
  });
  // The student has had their one correction and the admin has not opened the form again.
  // The form stays visible but closed, with the reason on it, rather than vanishing.
  const editSpent = isEditSpent({
    globallyEnabled: !!settings?.profile_edits_enabled,
    unlockedAt: grantAt,
    usedAt,
  });

  // The seats this year's cohort may still take. The same list the step-1 panel shows, so
  // the group picker below can mark a full group as closed instead of offering it.
  const { roster } = useRoster();
  const cohort = useMemo(
    () => ({ ...REGISTERING_COHORT, academicYear: CURRENT_ACADEMIC_YEAR }),
    [],
  );
  const openSeats = useMemo(() => openSeatsForCohort(roster, cohort), [roster, cohort]);
  // `null` means "this student is not in the year-2 cohort", in which case the picker keeps
  // every group, exactly as before. An array is the definitive open list for their seminar.
  const openGroupsMine = useMemo(
    () =>
      student && isInCohort(student, cohort)
        ? openGroupNamesFor(openSeats, editSemina, normalizeGender(student.gender))
        : null,
    [openSeats, editSemina, student, cohort],
  );

  /** Loads one student row into the form. Leaves the current step alone. */
  const fillForm = async (data: any) => {
    setStudent(data);
    setMatches([]);
    setReg(data.reg_no);
    setEdit({
      new_reg_no: data.reg_no,
      new_full_name: data.full_name,
      new_course: data.course || "",
      new_semester: data.semester || "",
      new_academic_year: CURRENT_ACADEMIC_YEAR,
      new_phone: data.phone || "",
    });
    storageSet("student_reg", data.reg_no);
    setEditSemina(data.semina || "");
    setEditGroup(data.student_group || "");
    const { data: reqs } = await (supabase as any)
      .from("profile_update_requests")
      .select("*")
      .eq("student_id", data.id)
      .order("created_at", { ascending: false });
    // A grant is an admin instruction, not a correction the student made, so it is kept out
    // of the history they read. It is still in `editStatus`'s source, which is what the
    // unlock check above reads.
    setEditStatus(reqs || []);
    setEditHistory(requestHistory(reqs || []));
  };

  const confirmStudent = async (data: any) => {
    await fillForm(data);
    setStep(2);
    // A student with no placement yet is filed in as soon as they confirm, so they are
    // never left looking at an empty group. Someone already seated is left alone: the
    // planner would re-run across the whole cohort, and a lookup should not reshuffle
    // anyone's seat.
    if (!data.semina || !data.student_group) void placeStudent(data.id);
  };

  /** Files one student into their seminar and gender-pure group. */
  const placeStudent = async (studentId: string) => {
    try {
      const outcome = await assignStudentGroup(studentId);
      if (outcome.me.semina || outcome.me.student_group) {
        invalidateRosterCache();
        setStudent((prev: any) =>
          prev && prev.id === studentId
            ? {
                ...prev,
                semina: outcome.me.semina ?? prev.semina,
                student_group: outcome.me.student_group ?? prev.student_group,
              }
            : prev,
        );
        setEditSemina((prev) => outcome.me.semina ?? prev);
        setEditGroup((prev) => outcome.me.student_group ?? prev);
        // The roster is rendered inside this same step, so remount it to pick up the
        // seat the student was just filed into.
        setRosterEpoch((n) => n + 1);
      }
    } catch {
      // A placement failure must not block the student from correcting their details.
    }
  };

  /**
   * What the confirmation dialog lists: every field the student actually changed, each
   * with the value it held before. Semina and group come first because they are the two
   * the student cannot fix themselves once the hour is up. An empty list still saves —
   * the point of the dialog is to confirm, not to require a change.
   */
  const changedRows = (() => {
    if (!student) return [] as { key: string; label: string; from: string; to: string }[];
    const rows = [
      { key: "semina", label: t("semina"), from: student.semina || "—", to: editSemina || "—" },
      {
        key: "group",
        label: t("group"),
        from: student.student_group || "—",
        to: editGroup || "—",
      },
      {
        key: "full_name",
        label: t("full_name"),
        from: student.full_name || "—",
        to: edit.new_full_name || "—",
      },
      {
        key: "reg_no",
        label: t("reg_number"),
        from: student.reg_no || "—",
        to: edit.new_reg_no || "—",
      },
      {
        key: "course",
        label: t("course"),
        from: student.course || "—",
        to: edit.new_course || "—",
      },
      {
        key: "semester",
        label: t("semester"),
        from: student.semester || "—",
        to: edit.new_semester || "—",
      },
      { key: "phone", label: t("phone"), from: student.phone || "—", to: edit.new_phone || "—" },
    ];
    return rows.filter((r) => r.from !== r.to);
  })();

  /**
   * Writes the student's seminar and group straight to their row. There is no window and
   * no lock: the student owns their seat, so a later change always takes effect. The
   * `group_confirmed_at` stamp is kept only as the marker the planner reads to leave a
   * student where they put themselves.
   */
  const saveSeat = async (): Promise<boolean> => {
    if (!student) return false;
    if (!editSemina || !editGroup) {
      toast.error(t("group_edit_help"));
      return false;
    }
    const err = await saveStudentSeat(student.id, editSemina, editGroup);
    if (err) {
      toast.error(err.message || "Imeshindikana kuhifadhi. Jaribu tena.");
      return false;
    }
    setStudent((prev: any) =>
      prev
        ? {
            ...prev,
            semina: editSemina,
            student_group: editGroup,
            group_confirmed_at: editUnlocked
              ? new Date().toISOString()
              : (prev.group_confirmed_at ?? new Date().toISOString()),
          }
        : prev,
    );
    invalidateRosterCache();
    setRosterEpoch((n) => n + 1);
    return true;
  };

  const lookup = async (r: string) => {
    if (!r) return;
    const { rows: found, dbDown } = await findStudentsByQueryDetailed(r);
    const results = found;
    if (dbDown) {
      toast.error(DB_DOWN_MESSAGE);
      return;
    }
    if (results.length === 0) {
      toast.error(t("not_found"));
      setStep(1);
      setStudent(null);
      setMatches([]);
      return;
    }
    if (results.length === 1) {
      confirmStudent(results[0]);
      return;
    }
    setStudent(null);
    setMatches(results);
    toast.info(t("your_details"));
  };

  // What the Reg Namba says the study year is. Shown read-only and used as the value the
  // request carries, so the student and the request agree without the student choosing.
  const autoYear = studyYearFromReg(
    edit.new_reg_no || student?.reg_no,
    CURRENT_ACADEMIC_YEAR,
    programYears,
  );

  /**
   * The one save on step 2. It writes the student's own corrections straight to their
   * row, then writes the seat. There is no approval step and no window: the student is
   * the only one who knows their own name, phone number and group, and an admin queue in
   * front of every typo fix was pure friction. The request row is still written, as
   * `approved`, so there is a record of who changed what and when.
   */
  /**
   * The one correction that never waits for the admin: the student's own name and Reg
   * Namba.
   *
   * Everything else on this form decides where the student sits or what they study, so it
   * stays behind the grant. A misspelt name or a wrong digit in the Reg Namba is a
   * different thing: it follows the student into every result sheet, and the only person
   * who can spot it is the one holding the phone. The RPC moves their earlier submissions
   * to the new Reg Namba in the same call, so a correction does not lose the results that
   * were recorded under the old one.
   */
  const saveIdentityOnly = async () => {
    if (!student) return;
    const newReg = (edit.new_reg_no || "").trim().toUpperCase();
    const newName = (edit.new_full_name || "").trim();
    if (!newReg || !newName) {
      toast.error(t("identity_required"));
      return;
    }
    if (newReg === student.reg_no && newName === student.full_name) {
      toast.info(t("nothing_changed"));
      return;
    }

    const changed: string[] = [];
    if (newReg !== student.reg_no) changed.push("reg_no");
    if (newName !== student.full_name) changed.push("full_name");

    setSubmitting(true);
    // The audit row is best effort: the correction must still save on a database where a
    // later column has not been added yet.
    await retryWithoutMissingColumns(
      {
        student_id: student.id,
        current_reg_no: student.reg_no,
        current_full_name: student.full_name,
        new_reg_no: newReg,
        new_full_name: newName,
        changed_fields: changed,
        status: "approved",
        reviewed_at: new Date().toISOString(),
        reason: null,
      },
      async (body) =>
        (await (supabase as any).from("profile_update_requests").insert(body)) as never,
    );

    const { error } = await (supabase as any).rpc("apply_profile_update", {
      p_student_id: student.id,
      p_new_reg_no: newReg,
      p_new_full_name: newName,
      p_new_semina: null,
      p_new_group: null,
    });
    setSubmitting(false);
    if (error) {
      toast.error(error.message || "Imeshindikana kuhifadhi. Jaribu tena.");
      return;
    }

    storageSet("student_reg", newReg);
    setReg(newReg);
    setStudent({ ...student, reg_no: newReg, full_name: newName });
    setEdit((e) => ({ ...e, new_reg_no: newReg, new_full_name: newName }));
    toast.success(t("identity_saved"));
  };

  const saveAndConfirm = async (): Promise<boolean> => {
    if (!student) return false;
    if (!editable) {
      toast.error(t("edits_disabled"));
      return false;
    }
    if (edit.new_semester && !isSemesterActive(edit.new_semester)) {
      toast.error(t("semester_inactive"));
      return false;
    }

    const newRegUp = edit.new_reg_no?.toUpperCase() || null;
    const newSemina = editSemina || null;
    const newGroup = editGroup || null;
    const courseNow = student.course || "";
    const semesterNow = student.semester || "";
    const phoneNow = student.phone || "";
    const seminaNow = student.semina || "";
    const groupNow = student.student_group || "";
    // The study year is read from the Reg Namba rather than asked for, so a Reg Namba
    // correction moves the year with it. `null` means the Reg Namba carries no year, so
    // the stored value stands.
    const regForYear = newRegUp || student.reg_no;
    const derivedYear = studyYearFromReg(regForYear, CURRENT_ACADEMIC_YEAR, programYears);
    const yearNow = student.study_year == null ? "" : String(student.study_year);

    const changed: string[] = [];
    if (newRegUp && newRegUp !== student.reg_no) changed.push("reg_no");
    if ((edit.new_full_name || "") !== (student.full_name || "")) changed.push("full_name");
    if ((edit.new_course || "") !== courseNow) changed.push("course");
    if ((edit.new_semester || "") !== semesterNow) changed.push("semester");
    if ((edit.new_phone || "") !== phoneNow) changed.push("phone");
    if (newSemina !== seminaNow) changed.push("semina");
    if (newGroup !== groupNow) changed.push("group");
    if (derivedYear != null && String(derivedYear) !== yearNow) changed.push("study_year");
    const has = (k: string) => changed.includes(k);

    setSubmitting(true);

    // Nothing to write. A first-time student still has a seat to open, and opening an
    // unchanged seat is the whole point of the press. A student who already has a seat has
    // nothing left to do, so they go straight to the last step. Either way the marker is
    // stamped, so a row that predates it stops reading as unplaced to the planner.
    if (changed.length === 0) {
      // A grant was issued so the student could correct something. If they press confirm
      // without changing anything, the grant is still spent — otherwise the door the admin
      // opened would stay open for a correction that was never made.
      if (editUnlocked) {
        await consumeStudentEdit(student.id);
        // Drop the grant row locally too, so the banner and the editable form go away on this
        // render rather than waiting for a reload.
        setEditStatus((prev) => requestHistory(prev));
      }
      const hadSeat = !!(student.semina && student.student_group);
      const saved = await saveSeat();
      setSubmitting(false);
      if (!saved) return false;
      if (hadSeat) toast.info(t("nothing_changed"));
      setStep(3);
      return true;
    }

    // The request row is the audit trail. `approved` from the start, because nothing is
    // waiting on an admin — the write below is the same act.
    const payload: Record<string, unknown> = {
      student_id: student.id,
      current_reg_no: student.reg_no,
      current_full_name: student.full_name,
      current_semina: seminaNow || null,
      current_student_group: groupNow || null,
      current_course: courseNow || null,
      current_study_year: student.study_year == null ? null : Number(student.study_year),
      current_semester: semesterNow || null,
      new_reg_no: has("reg_no") ? newRegUp : null,
      new_full_name: has("full_name") ? edit.new_full_name : null,
      new_semina: has("semina") ? newSemina : null,
      new_student_group: has("group") ? newGroup : null,
      new_course: has("course") ? edit.new_course : null,
      new_study_year: has("study_year") ? derivedYear : null,
      new_semester: has("semester") ? edit.new_semester : null,
      new_phone: has("phone") ? edit.new_phone : null,
      new_academic_year: CURRENT_ACADEMIC_YEAR,
      changed_fields: changed,
      reason: null,
      status: "approved",
      reviewed_at: new Date().toISOString(),
      placed_semina: has("semina") ? newSemina : null,
      placed_student_group: has("group") ? newGroup : null,
      placed_at: new Date().toISOString(),
    };

    // Columns added by later migrations. Until those run, drop them and still save.
    type InsertResult = { error: { message?: string } | null; data: unknown };
    const { last } = await retryWithoutMissingColumns(payload, async (body) => {
      const r = await (supabase as any)
        .from("profile_update_requests")
        .insert(body)
        .select()
        .single();
      return r as InsertResult;
    });
    if (last.error) {
      setSubmitting(false);
      toast.error(last.error.message || "Imeshindikana kuhifadhi. Jaribu tena.");
      return false;
    }

    // One RPC for reg/name. It moves the student's earlier submissions to the new Reg
    // Namba in the same transaction, which is why a Reg change needs no admin. Semina and
    // group are written separately below so a seat change is never gated by the RPC's own
    // lock rule.
    const { error: rpcErr } = await (supabase as any).rpc("apply_profile_update", {
      p_student_id: student.id,
      p_new_reg_no: has("reg_no") ? newRegUp : null,
      p_new_full_name: has("full_name") ? edit.new_full_name : null,
      p_new_semina: null,
      p_new_group: null,
    });
    if (rpcErr) {
      setSubmitting(false);
      toast.error(rpcErr.message || "Imeshindikana kuhifadhi. Jaribu tena.");
      return false;
    }

    // The RPC covers reg/name only, so the academic fields are written separately, and
    // only the ones the student actually changed. The seat is written by `saveSeat` below,
    // which also stamps the marker.
    const acad: Record<string, unknown> = {};
    if (has("course")) acad.course = edit.new_course;
    if (has("study_year")) acad.study_year = derivedYear;
    if (has("semester")) acad.semester = edit.new_semester;
    if (has("phone")) acad.phone = edit.new_phone;
    const { error: acadErr, dropped: acadDropped } =
      Object.keys(acad).length === 0
        ? { error: null, dropped: [] as string[] }
        : await updateStudentProfile(
            student.id,
            acad as Parameters<typeof updateStudentProfile>[1],
          );

    const newRef = newRegUp || student.reg_no;
    storageSet("student_reg", newRef);

    // Spend the chance. The student has edited and confirmed, so they may not edit again
    // until the admin or CR opens the form for them. This runs whether the door was opened
    // by a grant or by the cohort-wide switch: `consume_student_edit` clears the grant and
    // stamps `edit_used_at` in one call, which is what closes the cohort-wide switch for
    // this one student.
    await consumeStudentEdit(student.id);

    // Stamp the seat marker so the planner leaves the student where they put themselves.
    // A student who already has a stamp keeps it; a fresh seat gets one now.
    const seatSaved = await saveSeat();
    setSubmitting(false);

    // Re-read the row so the next step shows what was actually stored.
    const { data: refreshed } = await (supabase as any)
      .from("students")
      .select("*")
      .eq("reg_no", newRef)
      .limit(1)
      .maybeSingle();
    if (refreshed) await fillForm(refreshed);
    // The roster is rendered on step 3, so remount it to pick up the seat just written.
    setRosterEpoch((n) => n + 1);

    if (acadErr) {
      await alertWarning(
        "Taarifa za msingi zimehifadhiwa",
        "Baadhi ya sehemu hazikuhifadhiwa: " + acadErr.message,
      );
    } else if (acadDropped.length) {
      await alertWarning(
        "Imehifadhiwa",
        `${acadDropped.join(", ")} bado haijawashwa kwenye mfumo (admin aendeshe migrations zilizo kwenye supabase/migrations/).`,
      );
    } else if (seatSaved) {
      toast.success(t("group_confirmed_title"));
    } else {
      toast.success(t("saved_title"));
    }

    // The changes are in. Hand over to the last step, which shows the group the student
    // just landed in, the classmates sitting with them, and the one press that finishes.
    setStep(3);
    return true;
  };

  /**
   * The last press on step 3. The details and the seat are already written, so this only
   * reports what the student is left holding — the group and the classmates.
   */
  const finish = async () => {
    if (!student) return;
    setSubmitting(true);
    try {
      await alertSuccess(t("finish_title"), t("finish_body"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-primary/5 to-secondary/10">
      <SiteHeader />
      <main className="container mx-auto px-4 py-8 max-w-3xl space-y-5">
        <div className="relative overflow-hidden rounded-3xl border-2 border-primary/25 bg-gradient-to-br from-primary/12 via-card to-secondary/15 p-6 text-center shadow-lg">
          <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-primary/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -left-20 h-56 w-56 rounded-full bg-secondary/20 blur-3xl" />
          <div className="relative">
            <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/12 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-primary shadow-[var(--shadow-edge)]">
              <UserCog className="h-3 w-3" /> {t("update_cta")}
            </div>
            <h1 className="mt-3 bg-gradient-to-r from-primary to-secondary bg-clip-text text-display font-black text-transparent">
              {t("update_title")}
            </h1>
            <p className="mx-auto mt-2 max-w-2xl text-sm text-muted-foreground">
              {t("update_sub")}
            </p>
          </div>
        </div>

        {/* The wizard steps belong to the update flow. While the student is only browsing
            the open seats there is no step to be on, so the tracker is hidden. */}
        {!(step === 1 && mode === "seats") && (
          <div className="flex items-center justify-center gap-2">
            {[
              { n: 1, label: t("step_reg") },
              { n: 2, label: t("step_details") },
              { n: 3, label: t("step_finish") },
            ].map((s, i, all) => (
              <div key={s.n} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => (s.n <= step || student ? setStep(s.n) : undefined)}
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                    step === s.n
                      ? "border-primary bg-primary text-primary-foreground"
                      : step > s.n
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border bg-card text-muted-foreground"
                  }`}
                >
                  <span
                    className={`grid h-4 w-4 place-items-center rounded-full text-[10px] ${
                      step >= s.n ? "bg-primary-foreground/25" : "bg-muted"
                    }`}
                  >
                    {s.n}
                  </span>
                  <span className="hidden sm:inline">{s.label}</span>
                </button>
                {i < all.length - 1 && <span className="h-px w-4 bg-border sm:w-6" />}
              </div>
            ))}
          </div>
        )}

        {/* The first choice, before anything else: look at the seats that are still open, or
            update your own details. Picking a mode decides which card step 1 shows, so a
            student is never scrolling past a form they do not want. */}
        {step === 1 && (
          <Card className="border-2 border-primary/20 shadow-sm">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  {t("start_mode_label")}
                </Label>
                <Select value={mode} onValueChange={(v) => setMode(v as "seats" | "update")}>
                  <SelectTrigger className="font-semibold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="seats">
                      <span className="flex items-center gap-2">
                        <LayoutGrid className="h-3.5 w-3.5 text-primary" />
                        {t("start_mode_seats")}
                      </span>
                    </SelectItem>
                    <SelectItem value="update">
                      <span className="flex items-center gap-2">
                        <UserCog className="h-3.5 w-3.5 text-primary" />
                        {t("start_mode_update")}
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground sm:max-w-[45%] sm:pb-2.5">
                {mode === "seats" ? t("start_mode_seats_help") : t("start_mode_update_help")}
              </p>
            </CardContent>
          </Card>
        )}

        {/* The open seats come first: a student who has not yet typed a Reg Namba still
            needs to see which groups and seminars are still taking people this year, and
            to take that list away with them. A group that has filled up drops out of this
            list by itself. */}
        {step === 1 && mode === "seats" && (
          <OpenSeatsPanel
            academicYear={CURRENT_ACADEMIC_YEAR}
            studyYear={Number(REGISTERING_COHORT.studyYear)}
          />
        )}

        {step === 1 && mode === "update" && (
          <Card className="border-2 border-primary/25 shadow-lg">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Search className="h-4 w-4 text-primary" /> {t("step_reg")}
              </CardTitle>
              <p className="text-sm text-muted-foreground">{t("step_reg_help")}</p>
            </CardHeader>
            <CardContent className="space-y-3">
              <Label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                {t("reg_number")}
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  value={reg}
                  onChange={(e) => setReg(e.target.value.toUpperCase())}
                  placeholder={t("reg_placeholder")}
                  className="flex-1 font-mono"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") lookup(reg);
                  }}
                />
                <Button onClick={() => lookup(reg)} className="font-bold">
                  <Search className="h-4 w-4" /> {t("look_up")}
                </Button>
              </div>
              {matches.length > 0 && (
                <StudentMatchesPicker
                  matches={matches}
                  onConfirm={confirmStudent}
                  onCancel={() => setMatches([])}
                />
              )}
            </CardContent>
          </Card>
        )}

        {step === 2 && (
          <Card id="group-yangu" className="scroll-mt-20 border-2 border-primary/25 shadow-lg">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <UserCog className="h-4 w-4 text-primary" /> {t("edit_card_title")}
              </CardTitle>
              {editUnlocked ? (
                <p className="flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  <Unlock className="h-3 w-3" /> {t("edit_unlocked_banner")}
                </p>
              ) : (
                !settings?.profile_edits_enabled && (
                  <p className="flex items-center gap-1 text-xs text-amber-600">
                    <Clock className="h-3 w-3" /> {t("edits_disabled")}
                  </p>
                )
              )}
            </CardHeader>
            <CardContent className="space-y-3">
              {student && (
                <>
                  {/* The admin can open this one form while Update Taarifa is off for the
                      whole cohort. The student has to be told, or the form would look like
                      it is working by accident. */}
                  {editUnlocked && (
                    <div className="flex items-start gap-3 rounded-xl border-2 border-emerald-500/40 bg-emerald-500/10 p-3">
                      <Unlock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <div className="text-sm">
                        <div className="font-bold text-emerald-700 dark:text-emerald-300">
                          {t("edit_unlocked_title")}
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {t("edit_unlocked_help")}
                        </p>
                      </div>
                    </div>
                  )}
                  {editSpent && (
                    <div className="flex items-start gap-3 rounded-xl border-2 border-amber-500/40 bg-amber-500/10 p-3">
                      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div className="text-sm">
                        <div className="font-bold text-amber-700 dark:text-amber-300">
                          {t("edit_spent_title")}
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {t("edit_spent_help")}
                        </p>
                      </div>
                    </div>
                  )}
                  {/* The student owns their seat, so the pickers are always live. There is
                      no window and no lock: a change saved here always takes effect. */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label>{t("semina")}</Label>
                      <Select value={editSemina} onValueChange={setEditSemina}>
                        <SelectTrigger>
                          <SelectValue placeholder={t("choose_semina")} />
                        </SelectTrigger>
                        <SelectContent>
                          {SEMINARS.map((sm) => (
                            <SelectItem key={sm} value={sm}>
                              {sm}
                            </SelectItem>
                          ))}
                          {/* A student still sitting in a legacy seminar keeps seeing it in
                              the trigger, so the field is not blank, but it cannot be
                              re-chosen: the notice below tells them to move to a real one. */}
                          {editSemina && !isCurrentSeminar(editSemina) && (
                            <SelectItem value={editSemina} disabled>
                              {editSemina}
                            </SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                      {editSemina && !isCurrentSeminar(editSemina) && (
                        <p className="mt-1 text-xs font-bold text-amber-600">
                          {t("legacy_semina_help")}
                        </p>
                      )}
                    </div>
                    <div>
                      <Label>{t("group")}</Label>
                      <Select value={editGroup} onValueChange={setEditGroup}>
                        <SelectTrigger>
                          <SelectValue placeholder={t("choose_group")} />
                        </SelectTrigger>
                        <SelectContent>
                          {GROUP_NAMES.map((g) => {
                            // A group that has filled up is not offered. `openGroupsMine` is
                            // null for a student outside the year-2 cohort, so they keep the
                            // full list exactly as before.
                            const full =
                              openGroupsMine !== null &&
                              !openGroupsMine.includes(g) &&
                              g !== editGroup;
                            return (
                              <SelectItem key={g} value={g} disabled={full}>
                                <span className="flex items-center gap-2">
                                  {g}
                                  {full && (
                                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                                      {t("group_full")}
                                    </span>
                                  )}
                                </span>
                              </SelectItem>
                            );
                          })}
                          {editGroup && !GROUP_NAMES.includes(editGroup) && (
                            <SelectItem value={editGroup}>{editGroup}</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                      {openGroupsMine !== null && openGroupsMine.length === 0 && (
                        <p className="mt-1 text-xs text-amber-600">{t("no_open_group_here")}</p>
                      )}
                    </div>
                  </div>
                  <p className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-muted-foreground">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    {t("group_edit_help")}
                  </p>
                  {!editable && (
                    <p className="flex items-start gap-2 rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs text-muted-foreground">
                      <Save className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      {t("identity_help")}
                    </p>
                  )}
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <Label>{t("new_reg")}</Label>
                      <Input
                        value={edit.new_reg_no}
                        onChange={(e) =>
                          setEdit({ ...edit, new_reg_no: e.target.value.toUpperCase() })
                        }
                      />
                    </div>
                    <div>
                      <Label>{t("new_name")}</Label>
                      <Input
                        value={edit.new_full_name}
                        onChange={(e) => setEdit({ ...edit, new_full_name: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <Label>{t("course")}</Label>
                      <Select
                        value={edit.new_course}
                        onValueChange={(v) => setEdit({ ...edit, new_course: v })}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder={t("choose_course")} />
                        </SelectTrigger>
                        <SelectContent>
                          {courseList.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                          {edit.new_course && !courseList.includes(edit.new_course) && (
                            <SelectItem value={edit.new_course}>{edit.new_course}</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>{t("study_year")}</Label>
                      <div className="flex h-9 items-center rounded-md border border-input bg-muted px-3 font-mono text-sm">
                        {autoYear != null ? t("year_n", { n: autoYear }) : "—"}
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {autoYear != null ? t("year_auto") : t("year_auto_unknown")}
                      </p>
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <Label>{t("semester")}</Label>
                      <Select
                        value={edit.new_semester}
                        onValueChange={(v) => setEdit({ ...edit, new_semester: v })}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder={t("choose_semester")} />
                        </SelectTrigger>
                        <SelectContent>
                          {SEMESTERS.map((s) => (
                            <SelectItem key={s} value={s} disabled={!isSemesterActive(s)}>
                              {s}
                              {!isSemesterActive(s) && " (bado)"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>{t("academic_year")}</Label>
                      <div className="flex h-9 items-center rounded-md border border-input bg-muted px-3 font-mono text-sm">
                        {CURRENT_ACADEMIC_YEAR}
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Umewekwa kiotomatiki — hauwezi kubadilishwa.
                      </p>
                    </div>
                  </div>
                  <div>
                    <Label>{t("phone")}</Label>
                    <Input
                      value={edit.new_phone}
                      onChange={(e) => setEdit({ ...edit, new_phone: e.target.value })}
                      placeholder={t("phone_placeholder")}
                      inputMode="tel"
                    />
                    <p className="mt-1 text-[11px] text-muted-foreground">{t("phone_help")}</p>
                  </div>
                </>
              )}
            </CardContent>
            <CardFooter className="flex justify-between gap-2">
              <Button variant="outline" onClick={() => setStep(1)} disabled={submitting}>
                <ArrowLeft className="h-4 w-4" /> {t("back")}
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                {!editable && (
                  <Button
                    variant="secondary"
                    onClick={saveIdentityOnly}
                    disabled={submitting}
                    className="font-bold"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    {t("identity_save")}
                  </Button>
                )}
                <Button
                  onClick={() => setAskConfirm(true)}
                  disabled={submitting || !editable}
                  className="font-bold"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Lock className="h-4 w-4" />
                  )}
                  {submitting ? t("saving") : t("save_details")}
                </Button>
              </div>
            </CardFooter>
          </Card>
        )}

        {step === 3 && student && (
          <Card className="border-2 border-primary/25 shadow-lg">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4 text-primary" /> {t("step_finish")}
              </CardTitle>
              <p className="text-sm text-muted-foreground">{t("finish_help")}</p>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* The group the student just landed in, and the classmates sitting with
                  them. Rendered here rather than on step 2 so the roster arrives after
                  the seat is written, not while it is still being chosen. */}
              <GroupRosterView key={rosterEpoch} reg={student.reg_no || reg} />

              {editHistory.length > 0 && (
                <div className="border-t pt-3 space-y-2">
                  <div className="text-xs font-semibold text-muted-foreground">
                    {t("my_requests")}:
                  </div>
                  {editHistory.map((r) => (
                    <div key={r.id} className="text-xs p-2 rounded bg-muted space-y-0.5">
                      <div className="font-semibold">
                        {r.new_full_name || r.current_full_name} /{" "}
                        {r.new_reg_no || r.current_reg_no}
                      </div>
                      {/* The field names the student changed, not a workflow status: every
                          row here is already in effect, so "approved" only read as though
                          something were still waiting on an admin. */}
                      <div className="text-muted-foreground">
                        {(Array.isArray(r.changed_fields) && r.changed_fields.length > 0
                          ? r.changed_fields
                          : []
                        )
                          .map((k: string) => FIELD_LABELS[k] ?? k)
                          .join(", ") || t("confirm_unchanged")}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {r.created_at ? new Date(r.created_at).toLocaleString("sw-TZ") : ""}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
            <CardFooter className="flex justify-between gap-2">
              <Button variant="outline" onClick={() => setStep(2)} disabled={submitting}>
                <ArrowLeft className="h-4 w-4" /> {t("back")}
              </Button>
              <Button
                onClick={() => void finish()}
                disabled={submitting || !editable}
                className="font-bold"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {t("finish_button")}
              </Button>
            </CardFooter>
          </Card>
        )}

        <AlertDialog open={askConfirm} onOpenChange={setAskConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("save_details_title")}</AlertDialogTitle>
              <AlertDialogDescription>{t("confirm_group_warning")}</AlertDialogDescription>
              <div className="mt-3 space-y-2 text-sm">
                {changedRows.length > 0 ? (
                  <>
                    <div className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                      {t("confirm_changes")}
                    </div>
                    {changedRows.map((c) => {
                      const isSeat = c.key === "semina" || c.key === "group";
                      return (
                        <div
                          key={c.key}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                            isSeat ? "border-primary/25 bg-primary/5" : "border-border bg-muted/40"
                          }`}
                        >
                          <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                            {c.label}
                          </span>
                          <span className="flex items-center gap-2 text-sm font-semibold">
                            <span className="text-muted-foreground line-through">{c.from}</span>
                            <ArrowRight className="h-3.5 w-3.5 text-primary" />
                            <span className="text-primary">{c.to}</span>
                          </span>
                        </div>
                      );
                    })}
                  </>
                ) : (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-muted-foreground">
                    {t("nothing_changed")}
                  </div>
                )}
              </div>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("confirm_cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={() => void saveAndConfirm()}>
                {t("confirm_yes")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </main>
    </div>
  );
}
