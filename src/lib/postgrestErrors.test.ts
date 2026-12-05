import assert from "node:assert/strict";
import test from "node:test";

import { missingColumn, missingEmbed } from "./postgrestErrors.ts";

test("the missing column is read out of the PostgREST message", () => {
  const error = {
    code: "42703",
    message: "column submissions.live_distance_m does not exist",
  };
  assert.equal(missingColumn(error), "live_distance_m");
});

test("a Postgres-style message names the column too", () => {
  assert.equal(
    missingColumn({
      code: "42703",
      message: 'column "answered_count" of relation "submissions" does not exist',
    }),
    "answered_count",
  );
});

test("a 42703 with no column in the message names nothing", () => {
  // Guessing here is what dropped students(full_name) and emptied the panel.
  assert.equal(missingColumn({ code: "42703", message: "column does not exist" }), null);
});

test("a non-column error is not read as a missing column", () => {
  assert.equal(missingColumn({ code: "PGRST200", message: "Could not find a relationship" }), null);
  assert.equal(missingColumn(null), null);
  assert.equal(missingColumn(undefined), null);
});

test("a missing column is not mistaken for a missing embed", () => {
  const error = { code: "42703", message: "column submissions.live_distance_m does not exist" };
  assert.equal(missingEmbed(error, "students"), false);
});

test("a broken embed is recognised", () => {
  const error = {
    code: "PGRST200",
    message:
      "Could not find a relationship between 'submissions' and 'students' in the schema cache",
  };
  assert.equal(missingEmbed(error, "students"), true);
  assert.equal(missingEmbed(error, "exams"), false);
});
