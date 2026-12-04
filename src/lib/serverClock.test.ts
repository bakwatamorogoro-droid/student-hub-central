import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clockIsSynced,
  clockOffsetFrom,
  clockOffsetMs,
  serverNow,
  syncServerClock,
} from "./serverClock.ts";

test("a device that is behind is corrected forward, one that is ahead backward", () => {
  // Server is five minutes ahead of the phone: the phone must add five minutes.
  assert.equal(clockOffsetFrom(1_000_000 + 300_000, 1_000_000, 1_000_000), 300_000);
  // Server is five minutes behind: the phone must subtract.
  assert.equal(clockOffsetFrom(1_000_000 - 300_000, 1_000_000, 1_000_000), -300_000);
  // Two clocks that agree need no correction.
  assert.equal(clockOffsetFrom(1_000_000, 1_000_000, 1_000_000), 0);
});

test("the round trip is halved rather than counted against the server", () => {
  // The request left at 1000 and the reply arrived at 1400, so the server was
  // read at about 1200. A server at 5200 is 4000 ms ahead of the phone — not
  // 4200, which is what measuring against the arrival time would claim.
  assert.equal(clockOffsetFrom(5200, 1000, 1400), 4000);
});

test("an unusable answer leaves the clock alone", async () => {
  const before = clockOffsetMs();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ now: null }), { status: 200 })) as typeof fetch;
  try {
    await syncServerClock(true);
    assert.equal(clockOffsetMs(), before);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a network failure leaves the clock alone and does not throw", async () => {
  const before = clockOffsetMs();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  try {
    await syncServerClock(true);
    assert.equal(clockOffsetMs(), before);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a good reading moves serverNow by the offset the server reported", async () => {
  const realFetch = globalThis.fetch;
  const skew = 300_000;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ now: Date.now() + skew }), {
      status: 200,
    })) as typeof fetch;
  try {
    await syncServerClock(true);
    assert.equal(clockIsSynced(), true);
    const drift = Math.abs(clockOffsetMs() - skew);
    // The stub answers instantly, so the round trip is a millisecond or two.
    assert.ok(drift < 1000, `offset drifted by ${drift} ms`);
    assert.ok(Math.abs(serverNow() - (Date.now() + skew)) < 1000);
  } finally {
    globalThis.fetch = realFetch;
  }
});
