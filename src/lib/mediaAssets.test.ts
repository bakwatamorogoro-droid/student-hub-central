import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import * as media from "./mediaAssets.ts";

const publicDir = fileURLToPath(new URL("../../public", import.meta.url));

const paths = Object.entries<string>(media).filter((entry) => typeof entry[1] === "string");

test("every exported asset resolves to a file that was actually shipped", () => {
  assert.ok(paths.length > 0);
  for (const [name, path] of paths) {
    assert.match(path, /^\/media\//, `${name} must be served from /media/`);
    const file = statSync(publicDir + path);
    assert.ok(file.size > 0, `${name} (${path}) is an empty file`);
  }
});

// A path that 404s renders as a broken image with no console error the owner
// would notice, so the empty-state photo is pinned by name here.
test("the no-exams illustration is present and heavy enough to be a photo", () => {
  const file = statSync(publicDir + media.NO_EXAMS_IMAGE);
  assert.ok(file.size > 20_000, "the empty-state photo looks like a placeholder");
});
