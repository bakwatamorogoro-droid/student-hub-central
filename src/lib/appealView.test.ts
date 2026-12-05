import { test } from "node:test";
import assert from "node:assert/strict";

import { appealCounts, initials, latestAdminReply, latestThreadMessage, timeAgo } from "./appealView.ts";
import type { AppealMessage, AppealRow } from "./appealRules.ts";

const NOW = new Date("2026-12-05T12:00:00Z").getTime();

test("initials take the first and last name", () => {
  assert.equal(initials("SHAMIMU KHALIDI RAMADHANI"), "SR");
  assert.equal(initials("  azam   seleman said "), "AS");
});

test("a single name still gives two letters", () => {
  assert.equal(initials("FAUZIA"), "FA");
});

test("an empty name is a question mark, not an empty badge", () => {
  assert.equal(initials(""), "?");
  assert.equal(initials(null), "?");
});

test("less than a minute reads as now", () => {
  assert.equal(timeAgo(new Date(NOW - 20_000).toISOString(), NOW), "sasa hivi");
});

test("minutes and hours are singular at one", () => {
  assert.equal(timeAgo(new Date(NOW - 60_000).toISOString(), NOW), "dakika 1 iliyopita");
  assert.equal(timeAgo(new Date(NOW - 5 * 60_000).toISOString(), NOW), "dakika 5 zilizopita");
  assert.equal(timeAgo(new Date(NOW - 60 * 60_000).toISOString(), NOW), "saa 1 iliyopita");
});

test("yesterday is a word, the rest of the week is counted", () => {
  assert.equal(timeAgo(new Date(NOW - 26 * 60 * 60_000).toISOString(), NOW), "jana");
  assert.equal(timeAgo(new Date(NOW - 3 * 24 * 60 * 60_000).toISOString(), NOW), "siku 3 zilizopita");
});

test("past a week it prints the date instead of a growing count", () => {
  const out = timeAgo(new Date("2026-11-02T09:00:00Z").toISOString(), NOW);
  assert.match(out, /2026/);
});

test("a missing or broken timestamp prints nothing", () => {
  assert.equal(timeAgo(null, NOW), "");
  assert.equal(timeAgo("not-a-date", NOW), "");
});

const msg = (id: string, author: "student" | "admin", at: string, appealId = "a1"): AppealMessage => ({
  id,
  appeal_id: appealId,
  author,
  body: id,
  created_at: at,
});

test("the latest admin reply ignores the student's own words", () => {
  const messages = [
    msg("m1", "student", "2026-12-05T10:00:00Z"),
    msg("m2", "admin", "2026-12-05T11:00:00Z"),
    msg("m3", "student", "2026-12-05T11:30:00Z"),
  ];
  assert.equal(latestAdminReply(messages)?.id, "m2");
});

test("the latest admin reply can be limited to the given appeals", () => {
  const messages = [
    msg("m1", "admin", "2026-12-05T10:00:00Z", "a1"),
    msg("m2", "admin", "2026-12-05T11:00:00Z", "a2"),
  ];
  assert.equal(latestAdminReply(messages, ["a1"])?.id, "m1");
  assert.equal(latestAdminReply(messages, ["a3"]), null);
});

test("the thread preview is the newest message whoever wrote it", () => {
  const messages = [
    msg("m1", "admin", "2026-12-05T10:00:00Z"),
    msg("m2", "student", "2026-12-05T11:00:00Z"),
    msg("m3", "admin", "2026-12-05T09:00:00Z", "a2"),
  ];
  assert.equal(latestThreadMessage(messages, "a1")?.id, "m2");
});

const appeal = (id: string, status: AppealRow["status"]): AppealRow =>
  ({ id, status }) as AppealRow;

test("counters add up per status and in total", () => {
  const counts = appealCounts([
    appeal("1", "open"),
    appeal("2", "open"),
    appeal("3", "in_review"),
    appeal("4", "resolved"),
    appeal("5", "rejected"),
  ]);
  assert.deepEqual(counts, { open: 2, in_review: 1, resolved: 1, rejected: 1, total: 5 });
});

test("an empty list counts zero everywhere", () => {
  assert.deepEqual(appealCounts([]), { open: 0, in_review: 0, resolved: 0, rejected: 0, total: 0 });
});
