import assert from "node:assert/strict";
import test from "node:test";

import {
  ABANDONED_AFTER_SECONDS,
  buildLiveExams,
  countAnswers,
  STALE_AFTER_SECONDS,
} from "./liveExams.ts";

const exams = [{ id: "e1", title: "Islamic Studies Test", duration_minutes: 60 }];
const counts = new Map([["e1", 5]]);

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "s1",
    exam_id: "e1",
    student_id: "st1",
    reg_no: "2024/001",
    started_at: new Date(Date.now() - 60_000).toISOString(),
    submitted_at: null,
    answers: {},
    gps_distance_m: null,
    device_id: "dev1",
    last_seen_at: null,
    ...over,
  };
}

test("countAnswers ignores blanks, empty objects and nulls", () => {
  assert.equal(countAnswers({ a: "jibu", b: "", c: null, d: {}, e: { x: "y" }, f: 0 }), 3);
  assert.equal(countAnswers(null), 0);
  assert.equal(countAnswers([]), 0);
  assert.equal(countAnswers("nonsense"), 0);
});

test("buildLiveExams treats started-but-not-submitted as live", () => {
  const out = buildLiveExams(exams, [row()], counts);
  assert.equal(out.length, 1);
  assert.equal(out[0].live.length, 1);
  assert.equal(out[0].startedCount, 1);
  assert.equal(out[0].submittedCount, 0);
});

test("buildLiveExams counts a submitted paper and keeps it out of live", () => {
  const out = buildLiveExams(exams, [row({ submitted_at: new Date().toISOString() })], counts);
  assert.equal(out[0].live.length, 0);
  assert.equal(out[0].submittedCount, 1);
  assert.equal(out[0].startedCount, 0);
});

test("buildLiveExams ignores a row with neither start nor submit", () => {
  const out = buildLiveExams(exams, [row({ started_at: null })], counts);
  assert.equal(out.length, 0);
});

test("buildLiveExams drops exams with no activity at all", () => {
  const out = buildLiveExams(exams, [], counts);
  assert.equal(out.length, 0);
});

test("buildLiveExams flags a quiet heartbeat as stale", () => {
  const quiet = row({
    last_seen_at: new Date(Date.now() - (STALE_AFTER_SECONDS + 30) * 1000).toISOString(),
  });
  const out = buildLiveExams(exams, [quiet], counts);
  assert.equal(out[0].staleCount, 1);
  assert.ok(out[0].live[0].idleSeconds > STALE_AFTER_SECONDS);
});

test("buildLiveExams keeps a fresh heartbeat fresh", () => {
  const fresh = row({ last_seen_at: new Date().toISOString() });
  const out = buildLiveExams(exams, [fresh], counts);
  assert.equal(out[0].staleCount, 0);
  assert.ok(out[0].live[0].idleSeconds < 5);
});

test("buildLiveExams falls back to started_at when there is no heartbeat", () => {
  const out = buildLiveExams(exams, [row()], counts);
  assert.equal(out[0].live[0].lastSeenAt, null);
  assert.ok(out[0].live[0].idleSeconds >= 55);
});

test("buildLiveExams reports progress against the exam's question count", () => {
  const out = buildLiveExams(exams, [row({ answers: { q1: "a", q2: "b", q3: "" } })], counts);
  assert.equal(out[0].live[0].answeredCount, 2);
  assert.equal(out[0].live[0].questionCount, 5);
});

test("buildLiveExams orders sitters by start time", () => {
  const early = row({
    id: "a",
    student_id: "a",
    started_at: new Date(Date.now() - 300_000).toISOString(),
  });
  const late = row({
    id: "b",
    student_id: "b",
    started_at: new Date(Date.now() - 10_000).toISOString(),
  });
  const out = buildLiveExams(exams, [late, early], counts);
  assert.deepEqual(
    out[0].live.map((s) => s.submissionId),
    ["a", "b"],
  );
});

