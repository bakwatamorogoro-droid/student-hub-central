import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
  MONTHLY_BUDGET_BYTES,
  budgetProblem,
  formatSize,
  isImageUpload,
  limitFor,
  conversionNote,
  sizeProblem,
} from "./uploadLimits.ts";

const image = (size: number, name = "picha.jpg") => ({ name, type: "image/jpeg", size });
const doc = (size: number, name = "kazi.pdf") => ({ name, type: "application/pdf", size });

test("a picture is recognised by its type or by its extension", () => {
  assert.equal(isImageUpload({ name: "a", type: "image/png", size: 1 }), true);
  assert.equal(isImageUpload({ name: "SCAN.JPG", type: "", size: 1 }), true);
  assert.equal(isImageUpload({ name: "kazi.pdf", type: "application/pdf", size: 1 }), false);
});

test("pictures and documents have different ceilings", () => {
  assert.equal(limitFor(image(1)), MAX_IMAGE_BYTES);
  assert.equal(limitFor(doc(1)), MAX_DOCUMENT_BYTES);
});

test("a picture over 500 KB is refused, one under it is not", () => {
  assert.equal(sizeProblem(image(400 * 1024)), null);
  assert.equal(sizeProblem(image(MAX_IMAGE_BYTES)), null);
  assert.match(String(sizeProblem(image(600 * 1024))), /Picha ni kubwa mno/);
});

test("a document keeps the 15 MB ceiling, not the picture one", () => {
  assert.equal(sizeProblem(doc(4 * 1024 * 1024)), null);
  assert.match(String(sizeProblem(doc(20 * 1024 * 1024))), /Faili ni kubwa mno/);
});

test("the monthly budget blocks the upload that would cross it", () => {
  assert.equal(budgetProblem(0, 1), null);
  assert.equal(budgetProblem(MONTHLY_BUDGET_BYTES - 10, 10), null);
  assert.match(String(budgetProblem(MONTHLY_BUDGET_BYTES - 10, 11)), /Kiwango cha mwezi kimefikiwa/);
  assert.match(String(budgetProblem(MONTHLY_BUDGET_BYTES, 1)), /Space iliyobaki ni 0 B/);
});

test("a full month reports what is left, not just that it is full", () => {
  const message = String(budgetProblem(MONTHLY_BUDGET_BYTES - 2 * 1024 * 1024, 3 * 1024 * 1024));
  assert.match(message, /Space iliyobaki ni 2 MB/);
});

test("sizes read the way an admin writes them", () => {
  assert.equal(formatSize(512), "512 B");
  assert.equal(formatSize(MAX_IMAGE_BYTES), "500 KB");
  assert.equal(formatSize(MONTHLY_BUDGET_BYTES), "500 MB");
  assert.equal(formatSize(15 * 1024 * 1024), "15 MB");
});

test("the conversion is reported with both sizes and the saving", () => {
  assert.equal(conversionNote(4 * 1024 * 1024, 420 * 1024), "Picha imepunguzwa: 4 MB → 420 KB (-90%)");
  assert.equal(conversionNote(600 * 1024, 480 * 1024), "Picha imepunguzwa: 600 KB → 480 KB (-20%)");
});

test("a picture that was already small gets no note", () => {
  assert.equal(conversionNote(400 * 1024, 400 * 1024), null);
  assert.equal(conversionNote(0, 100), null);
});
