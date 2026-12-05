import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";

import { createResilientFetch } from "./resilientFetch.ts";
import { DB_DOWN_MESSAGE, getDbStatus, isDbDownMessage, setDbStatus } from "./dbStatus.ts";

const opts = { readTimeoutMs: 30, writeTimeoutMs: 30, retryDelayMs: 1 };

const ok = (status = 200) => new Response("[]", { status });
const hangs = () =>
  new Promise<Response>((_, reject) => {
    setTimeout(() => reject(new DOMException("aborted", "TimeoutError")), 200);
  });

beforeEach(() => setDbStatus("up"));

test("a read that times out is retried and the second answer is used", async () => {
  let calls = 0;
  const inner: typeof fetch = async () => {
    calls += 1;
    return calls === 1 ? hangs() : ok();
  };
  const res = await createResilientFetch(inner, opts)("https://db/rest/v1/exams");
  assert.equal(res.status, 200);
  assert.equal(calls, 2, "the first attempt must be retried");
  assert.equal(getDbStatus(), "up");
});

test("a read that never answers fails with the outage message and marks the db down", async () => {
  let calls = 0;
  const inner: typeof fetch = async () => {
    calls += 1;
    return hangs();
  };
  await assert.rejects(
    () => createResilientFetch(inner, opts)("https://db/rest/v1/exams"),
    (error: Error) => error.message === DB_DOWN_MESSAGE,
  );
  assert.equal(calls, 2, "one retry, no more");
  assert.equal(getDbStatus(), "down");
});

test("a write is never retried, because a repeated POST creates the row twice", async () => {
  let calls = 0;
  const inner: typeof fetch = async () => {
    calls += 1;
    return hangs();
  };
  await assert.rejects(
    () => createResilientFetch(inner, opts)("https://db/rest/v1/submissions", { method: "POST" }),
    (error: Error) => error.message === DB_DOWN_MESSAGE,
  );
  assert.equal(calls, 1);
});

test("a 4xx is the database answering: no retry, and the db stays up", async () => {
  let calls = 0;
  const inner: typeof fetch = async () => {
    calls += 1;
    return ok(400);
  };
  const res = await createResilientFetch(inner, opts)("https://db/rest/v1/exams");
  assert.equal(res.status, 400);
  assert.equal(calls, 1);
  assert.equal(getDbStatus(), "up");
});

test("a 503 is retried once before the failure is reported", async () => {
  let calls = 0;
  const inner: typeof fetch = async () => {
    calls += 1;
    return calls === 1 ? ok(503) : ok(200);
  };
  const res = await createResilientFetch(inner, opts)("https://db/rest/v1/exams");
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  assert.equal(getDbStatus(), "up");
});

test("a persistent 503 is returned so the caller sees the status, and the db is marked down", async () => {
  const inner: typeof fetch = async () => ok(503);
  const res = await createResilientFetch(inner, opts)("https://db/rest/v1/exams");
  assert.equal(res.status, 503);
  assert.equal(getDbStatus(), "down");
});

test("a caller's own abort is passed through, not treated as an outage", async () => {
  const controller = new AbortController();
  const inner: typeof fetch = async () => {
    controller.abort();
    throw new DOMException("aborted", "AbortError");
  };
  await assert.rejects(() =>
    createResilientFetch(inner, opts)("https://db/rest/v1/exams", { signal: controller.signal }),
  );
  assert.equal(getDbStatus(), "up");
});

test("the timeout covers the caller's signal, so an abort still ends the request", async () => {
  const controller = new AbortController();
  const seen: AbortSignal[] = [];
  const inner: typeof fetch = async (_input, init) => {
    seen.push(init!.signal as AbortSignal);
    controller.abort();
    return ok();
  };
  await createResilientFetch(inner, opts)("https://db/rest/v1/exams", {
    signal: controller.signal,
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].aborted, true);
});

test("an unreachable database is not mistaken for a missing column", () => {
  assert.equal(isDbDownMessage(DB_DOWN_MESSAGE), true);
  assert.equal(isDbDownMessage(`DatabaseUnavailableError: ${DB_DOWN_MESSAGE}`), true);
  assert.equal(isDbDownMessage("TypeError: Failed to fetch"), true);
  assert.equal(isDbDownMessage("AbortError: The user aborted a request."), true);
  assert.equal(isDbDownMessage("column submissions.live_distance_m does not exist"), false);
  assert.equal(isDbDownMessage(""), false);
  assert.equal(isDbDownMessage(undefined), false);
});
