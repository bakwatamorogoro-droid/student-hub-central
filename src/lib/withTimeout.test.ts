import { test } from "node:test";
import assert from "node:assert/strict";
import { withTimeout } from "./withTimeout.ts";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a promise that settles in time comes back unchanged", async () => {
  assert.equal(await withTimeout(Promise.resolve("kazi"), 1000, "imechelewa"), "kazi");
});

test("a slow promise is cut off with the caller's sentence", async () => {
  await assert.rejects(
    withTimeout(
      wait(200).then(() => "too late"),
      10,
      "kutuma kumekwama",
    ),
    (error: Error) => error.message === "kutuma kumekwama",
  );
});

test("a rejection is passed through as it was, not replaced by the timeout", async () => {
  const boom = new Error("storage imekataa");
  await assert.rejects(
    withTimeout(Promise.reject(boom), 1000, "kutuma kumekwama"),
    (error: Error) => error === boom,
  );
});

test("the timer is cleared once the promise wins, so the process can exit", async () => {
  const started = Date.now();
  await withTimeout(Promise.resolve(1), 50_000, "never");
  // A leaked 50s timer would keep `node --test` alive past this assertion.
  assert.ok(Date.now() - started < 1000);
});
