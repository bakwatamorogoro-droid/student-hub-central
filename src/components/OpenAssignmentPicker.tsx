import { useMemo } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { CalendarClock, FileText, Lock, Sparkles } from "lucide-react";
import { assignmentKindLabel, type AssignmentKind } from "@/lib/assignmentKind";
import type { OpenAssignment } from "@/lib/openAssignments";
import { cn } from "@/lib/utils";

/** What the student has already sent, so the row can say so. */
export type AssignmentPickState = {
  /** Assignment id -> the kind of the submission already on file. */
  submittedKindById?: Record<string, AssignmentKind | undefined>;
};

/**
 * The student's dropdown of the assignments the admin has opened.
 *
 * One list, opened by a single trigger, rather than a grid of cards: the owner
 * asked for a dropdown, and it keeps the page short however many assignments are
 * open. Each row shows its kind, and a row the student has already sent says so
 * — "Presentation Assignment (Group)" — because that is the label the student
 * needs to recognise their own work by.
 *
 * The kind shown for a submitted row is the kind that was *stored*, not the one
 * on the definition: the two can differ if the admin later changed the kind, and
 * the submission is the fact.
 */
export function OpenAssignmentPicker({
  assignments,
  value,
  onChange,
  submittedKindById,
  submittedLabel,
  emptyLabel,
  className,
  id,
}: {
  assignments: OpenAssignment[];
  value: string | null;
  onChange: (id: string) => void;
  submittedKindById?: Record<string, AssignmentKind | undefined>;
  /** Text for a submitted row, e.g. "Umeshatuma". */
  submittedLabel: string;
  /** Shown when nothing is open. */
  emptyLabel: string;
  className?: string;
  id?: string;
}) {
  const byId = useMemo(() => new Map(assignments.map((a) => [a.id, a])), [assignments]);

  if (assignments.length === 0) {
    return (
      <p
        className={cn(
          "rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground",
          className,
        )}
      >
        {emptyLabel}
      </p>
    );
  }

  const current = value ? byId.get(value) : undefined;
  const currentSubmittedKind = value ? submittedKindById?.[value] : undefined;

  return (
    <div className={cn("space-y-2", className)}>
      <Select value={value ?? ""} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Chagua kazi…" />
        </SelectTrigger>
        <SelectContent>
          {assignments.map((a) => {
            const sentKind = submittedKindById?.[a.id];
            return (
              <SelectItem key={a.id} value={a.id} disabled={!a.isOpen}>
                <span className="flex w-full items-center gap-2">
                  <span className={`truncate ${a.isOpen ? "" : "text-muted-foreground"}`}>
                    {a.title}
                  </span>
                  <Badge variant="secondary" className="shrink-0 font-normal">
                    {assignmentKindLabel(sentKind ?? a.kind)}
                  </Badge>
                  {!a.isOpen && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white dark:bg-white dark:text-slate-900">
                      <Lock className="h-2.5 w-2.5" /> Imefungwa
                    </span>
                  )}
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>

      {current && !current.isOpen && <ClosedAssignmentCard assignment={current} />}

      {current && current.isOpen && (
        <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-gradient-to-br from-primary/10 via-card to-card p-3 text-sm shadow-sm">
          <div className="pointer-events-none absolute -right-10 -top-10 h-24 w-24 rounded-full bg-primary/20 blur-2xl" />
          <div className="relative flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="font-normal">
              {assignmentKindLabel(currentSubmittedKind ?? current.kind)}
            </Badge>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Sparkles className="h-3 w-3" /> {current.points} alama
            </span>
            {current.dueAt && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <CalendarClock className="h-3 w-3" />
                Mwisho: {new Date(current.dueAt).toLocaleString("sw-TZ")}
              </span>
            )}
            {currentSubmittedKind && (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                <FileText className="h-3 w-3" /> {submittedLabel}
              </span>
            )}
          </div>
          {current.text && (
            <p className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">{current.text}</p>
          )}
          {current.fileUrl && (
            <a
              href={current.fileUrl}
              target="_blank"
              rel="noreferrer"
              className="relative mt-1 inline-block text-xs text-primary underline"
            >
              📄 Pakua maswali
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A closed assignment, drawn rather than hidden.
 *
 * A student who was told to do this work needs to see that it exists and that
 * it is shut — a row that simply disappears reads as a bug. The dark card is
 * deliberately unlike the open one: it says "nothing more happens here" before
 * a word is read, and the lock is the first thing the eye lands on.
 */
export function ClosedAssignmentCard({
  assignment,
  className,
}: {
  assignment: OpenAssignment;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border border-slate-700/40 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-4 text-white shadow-lg shadow-slate-900/25 ring-1 ring-inset ring-white/5",
        className,
      )}
    >
      <div className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-primary/40 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-12 -left-8 h-28 w-28 rounded-full bg-emerald-400/20 blur-2xl" />
      <div className="relative flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/25 backdrop-blur">
          <Lock className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-bold">{assignment.title}</span>
            <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] ring-1 ring-white/25">
              Imefungwa
            </span>
          </div>
          <p className="mt-1 text-xs text-white/70">
            Mwalimu amefunga kazi hii — haiwezi kuwasilishwa tena.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-white/85">
            <span className="rounded-full bg-white/10 px-2 py-0.5">
              {assignmentKindLabel(assignment.kind)}
            </span>
            <span className="rounded-full bg-white/10 px-2 py-0.5">{assignment.points} alama</span>
            {assignment.dueAt && (
              <span className="rounded-full bg-white/10 px-2 py-0.5">
                Mwisho: {new Date(assignment.dueAt).toLocaleDateString("sw-TZ")}
              </span>
            )}
          </div>
          {/* The instructions stay readable: the work is shut, but a student who
              is revising or asking the teacher about it still needs the question. */}
          {assignment.text && (
            <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs text-white/60">
              {assignment.text}
            </p>
          )}
          {assignment.fileUrl && (
            <a
              href={assignment.fileUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-block text-[11px] font-bold text-white/85 underline decoration-white/30 underline-offset-2"
            >
              📄 Pakua maswali
            </a>
          )}
          <div className="mt-3 flex items-center gap-1.5 border-t border-white/10 pt-2 text-[10px] font-bold uppercase tracking-[0.12em] text-white/45">
            <Lock className="h-2.5 w-2.5" /> Haipokei mawasilisho mapya
          </div>
        </div>
      </div>
    </div>
  );
}
