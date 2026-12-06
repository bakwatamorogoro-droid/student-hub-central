import assert from "node:assert/strict";
import test from "node:test";
import { appealWindow, formatAppealWindow, APPEAL_WINDOW_MS } from "./appealWindow.ts";

const PUBLISHED = "2026-12-05T08:00:00.000Z";
const at = (iso: string) => new Date(iso).getTime();

test("the window runs for one day from publication", () => {
  assert.equal(APPEAL_WINDOW_MS, 24 * 60 * 60 * 1000);
  const w = appealWindow(PUBLISHED, at("2026-12-05T08:00:00.000Z"));
  assert.equal(w.open, true);
  assert.equal(w.days, 1);
  assert.equal(w.hours, 0);
  assert.equal(w.minutes, 0);
});

test("an hour in, twenty-three are left", () => {
  const w = appealWindow(PUBLISHED, at("2026-12-05T09:00:00.000Z"));
  assert.equal(w.open, true);
  assert.equal(w.hours, 23);
  assert.equal(w.days, 0);
});

test("the last minute is counted down to the second", () => {
  const w = appealWindow(PUBLISHED, at("2026-12-06T07:59:30.000Z"));
  assert.equal(w.open, true);
  assert.equal(w.minutes, 0);
  assert.equal(w.seconds, 30);
  assert.equal(formatAppealWindow(w), "00:00:30");
});

test("the window shuts exactly one day later", () => {
  const w = appealWindow(PUBLISHED, at("2026-12-06T08:00:00.000Z"));
  assert.equal(w.open, false);
  assert.equal(w.remainingMs, 0);
  assert.deepEqual([w.days, w.hours, w.minutes, w.seconds], [0, 0, 0, 0]);
});

test("it stays shut afterwards", () => {
  assert.equal(appealWindow(PUBLISHED, at("2026-12-09T08:00:00.000Z")).open, false);
});

test("a paper with no publish time has no open window", () => {
  const w = appealWindow(null, at("2026-12-09T08:00:00.000Z"));
  assert.equal(w.open, false);
  assert.equal(w.state, "not_opened");
  assert.equal(w.deadline, null);
  assert.equal(appealWindow("not a date", Date.now()).open, false);
  assert.equal(appealWindow("not a date", Date.now()).state, "not_opened");
});

test("the state tells an expired window from one never opened", () => {
  assert.equal(appealWindow(PUBLISHED, at("2026-12-05T08:00:00.000Z")).state, "open");
  assert.equal(appealWindow(PUBLISHED, at("2026-12-06T08:00:00.000Z")).state, "closed");
});

test("the teacher's switch keeps the window shut even with a fresh timestamp", () => {
  const w = appealWindow(PUBLISHED, at("2026-12-05T08:00:00.000Z"), false);
  assert.equal(w.open, false);
  assert.equal(w.state, "not_opened");
  assert.equal(w.deadline, null);
});

test("the label shows days only when a day is still left", () => {
  const fresh = appealWindow(PUBLISHED, at("2026-12-05T08:00:00.000Z"));
  assert.equal(formatAppealWindow(fresh), "Siku 1 · 00:00:00");
  const later = appealWindow(PUBLISHED, at("2026-12-05T20:00:00.000Z"));
  assert.equal(formatAppealWindow(later), "12:00:00");
});
