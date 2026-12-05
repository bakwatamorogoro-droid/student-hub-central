import assert from "node:assert/strict";
import test from "node:test";

import { phoneDigitsForSearch, pickExactMatches, searchFilters } from "./studentLookup.ts";

test("every spelling of the same phone number collapses to the same nine digits", () => {
  const stored = phoneDigitsForSearch("0781535530");
  assert.equal(stored, "781535530");
  assert.equal(phoneDigitsForSearch("0781 535 530"), stored);
  assert.equal(phoneDigitsForSearch("+255 781 535 530"), stored);
  assert.equal(phoneDigitsForSearch("255781535530"), stored);
  assert.equal(phoneDigitsForSearch("781535530"), stored);
});

test("a Reg Namba is never read as a phone number", () => {
  // Eleven digits, and the serial alone would have matched a phone filter.
  assert.equal(phoneDigitsForSearch("MUM2025-04-14106"), null);
  assert.equal(phoneDigitsForSearch("mum2025 04 14106"), null);
});

test("a name, or a number too short to be a phone, is not searched as one", () => {
  assert.equal(phoneDigitsForSearch("juma"), null);
  assert.equal(phoneDigitsForSearch("0712345"), null);
  assert.equal(phoneDigitsForSearch(""), null);
});

test("the query carries a phone filter only when the term is a phone number", () => {
  const phone = searchFilters("0781535530");
  assert.ok(phone.some((f) => f === "phone.ilike.%781535530%"));

  const reg = searchFilters("MUM2025-04-14106");
  assert.ok(!reg.some((f) => f.startsWith("phone.")));
  assert.ok(reg.some((f) => f.startsWith("reg_no.ilike.")));

  const name = searchFilters("Juma");
  assert.ok(!name.some((f) => f.startsWith("phone.")));
  assert.ok(name.includes("full_name.ilike.%JUMA%"));
});

test("filter syntax typed by a student cannot break the query", () => {
  const filters = searchFilters("Juma, (Ali) 100%");
  // Two filters, not four: a comma typed by a student must not split into a
  // third condition PostgREST would read as its own.
  assert.equal(filters.length, 2);
  assert.ok(filters.every((f) => !/[,()]/.test(f)));
  assert.ok(filters.some((f) => /^full_name\.ilike\.%JUMA +ALI +100%$/.test(f)));
});

test("an exact Reg Namba wins over every other match", () => {
  const rows = [
    { reg_no: "MUM2025-04-14106 ", full_name: "ASIA HAJI" },
    { reg_no: "MUM2025-04-14107", full_name: "ASIA HAJI" },
  ];
  const picked = pickExactMatches(rows, "MUM2025-04-14106");
  assert.equal(picked.length, 1);
  assert.equal(picked[0].reg_no, "MUM2025-04-14106 ");
});

test("a phone number that fits one row confirms that row", () => {
  const rows = [
    { reg_no: "MUM2025-04-14106", phone: "0781535530" },
    { reg_no: "MUM2025-04-14107", phone: "0712345678" },
  ];
  const picked = pickExactMatches(rows, "+255 781 535 530");
  assert.equal(picked.length, 1);
  assert.equal(picked[0].reg_no, "MUM2025-04-14106");
});

test("a family phone that fits two rows stays a list, so the student picks", () => {
  const rows = [
    { reg_no: "MUM2025-04-14106", phone: "0781535530" },
    { reg_no: "MUM2025-04-14107", phone: "0781535530" },
  ];
  assert.equal(pickExactMatches(rows, "0781535530").length, 2);
});

test("no exact match leaves the partial results alone", () => {
  const rows = [
    { reg_no: "MUM2025-04-14106", phone: "0781535530" },
    { reg_no: "MUM2025-04-14107", phone: "0712345678" },
  ];
  assert.equal(pickExactMatches(rows, "1410").length, 2);
});
