import assert from "node:assert/strict";
import test from "node:test";

import { withDeadline } from "./deadline.ts";

test("withDeadline returns the work's value when it finishes in time", async () => {
  const value = await withDeadline(Promise.resolve("from the network"), "local", 1000);
  assert.equal(value, "from the network");
});

test("withDeadline falls back when the work is slower than the budget", async () => {
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 80));
  const value = await withDeadline(slow, "local", 10);
  assert.equal(value, "local");
});

test("withDeadline falls back when the work rejects", async () => {
  const failing = Promise.reject(new Error("offline"));
  const value = await withDeadline(failing, "local", 1000);
  assert.equal(value, "local");
});

test("withDeadline does not reject when the work rejects after the deadline", async () => {
  let rejectLate: (e: Error) => void = () => {};
  const slowFailure = new Promise<string>((_, reject) => {
    rejectLate = reject;
  });
  const value = await withDeadline(slowFailure, "local", 10);
  assert.equal(value, "local");
  // The abandoned promise rejecting later must not become an unhandled rejection.
  rejectLate(new Error("too late"));
  await new Promise((r) => setTimeout(r, 20));
});

test("withDeadline resolves immediately for a zero budget, never hanging", async () => {
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 50));
  const value = await withDeadline(slow, "local", 0);
  assert.equal(value, "local");
});
