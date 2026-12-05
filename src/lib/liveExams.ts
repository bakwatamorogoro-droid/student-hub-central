/**
 * Who is sitting an exam right now.
 *
 * A submission row is created when the student starts, carrying `started_at`, and
 * `submitted_at` is filled in only at the end. So "in progress" is exactly
 * `started_at IS NOT NULL AND submitted_at IS NULL`. No new table is needed, and
 * nothing has to be cleaned up if a phone dies: the row simply stops being updated.
 *
 * The heartbeat column is optional — see the migration — and the queries here
 * degrade to the plain start/submit pair when it is absent.
 */

import { examTiming } from "./examTiming.ts";

export type LiveStudent = {
  submissionId: string;
  studentId: string;
  regNo: string;
  fullName: string;
  startedAt: string;
  /** Last time the student's browser checked in; null when the column is missing. */
  lastSeenAt: string | null;
  answeredCount: number | null;
  questionCount: number;
  gpsDistanceM: number | null;
  /** Most recent distance reported while writing; null when not tracked yet. */
  liveDistanceM: number | null;
  /** True when the last reading was outside the paper's fence. */
  outsideArea: boolean;
  deviceId: string | null;
  /** Seconds since the last heartbeat, or since the start when there is none. */
  idleSeconds: number;
};

export type LiveExam = {
  examId: string;
  title: string;
  durationMinutes: number;
  /** Papers being written right now: a heartbeat inside `ABANDONED_AFTER_SECONDS`. */
  live: LiveStudent[];
  /**
   * Papers that were opened and left. Counted apart from `live` because a teacher
   * reading "144 wanaendelea" at 11 a.m. for a paper whose last keystroke was
   * yesterday evening is being told something untrue.
   */
  abandoned: LiveStudent[];
  abandonedCount: number;
  /** True once the window has closed, so no paper can still be in the room. */
  closed: boolean;
  /** Opened and not submitted, whether still being written or not. */
  startedCount: number;
  submittedCount: number;
  /** Live students whose heartbeat has gone quiet for too long. */
  staleCount: number;
  /** Allowed distance from the centre in metres; 0 when the paper is unfenced. */
  radiusM: number;
  /** Live students whose latest fix is beyond the fence. */
  outsideCount: number;
};

/** A student with no heartbeat for this long is shown as "kimya" (quiet). */
export const STALE_AFTER_SECONDS = 90;

/**
 * A student with no heartbeat for this long is not in the room any more.
 *
 * The exam page beats every 60 s, and a phone that is asleep stops beating
 * altogether. Ten minutes is long enough to ride out a locked screen or a tunnel,
 * and short enough that "wanaandika sasa" is still a claim about now.
 */
export const ABANDONED_AFTER_SECONDS = 600;

type Row = Record<string, unknown>;

function str(v: unknown): string {
  return v == null ? "" : String(v);
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Counts answered questions without assuming the answers blob is an object. */
export function countAnswers(answers: unknown): number {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return 0;
  return Object.values(answers as Record<string, unknown>).filter((v) => {
    if (v == null) return false;
    if (typeof v === "string") return v.trim() !== "";
    if (typeof v === "object") return Object.keys(v as object).length > 0;
    return true;
  }).length;
}

/**
 * Builds the live view from already-fetched rows.
 *
 * Split out from the query so the grouping, the idle arithmetic and the "kimya"
 * rule can be tested without a database.
 */
export function buildLiveExams(
  exams: Array<{
    id: string;
    title: string;
    duration_minutes: number | null;
    area_radius_m?: number | null;
    area_mode?: string | null;
    start_time?: string | null;
    end_time?: string | null;
  }>,
  submissions: Row[],
  questionCounts: Map<string, number>,
  now = Date.now(),
  /**
   * Finished-paper totals per exam. Passed in because the rows above are only the
   * ones still being written — the count of handed-in papers cannot be derived
   * from a list that excludes them.
   */
  takerCounts: Record<string, number> = {},
): LiveExam[] {
  const byExam = new Map<string, LiveExam>();
  for (const e of exams) {
    byExam.set(e.id, {
      examId: e.id,
      title: e.title,
      durationMinutes: e.duration_minutes ?? 0,
      live: [],
      abandoned: [],
      abandonedCount: 0,
      closed: examTiming(e.start_time, e.end_time, now).phase === "ended",
      startedCount: 0,
      submittedCount: 0,
      staleCount: 0,
      radiusM: e.area_mode === "off" ? 0 : Math.max(0, Number(e.area_radius_m) || 0),
      outsideCount: 0,
    });
  }

  for (const row of submissions) {
    const examId = str(row.exam_id);
    const group = byExam.get(examId);
    if (!group) continue;

    if (row.submitted_at) {
      group.submittedCount++;
      continue;
    }
    if (!row.started_at) continue;
    const startedAt = str(row.started_at);
    const lastSeenRaw = row.last_seen_at ? str(row.last_seen_at) : null;
    const reference = lastSeenRaw ?? startedAt;
    const idleSeconds = Math.max(0, Math.round((now - new Date(reference).getTime()) / 1000));

    group.startedCount++;

    const liveDistanceM = num(row.live_distance_m);
    const outsideArea = group.radiusM > 0 && liveDistanceM != null && liveDistanceM > group.radiusM;

    const student: LiveStudent = {
      submissionId: str(row.id),
      studentId: str(row.student_id),
      regNo: str(row.reg_no),
      fullName: str(row.full_name),
      startedAt,
      lastSeenAt: lastSeenRaw,
      // `null`, not `0`, when neither the generated column nor the blob is
      // available: the panel must say "unknown" rather than claim nobody has
      // written anything.
      answeredCount:
        typeof row.answered_count === "number"
          ? Math.max(0, Math.floor(row.answered_count))
          : row.answers !== undefined
            ? countAnswers(row.answers)
            : null,
      questionCount: questionCounts.get(examId) ?? 0,
      gpsDistanceM: num(row.gps_distance_m),
      liveDistanceM,
      outsideArea,
      deviceId: row.device_id ? str(row.device_id) : null,
      idleSeconds,
    };

    // A closed window means nobody can be writing, whatever a stale row says.
    if (group.closed || idleSeconds > ABANDONED_AFTER_SECONDS) {
      group.abandoned.push(student);
      group.abandonedCount++;
      continue;
    }
    if (idleSeconds > STALE_AFTER_SECONDS) group.staleCount++;
    if (outsideArea) group.outsideCount++;
    group.live.push(student);
  }

  for (const group of byExam.values()) {
    // The rows above are live-only, so `submittedCount` has to come from the
    // aggregate. The loop still counts any submitted row it is handed, so a
    // caller that passes the full set keeps working.
    group.submittedCount = Math.max(
      group.submittedCount,
      Math.floor(Number(takerCounts[group.examId]) || 0),
    );
    group.live.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    // Most recently seen first: the paper that just went quiet is the one a
    // teacher can still do something about.
    group.abandoned.sort((a, b) => a.idleSeconds - b.idleSeconds);
  }

  return [...byExam.values()].filter((g) => g.startedCount > 0 || g.submittedCount > 0);
}

/**
 * Loads every exam that has activity, with its live sitters.
 *
 * Deliberately not filtered to "today": an exam left open overnight is exactly the
 * case a teacher wants to see rather than have hidden.
 */
