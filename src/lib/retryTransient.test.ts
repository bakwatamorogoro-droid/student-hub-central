import test from "node:test";
import assert from "node:assert/strict";

import { isTransientDbError, retryTransient } from "./retryTransient.ts";

test("isTransientDbError separates 'try again' from 'wrong request'", () => {
  assert.equal(isTransientDbError({ status: 429 }), true);
  assert.equal(isTransientDbError({ status: 503 }), true);
  assert.equal(isTransientDbError({ statusCode: 504 }), true);
  assert.equal(isTransientDbError({ code: "ECONNRESET" }), true);
  assert.equal(isTransientDbError({ message: "TypeError: Failed to fetch" }), true);
  assert.equal(
    isTransientDbError({ message: "canceling statement due to statement timeout" }),
    true,
  );

  assert.equal(isTransientDbError({ status: 400 }), false);
  assert.equal(isTransientDbError({ status: 401 }), false);
  assert.equal(isTransientDbError({ code: "23505", message: "duplicate key value" }), false);
  assert.equal(isTransientDbError({ code: "PGRST204" }), false);
  assert.equal(isTransientDbError(null), false);
  assert.equal(isTransientDbError(undefined), false);
});

const silent = { sleep: async () => {}, random: () => 0.5 };

test("a first-try success is not retried", async () => {
  let calls = 0;
  const result = await retryTransient(
    async () => {
      calls++;
      return { error: null };
    },
    (r) => r.error,
    silent,
  );
  assert.equal(calls, 1);
  assert.equal(result.error, null);
});

test("a transient failure is retried and the success is returned", async () => {
  let calls = 0;
  const result = await retryTransient(
    async () => {
      calls++;
      return calls < 3 ? { error: { status: 503 } } : { error: null };
    },
    (r) => r.error,
    silent,
  );
  assert.equal(calls, 3);
  assert.equal(result.error, null);
});

test("a non-transient failure is handed back at once", async () => {
  let calls = 0;
  const result = await retryTransient(
    async () => {
      calls++;
      return { error: { status: 400, message: "invalid input syntax" } };
    },
    (r) => r.error,
    silent,
  );
  assert.equal(calls, 1);
  assert.deepEqual(result.error, { status: 400, message: "invalid input syntax" });
});

test("retries stop at the attempt limit and keep the last error", async () => {
  let calls = 0;
  const result = await retryTransient(
    async () => {
      calls++;
      return { error: { status: 429 } };
    },
    (r) => r.error,
    { ...silent, attempts: 4 },
  );
  assert.equal(calls, 4);
  assert.equal((result.error as { status: number }).status, 429);
});

test("backoff grows and stays inside the jitter window", async () => {
  const waits: number[] = [];
  await retryTransient(
    async () => ({ error: { status: 503 } }),
    (r) => r.error,
    {
      attempts: 4,
      baseDelayMs: 100,
      maxDelayMs: 1000,
      random: () => 0.5,
      sleep: async (ms) => {
        waits.push(ms);
      },
    },
  );
  assert.deepEqual(waits, [100, 200, 400]);
});

test("the delay is capped so a long outage does not sleep for minutes", async () => {
  const waits: number[] = [];
  await retryTransient(
    async () => ({ error: { status: 503 } }),
    (r) => r.error,
    {
      attempts: 6,
      baseDelayMs: 1000,
      maxDelayMs: 3000,
      random: () => 0.5,
      sleep: async (ms) => {
        waits.push(ms);
      },
    },
  );
  assert.deepEqual(waits, [1000, 2000, 3000, 3000, 3000]);
});
