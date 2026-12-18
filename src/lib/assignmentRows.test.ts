import test from "node:test";
import assert from "node:assert/strict";
import {
  forGroupPage,
  forIndividualPage,
  isAssignmentOpen,
  openAssignmentsFromRows,
  submittable,
  toOpenAssignment,
  visibleForStudent,
} from "./assignmentRows.ts";
import { encodeAssignmentKind } from "./assignmentKind.ts";

const groupRow = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  title: "Kazi ya Group 1",
  uploaded_by: encodeAssignmentKind("presentation_group"),
  is_assignment: true,
  active: true,
  points: 40,
  target_study_year: 2,
  target_academic_year: "2025/2026",
  ...over,
});

test("a row with no `active` flag counts as open", () => {
  const row = toOpenAssignment(groupRow({ active: null }));
  assert.equal(row.isOpen, true);
  assert.equal(isAssignmentOpen(row), true);
});

test("only an explicit false closes an assignment", () => {
  assert.equal(toOpenAssignment(groupRow({ active: false })).isOpen, false);
  assert.equal(isAssignmentOpen(toOpenAssignment(groupRow({ active: false }))), false);
  assert.equal(isAssignmentOpen(null), false);
});

test("a closed assignment still reaches the page that lists it", () => {
  const rows = openAssignmentsFromRows([
    groupRow({ id: "open", active: true }),
    groupRow({ id: "closed", active: false }),
  ]);
  assert.deepEqual(
    forGroupPage(rows).map((a) => a.id),
    ["open", "closed"],
  );
});

test("only open rows are offered for sending", () => {
  const rows = openAssignmentsFromRows([
    groupRow({ id: "open", active: true }),
    groupRow({ id: "closed", active: false }),
  ]);
  assert.deepEqual(
    submittable(rows).map((a) => a.id),
    ["open"],
  );
});

test("the group page never offers an individual assignment", () => {
  const rows = openAssignmentsFromRows([
    groupRow({ id: "g", uploaded_by: encodeAssignmentKind("presentation_group") }),
    groupRow({ id: "i", uploaded_by: encodeAssignmentKind("individual") }),
  ]);
  assert.deepEqual(
    forGroupPage(rows).map((a) => a.id),
    ["g"],
  );
  assert.deepEqual(
    forIndividualPage(rows).map((a) => a.id),
    ["i"],
  );
});

test("a student sees their own year and semester, open or closed", () => {
  const student = {
    reg_no: "MUM2024-04-14106",
    study_year: 2,
    academic_year: "2025/2026",
  };
  const rows = openAssignmentsFromRows([
    groupRow({ id: "mine", active: false }),
    groupRow({ id: "other", target_study_year: 4 }),
  ]);
  assert.deepEqual(
    visibleForStudent(rows, student).map((a) => a.id),
    ["mine"],
  );
});

test("no student, no list", () => {
  assert.deepEqual(visibleForStudent(openAssignmentsFromRows([groupRow()]), null), []);
});