test("buildLiveExams skips rows for an exam it was not given", () => {
  const out = buildLiveExams(exams, [row({ exam_id: "other" })], counts);
  assert.equal(out.length, 0);
});

// ------------------------------------------------------- the paper's fence

const fenced = [
  { id: "e1", title: "Islamic Studies Test", duration_minutes: 60, area_radius_m: 120 },
];

test("a paper's radius reaches the live view", () => {
  const out = buildLiveExams(fenced, [row({ live_distance_m: 40 })], counts);
  assert.equal(out[0].radiusM, 120);
  assert.equal(out[0].live[0].liveDistanceM, 40);
  assert.equal(out[0].live[0].outsideArea, false);
  assert.equal(out[0].outsideCount, 0);
});

test("a student past the radius is counted as outside", () => {
  const out = buildLiveExams(fenced, [row({ live_distance_m: 480 })], counts);
  assert.equal(out[0].live[0].outsideArea, true);
  assert.equal(out[0].outsideCount, 1);
});

test('a paper set to "anywhere" has no radius, so nobody is outside', () => {
  const open = [
    { id: "e1", title: "Take-home", duration_minutes: 60, area_mode: "off", area_radius_m: 120 },
  ];
  const out = buildLiveExams(open, [row({ live_distance_m: 40_000 })], counts);
  assert.equal(out[0].radiusM, 0);
  assert.equal(out[0].outsideCount, 0);
  assert.equal(out[0].live[0].outsideArea, false);
});

test("a paper with no radius column yet reports zero rather than guessing", () => {
  const out = buildLiveExams(exams, [row({ live_distance_m: 900 })], counts);
  assert.equal(out[0].radiusM, 0);
  assert.equal(out[0].outsideCount, 0);
});

test("several students are counted separately", () => {
  const rows = [
    row({ id: "s1", live_distance_m: 10 }),
    row({ id: "s2", student_id: "st2", live_distance_m: 400 }),
    row({ id: "s3", student_id: "st3", live_distance_m: 700 }),
  ];
  const out = buildLiveExams(fenced, rows, counts);
  assert.equal(out[0].outsideCount, 2);
});

test("a finished count from the aggregate is used when only live rows are passed", () => {
  // The panel no longer fetches handed-in papers, so the "12 of 140" total has to
  // arrive from outside. Without this the panel would report 0 finished.
  const out = buildLiveExams(exams, [row()], counts, Date.now(), { e1: 12 });
  assert.equal(out[0].live.length, 1);
  assert.equal(out[0].submittedCount, 12);
});

test("a missing count for an exam is zero rather than NaN", () => {
  const out = buildLiveExams(exams, [row()], counts, Date.now(), {});
  assert.equal(out[0].submittedCount, 0);
  assert.ok(Number.isFinite(out[0].submittedCount));
});

test("a nonsense count cannot make the panel report a negative or fractional total", () => {
  const out = buildLiveExams(exams, [row()], counts, Date.now(), {
    e1: Number.NaN,
  } as Record<string, number>);
  assert.equal(out[0].submittedCount, 0);
});

test("the aggregate never lowers a count the rows themselves proved", () => {
  // A caller that passes the full row set must keep its own tally: the aggregate
  // is a floor, not an override, or a lagging aggregate would hide a finished paper.
  const submitted = row({ submitted_at: new Date().toISOString() });
  const out = buildLiveExams(exams, [submitted], counts, Date.now(), { e1: 0 });
  assert.equal(out[0].submittedCount, 1);
});

test("an answered count with no answers blob is unknown, not zero", () => {
  // The generated column is absent on a database that has not run the migration.
  // Reporting 0 would tell the teacher every student has written nothing.
  const bare = row();
  delete bare.answers;
  const out = buildLiveExams(exams, [bare], counts);
  assert.equal(out[0].live[0].answeredCount, null);
});

