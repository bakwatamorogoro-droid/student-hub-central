import { test } from "node:test";
import assert from "node:assert/strict";

import {
  coarseDuration,
  examRank,
  examTiming,
  nextTickDelay,
  splitDuration,
  URGENT_MS,
} from "./examTiming.ts";

const AT = Date.UTC(2026, 4, 20, 9, 0, 0); // 2026-05-20 09:00 UTC
const hoursFrom = (h: number) => new Date(AT + h * 3_600_000).toISOString();

test("an exam whose window has not opened yet reports how long is left", () => {
  const t = examTiming(hoursFrom(2), hoursFrom(4), AT);
  assert.equal(t.phase, "before");
  assert.equal(t.msToStart, 2 * 3_600_000);
  assert.equal(t.progress, 0);
});

test("an exam inside its window is live, with the share of time used", () => {
  // Window is 08:00–12:00; it is 09:00, so a quarter is gone.
  const t = examTiming(hoursFrom(-1), hoursFrom(3), AT);
  assert.equal(t.phase, "live");
  assert.equal(t.progress, 0.25);
  assert.equal(t.msToEnd, 3 * 3_600_000);
});

test("an exam past its end time is ended, not live", () => {
  const t = examTiming(hoursFrom(-4), hoursFrom(-1), AT);
  assert.equal(t.phase, "ended");
  assert.equal(t.progress, 1);
  assert.equal(t.msToEnd, 0);
});

test("the boundary is inclusive: at the end instant the exam is over", () => {
  assert.equal(examTiming(hoursFrom(-2), hoursFrom(0), AT).phase, "ended");
  assert.equal(examTiming(hoursFrom(0), hoursFrom(2), AT).phase, "live");
});

test("an exam with no window at all counts as sittable, not as unscheduled-out", () => {
  // Older rows were published with no start and end. Hiding the button would
  // stop a student sitting a test the teacher had published.
  const t = examTiming(null, null, AT);
  assert.equal(t.phase, "unscheduled");
  assert.equal(t.progress, null);
  assert.equal(examRank(t.phase), examRank("live"));
});

test("an open-ended exam has no progress bar", () => {
  // A start but no end: there is no window to be part-way through.
  const t = examTiming(hoursFrom(-1), null, AT);
  assert.equal(t.phase, "live");
  assert.equal(t.progress, null);
});

test("an unparseable timestamp does not crash the card", () => {
  const t = examTiming("not-a-date", "also-not", AT);
  assert.equal(t.phase, "unscheduled");
});

test("splitDuration rounds up, so just under a minute reads as a minute", () => {
  // 59.2 s left: "0 minutes 59 seconds" invites a student to stop trying.
  assert.deepEqual(splitDuration(59_200), { hours: 0, minutes: 1, seconds: 0 });
  assert.deepEqual(splitDuration(60_000), { hours: 0, minutes: 1, seconds: 0 });
  assert.deepEqual(splitDuration(3_600_000), { hours: 1, minutes: 0, seconds: 0 });
  assert.deepEqual(splitDuration(41_000), { hours: 0, minutes: 0, seconds: 41 });
});

test("splitDuration clamps negative and non-finite input to zero", () => {
  assert.deepEqual(splitDuration(-5000), { hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(splitDuration(Number.NaN), { hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(splitDuration(null), { hours: 0, minutes: 0, seconds: 0 });
});

test("coarseDuration rounds up at the unit it shows, never down", () => {
  // 2h 59m 30s used to render as "saa 2 dakika 59" — two hours, when three are
  // nearly up. The minute is rounded first, so the hour rolls over correctly.
  assert.deepEqual(coarseDuration(2 * 3_600_000 + 59 * 60_000 + 30_000), {
    hours: 3,
    minutes: 0,
    seconds: 0,
  });
  assert.deepEqual(coarseDuration(2 * 3_600_000 + 15 * 60_000), {
    hours: 2,
    minutes: 15,
    seconds: 0,
  });
  assert.deepEqual(coarseDuration(15 * 60_000 + 41_000), { hours: 0, minutes: 16, seconds: 0 });
  // Under a minute the seconds are the whole information, so they stay.
  assert.deepEqual(coarseDuration(41_000), { hours: 0, minutes: 0, seconds: 41 });
});

test("live sorts above soon, and finished sorts last", () => {
  assert.ok(examRank("live") < examRank("before"));
  assert.ok(examRank("before") < examRank("ended"));
  assert.ok(examRank("unscheduled") < examRank("ended"));
});

test("the urgent threshold is five minutes", () => {
  assert.equal(URGENT_MS, 300_000);
});

test("the clock sleeps to the next minute rollover, not a flat second", () => {
  const now = 1_000_000;
  // 3h ahead, 20s past a minute boundary: the label changes in 40s.
  assert.equal(nextTickDelay(null, now + 3 * 3_600_000 + 40_000, now), 40_000);
  // Landing exactly on a boundary must not schedule a zero-length wake-up,
  // which would spin: wait a whole minute instead.
  assert.equal(nextTickDelay(null, now + 3 * 3_600_000, now), 60_000);
});

test("the clock ticks each second inside the last minute", () => {
  const now = 1_000_000;
  // A 45s countdown must wake every second, not once after 45s: the label
  // counts down, so a single long sleep would freeze it on its first value.
  assert.equal(nextTickDelay(null, now + 45_000, now), 1000);
  assert.equal(nextTickDelay(null, now + 5_000, now), 1000);
  // Waking slightly off a whole second still lands on the next boundary.
  assert.equal(nextTickDelay(null, now + 45_500, now), 500);
  assert.equal(nextTickDelay(null, now + 4_250, now), 250);
  // A boundary already reached is not in the future, so the timer stops. The
  // card still re-renders once into "ended", because the caller sets the clock
  // before it asks for the next delay.
  assert.equal(nextTickDelay(null, now, now), null);
});

test("the clock waits for the start before the end", () => {
  const now = 1_000_000;
  // The start is nearer, so that is the next instant worth waking for.
  assert.equal(nextTickDelay(now + 90_000, now + 3_600_000, now), 30_000);
});

test("the clock stops once the window is behind it", () => {
  const now = 1_000_000;
  assert.equal(nextTickDelay(now - 1000, now - 500, now), null);
  assert.equal(nextTickDelay(null, null, now), null);
});
