import assert from "node:assert/strict";
import test from "node:test";
import {
  APPEAL_REASONS,
  buildFinding,
  isAppealReason,
  isOpenStatus,
  reasonLabel,
  unseenCount,
} from "./appealRules.ts";

const examEnd = "2026-12-04T10:00:00.000Z";

test("a student with no submission at all is told exactly that", () => {
  const f = buildFinding({ submission: null, examEndsAt: examEnd });
  assert.equal(f.hasSubmission, false);
  assert.equal(f.graded, false);
  assert.match(f.headline, /Hakuna submission/);
});

test("a paper that was opened but never handed in is not the same as absent", () => {
  const f = buildFinding({
    submission: {
      started_at: "2026-12-04T09:00:00.000Z",
      submitted_at: null,
      answers: { q1: "a", q2: "b" },
    },
    examEndsAt: examEnd,
  });
  assert.equal(f.hasSubmission, false);
  assert.equal(f.answered, 2);
  assert.match(f.headline, /haukuwasilishwa/);
});

test("a submission that is not marked yet says so instead of showing a zero", () => {
  const f = buildFinding({
    submission: {
      score: null,
      max_score: 20,
      answers: { q1: "a" },
      submitted_at: "2026-12-04T09:30:00.000Z",
    },
    examEndsAt: examEnd,
  });
  assert.equal(f.graded, false);
  assert.equal(f.score, null);
  assert.match(f.headline, /haijahakikiwa/);
});

test("a marked submission carries the score the admin needs to compare", () => {
  const f = buildFinding({
    submission: {
      score: 14,
      max_score: 20,
      answers: { q1: "a", q2: "b", q3: "c" },
      submitted_at: "2026-12-04T09:30:00.000Z",
    },
    examEndsAt: examEnd,
  });
  assert.equal(f.graded, true);
  assert.equal(f.score, 14);
  assert.equal(f.maxScore, 20);
  assert.equal(f.answered, 3);
  assert.match(f.headline, /14\/20/);
  assert.equal(f.late, false);
});

test("a paper handed in after the closing time is flagged", () => {
  const f = buildFinding({
    submission: { score: 9, max_score: 20, submitted_at: "2026-12-04T10:45:00.000Z" },
    examEndsAt: examEnd,
  });
  assert.equal(f.late, true);
});

test("a score of zero is a real score, not a missing one", () => {
  const f = buildFinding({
    submission: { score: 0, max_score: 20, answers: { q1: "x" }, submitted_at: examEnd },
    examEndsAt: examEnd,
  });
  assert.equal(f.graded, true);
  assert.equal(f.score, 0);
  assert.match(f.headline, /0\/20/);
});

test("only one reason per appeal, and it must be one we offer", () => {
  assert.equal(APPEAL_REASONS.length, 5);
  assert.equal(isAppealReason("not_in_marks"), true);
  assert.equal(isAppealReason("because"), false);
  assert.equal(isAppealReason(null), false);
  assert.equal(reasonLabel("wrong_score"), "Alama zilizoonyeshwa si sahihi");
  assert.equal(reasonLabel("nope"), "Sababu haijulikani");
});

test("an appeal is live until it is resolved or rejected", () => {
  assert.equal(isOpenStatus("open"), true);
  assert.equal(isOpenStatus("in_review"), true);
  assert.equal(isOpenStatus("resolved"), false);
  assert.equal(isOpenStatus("rejected"), false);
});

test("unseen counts only the other side's messages after the last look", () => {
  const appeal = {
    id: "a1",
    admin_seen_at: "2026-12-04T09:00:00.000Z",
    student_seen_at: null,
  } as any;
  const messages = [
    {
      id: "m1",
      appeal_id: "a1",
      author: "student",
      body: "habari",
      created_at: "2026-12-04T08:00:00.000Z",
    },
    {
      id: "m2",
      appeal_id: "a1",
      author: "student",
      body: "naomba",
      created_at: "2026-12-04T09:30:00.000Z",
    },
    {
      id: "m3",
      appeal_id: "a1",
      author: "admin",
      body: "sawa",
      created_at: "2026-12-04T09:40:00.000Z",
    },
  ] as any;
  assert.equal(unseenCount(appeal, messages, "admin"), 1);
  assert.equal(unseenCount(appeal, messages, "student"), 1);
});
