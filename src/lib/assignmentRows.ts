/**
 * The shape of an assignment as a student sees it, and the rules for reading it.
 *
 * Split out from `openAssignments.ts` so `node --test` can exercise the mapping
 * and the filters: that module opens a Supabase client at import time, which a
 * test runner has no environment for.
 *
 * An assignment is a row in `exam_pdfs` with `is_assignment = true`. The admin
 * "closes" it by setting `active = false`. A closed assignment is still *listed*
 * — a student who was told to do the work should see that it exists and is shut,
 * not find it vanished with no explanation.
 */

import { matchesAcademicTarget } from "./academicTargeting.ts";
import {
  assignmentKindFromUploadedBy,
  isGroupKind,
  type AssignmentKind,
} from "./assignmentKind.ts";

export type OpenAssignment = {
  id: string;
  title: string;
  kind: AssignmentKind;
  /** The instructions, if the admin wrote any. */
  text: string | null;
  fileUrl: string | null;
  fileName: string | null;
  dueAt: string | null;
  points: number;
  examId: string | null;
  /**
   * False when the admin has closed the assignment.
   *
   * The name is the one the screens already use; `isAssignmentOpen` is the
   * reader so a page never tests a raw `active` flag itself.
   */
  isOpen: boolean;
  /** Kept whole so the academic-target filter can read every field it needs. */
  row: Record<string, unknown>;
};

export function toOpenAssignment(row: Record<string, unknown>): OpenAssignment {
  return {
    id: String(row.id),
    title: String(row.title ?? "Kazi"),
    kind: assignmentKindFromUploadedBy(row.uploaded_by as string | null | undefined),
    text: (row.assignment_text as string | null) ?? null,
    fileUrl: (row.file_url as string | null) || null,
    fileName: (row.file_name as string | null) ?? null,
    dueAt: (row.due_at as string | null) ?? null,
    points: Number(row.points ?? 100) || 100,
    examId: (row.exam_id as string | null) ?? null,
    // Only an explicit `false` closes a row: a row written before the flag
    // existed has `null`, and those assignments are still open.
    isOpen: row.active !== false,
    row,
  };
}

export function openAssignmentsFromRows(rows: Record<string, unknown>[]): OpenAssignment[] {
  return rows.map(toOpenAssignment);
}

export function isAssignmentOpen(assignment: OpenAssignment | null | undefined): boolean {
  return Boolean(assignment?.isOpen);
}

/** The assignments one student may see: their year and semester, open or closed. */
export function visibleForStudent(
  assignments: OpenAssignment[],
  student: unknown,
): OpenAssignment[] {
  if (!student) return [];
  return assignments.filter((a) => matchesAcademicTarget(a.row, student as never));
}

/** `/pdf-quiz` is the individual flow, so it offers only the individual work. */
export function forIndividualPage(assignments: OpenAssignment[]): OpenAssignment[] {
  return assignments.filter((a) => a.kind === "individual");
}

/** `/quiz` is the group flow, so it offers the two group kinds. */
export function forGroupPage(assignments: OpenAssignment[]): OpenAssignment[] {
  return assignments.filter((a) => isGroupKind(a.kind));
}

/**
 * The rows a page may offer for sending.
 *
 * Closed rows stay in the list (they are shown locked), so the submit guard has
 * to ask this rather than trust that everything listed can be sent.
 */
export function submittable(assignments: OpenAssignment[]): OpenAssignment[] {
  return assignments.filter((a) => a.isOpen);
}

/** The ones shown as locked, so a student sees the work is shut, not gone. */
export function closedAssignments(assignments: OpenAssignment[]): OpenAssignment[] {
  return assignments.filter((a) => !a.isOpen);
}