test("a supplied answered_count is used and the blob is not needed", () => {
  const bare = row({ answered_count: 3 });
  delete bare.answers;
  const out = buildLiveExams(exams, [bare], counts);
  assert.equal(out[0].live[0].answeredCount, 3);
});

test("a negative answered_count cannot be shown as progress", () => {
  const out = buildLiveExams(exams, [row({ answered_count: -4 })], counts);
  assert.equal(out[0].live[0].answeredCount, 0);
});

test("a paper silent for longer than the abandonment window is not live", () => {
  // The whole point: a teacher reading "wanaandika sasa" must not be shown a
  // phone that stopped beating yesterday evening.
  const silent = row({
    last_seen_at: new Date(Date.now() - (ABANDONED_AFTER_SECONDS + 60) * 1000).toISOString(),
  });
  const out = buildLiveExams(exams, [silent], counts);
  assert.equal(out[0].live.length, 0);
  assert.equal(out[0].abandoned.length, 1);
  assert.equal(out[0].abandonedCount, 1);
  // It still counts as started, so the progress bar keeps its denominator.
  assert.equal(out[0].startedCount, 1);
});

test("a paper inside the abandonment window is still live", () => {
  const recent = row({
    last_seen_at: new Date(Date.now() - (ABANDONED_AFTER_SECONDS - 60) * 1000).toISOString(),
  });
  const out = buildLiveExams(exams, [recent], counts);
  assert.equal(out[0].live.length, 1);
  assert.equal(out[0].abandonedCount, 0);
});

test("a quiet but present paper is stale, not abandoned", () => {
  const quiet = row({
    last_seen_at: new Date(Date.now() - (STALE_AFTER_SECONDS + 10) * 1000).toISOString(),
  });
  const out = buildLiveExams(exams, [quiet], counts);
  assert.equal(out[0].live.length, 1);
  assert.equal(out[0].staleCount, 1);
  assert.equal(out[0].abandonedCount, 0);
});

test("a closed window leaves nobody live, however fresh the heartbeat", () => {
  const closed = [
    { ...exams[0], start_time: "2026-12-01T08:00:00Z", end_time: "2026-12-01T10:00:00Z" },
  ];
  const fresh = row({ last_seen_at: new Date().toISOString() });
  const out = buildLiveExams(closed, [fresh], counts, Date.now());
  assert.equal(out[0].closed, true);
  assert.equal(out[0].live.length, 0);
  assert.equal(out[0].abandonedCount, 1);
});

test("an open window keeps a fresh paper live", () => {
  const open = [
    {
      ...exams[0],
      start_time: new Date(Date.now() - 3600_000).toISOString(),
      end_time: new Date(Date.now() + 3600_000).toISOString(),
    },
  ];
  const out = buildLiveExams(open, [row({ last_seen_at: new Date().toISOString() })], counts);
  assert.equal(out[0].closed, false);
  assert.equal(out[0].live.length, 1);
});

test("abandoned papers are ordered most recently seen first", () => {
  const now = Date.now();
  const old = row({
    id: "s-old",
    last_seen_at: new Date(now - 7200_000).toISOString(),
  });
  const recent = row({
    id: "s-recent",
    last_seen_at: new Date(now - 1200_000).toISOString(),
  });
  const out = buildLiveExams(exams, [old, recent], counts, now);
  assert.deepEqual(
    out[0].abandoned.map((s) => s.submissionId),
    ["s-recent", "s-old"],
  );
});

test("an abandoned paper does not count as outside the fence", () => {
  // A student who left with their last fix outside must not inflate "nje ya eneo".
  const fenced = [{ ...exams[0], area_mode: "radius", area_radius_m: 100 }];
  const gone = row({
    last_seen_at: new Date(Date.now() - 7200_000).toISOString(),
    live_distance_m: 900,
  });
  const out = buildLiveExams(fenced, [gone], counts);
  assert.equal(out[0].outsideCount, 0);
  assert.equal(out[0].abandonedCount, 1);
});
