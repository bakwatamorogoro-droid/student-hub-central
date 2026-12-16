import test from "node:test";
import assert from "node:assert/strict";
import { buildMessages, chunk, normalizePhone, renderMessage } from "./whatsapp.ts";

test("the same number is written four ways and ends up one way", () => {
  assert.equal(normalizePhone("0712345678"), "255712345678");
  assert.equal(normalizePhone("+255 712 345 678"), "255712345678");
  assert.equal(normalizePhone("255712345678"), "255712345678");
  assert.equal(normalizePhone("712345678"), "255712345678");
  assert.equal(normalizePhone("00255712345678"), "255712345678");
  assert.equal(normalizePhone("0712-345-678"), "255712345678");
});

test("what cannot be a number is refused, not guessed", () => {
  assert.equal(normalizePhone(null), null);
  assert.equal(normalizePhone(""), null);
  assert.equal(normalizePhone("12345"), null);
  assert.equal(normalizePhone("+44 7700 900123"), null);
  assert.equal(normalizePhone("071234567890123456"), null);
});

test("the template fills the fields of the student it is sent to", () => {
  const text = renderMessage("Habari {jina}, reg {reg_no} — {semina}/{group} ({kozi})", {
    reg_no: "IS/2024/001",
    full_name: "Amina Hassan",
    phone: "0712345678",
    course: "IS120",
    semina: "Semina 3",
    student_group: "Group 4",
  });
  assert.equal(text, "Habari Amina Hassan, reg IS/2024/001 — Semina 3/Group 4 (IS120)");
});

test("a misspelt token stays visible instead of leaving a hole", () => {
  assert.equal(
    renderMessage("Habari {jinaa}, karibu", { reg_no: "1", full_name: "Juma", phone: null }),
    "Habari {jinaa}, karibu",
  );
});

test("students without a usable number are reported, not dropped", () => {
  const { messages, skipped } = buildMessages(
    [
      { reg_no: "A1", full_name: "Amina", phone: "0712345678" },
      { reg_no: "A2", full_name: "Juma", phone: null },
      { reg_no: "A3", full_name: "Neema", phone: "123" },
      { reg_no: "A4", full_name: "Ali", phone: "+255756111222" },
    ],
    "Habari {jina}",
  );
  assert.equal(messages.length, 2);
  assert.deepEqual(
    messages.map((m) => m.reg_no),
    ["A1", "A4"],
  );
  assert.equal(skipped.length, 2);
  assert.equal(skipped[0].reason, "Hakuna namba");
  assert.equal(skipped[1].reason, "Namba si sahihi");
});

test("two children on one phone get one message", () => {
  const { messages } = buildMessages(
    [
      { reg_no: "A1", full_name: "Amina", phone: "0712345678" },
      { reg_no: "A2", full_name: "Juma", phone: "+255712345678" },
    ],
    "Habari {jina}",
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0].full_name, "Amina");
});

test("the batch is cut into runs the server can finish", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});
