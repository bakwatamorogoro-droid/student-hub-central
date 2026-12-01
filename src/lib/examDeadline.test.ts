import assert from "node:assert/strict";
import test from "node:test";

import { earliestDeadline, formatEatDate, formatEatFull, splitDeadline } from "./examDeadline.ts";

test("splitDeadline carries days separately from the clock face", () => {
  const d = splitDeadline(2 * 86_400_000 + 3 * 3600_000 + 4 * 60_000 + 5000);
  assert.equal(d.days, 2);
  assert.equal(d.hours, 3);
  assert.equal(d.minutes, 4);
  assert.equal(d.seconds, 5);
  assert.equal(d.clock, "03:04:05");
});

test("a deadline under a day shows no days", () => {
  const d = splitDeadline(90 * 60_000);
  assert.equal(d.days, 0);
  assert.equal(d.clock, "01:30:00");
});

test("the deadline never counts down past zero", () => {
  const d = splitDeadline(-5000);
  assert.equal(d.totalSeconds, 0);
  assert.equal(d.expired, true);
});

test("a non-finite deadline is expired rather than NaN", () => {
  assert.equal(splitDeadline(NaN).expired, true);
  assert.equal(splitDeadline(NaN).clock, "00:00:00");
});

test("seconds floor, so the clock never shows a second that has not arrived", () => {
  assert.equal(splitDeadline(59_900).seconds, 59);
});

test("the earlier of the two ends wins", () => {
  assert.equal(earliestDeadline(1000, 2000), 1000);
  assert.equal(earliestDeadline(2000, 1000), 1000);
});

test("a missing side does not close the paper instantly", () => {
  assert.equal(earliestDeadline(1000, null), 1000);
  assert.equal(earliestDeadline(null, 1000), 1000);
  assert.equal(earliestDeadline(null, null), null);
});

test("the full stamp carries weekday, date, time and seconds in EAT", () => {
  // 2026-03-05T07:08:09Z is 10:08:09 in Dar es Salaam, a Thursday.
  assert.equal(formatEatFull("2026-03-05T07:08:09Z"), "Alhamisi 05/03/2026 10:08:09 EAT");
});

test("the English stamp names the weekday in English", () => {
  assert.equal(formatEatFull("2026-03-05T07:08:09Z", "en"), "Thursday 05/03/2026 10:08:09 EAT");
});

test("a UTC instant near midnight rolls over to the next EAT day", () => {
  // 21:30Z is 00:30 the next day in EAT.
  assert.equal(formatEatDate("2026-03-05T21:30:00Z"), "Ijumaa 06/03/2026");
});

test("an absent or unparseable time renders a dash rather than Invalid Date", () => {
  assert.equal(formatEatFull(null), "-");
  assert.equal(formatEatFull("not a date"), "-");
  assert.equal(formatEatDate(undefined), "-");
});
