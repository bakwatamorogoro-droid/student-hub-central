import assert from "node:assert/strict";
import test from "node:test";

import { submitHold } from "./submitHold.ts";

test("a second face holds the send", () => {
  const hold = submitHold({ faceVerdict: "multiple", audioVerdict: "quiet", audioRequired: true });
  assert.ok(hold);
  assert.match(hold.title, /mtu mwingine kwenye kamera/i);
});

test("another voice holds the send when the paper listens", () => {
  const hold = submitHold({ faceVerdict: "ok", audioVerdict: "talking", audioRequired: true });
  assert.ok(hold);
  assert.match(hold.title, /sauti/i);
});

test("a quiet room lets the send through", () => {
  assert.equal(submitHold({ faceVerdict: "ok", audioVerdict: "quiet", audioRequired: true }), null);
});

test("a paper that does not listen is not held for talking", () => {
  assert.equal(
    submitHold({ faceVerdict: "ok", audioVerdict: "talking", audioRequired: false }),
    null,
  );
});

test("an empty frame is the student's own paper to lose, not a hold", () => {
  assert.equal(
    submitHold({ faceVerdict: "absent", audioVerdict: "quiet", audioRequired: true }),
    null,
  );
});

test("looking away is a glance, not a second person", () => {
  assert.equal(
    submitHold({ faceVerdict: "looking_away", audioVerdict: "quiet", audioRequired: true }),
    null,
  );
});

test("a dead microphone warns but never traps the paper", () => {
  assert.equal(submitHold({ faceVerdict: "ok", audioVerdict: "muted", audioRequired: true }), null);
});

test("no verdicts yet means nothing to hold for", () => {
  assert.equal(submitHold({ faceVerdict: null, audioVerdict: null, audioRequired: true }), null);
});

test("a second face outranks a conversation", () => {
  const hold = submitHold({
    faceVerdict: "multiple",
    audioVerdict: "talking",
    audioRequired: true,
  });
  assert.match(hold!.title, /kamera/i);
});
