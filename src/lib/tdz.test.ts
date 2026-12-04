import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

/**
 * A variable declared below an early `return` is not the one that runs first.
 *
 * The exam page shipped with `const isAnswered` declared after the start gate's
 * early return, while a heartbeat effect above it read the name. Rendering the
 * gate skipped the declaration, so the effect threw
 * `ReferenceError: Cannot access 'isAnswered' before initialization` and the
 * whole page fell into the error boundary — the exam could not be started at
 * all. Neither `tsc` nor the build can see this: the code is well typed and it
 * parses. So it is checked here, over the source tree, on every test run.
 */

function containsReturnOutsideFunctions(node: ts.Node): boolean {
  let found = false;
  const walk = (n: ts.Node) => {
    if (found) return;
    if (ts.isReturnStatement(n)) {
      found = true;
      return;
    }
    if (ts.isFunctionLike(n) && n !== node) return;
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

function isTypePosition(id: ts.Identifier): boolean {
  let p = id.parent as ts.Node | undefined;
  while (p && !ts.isStatement(p)) {
    if (ts.isTypeNode(p)) return true;
    if (ts.isPropertySignature(p) || ts.isMethodSignature(p)) return true;
    p = p.parent as ts.Node | undefined;
  }
  return false;
}

function collectReferences(node: ts.Node, out: Set<string>): void {
  const walk = (n: ts.Node) => {
    if (ts.isIdentifier(n) && !isTypePosition(n)) {
      const p = n.parent as ts.Node | undefined;
      const isPropertyName =
        p &&
        (ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p)) &&
        (p as ts.PropertyAccessExpression | ts.PropertyAssignment).name === n;
      const isDeclarationName =
        p && (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p));
      if (!isPropertyName && !isDeclarationName) out.add(n.text);
    }
    ts.forEachChild(n, walk);
  };
  walk(node);
}

type Hazard = { line: number; name: string };

export function findHazards(fileName: string, text: string): Hazard[] {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hazards: Hazard[] = [];

  const walk = (node: ts.Node) => {
    const body = ts.isFunctionLike(node) ? (node as ts.FunctionLikeDeclaration).body : undefined;
    if (body && ts.isBlock(body)) {
      const gate = body.statements.find((s: ts.Statement) => containsReturnOutsideFunctions(s));
      if (gate) {
        const usedAbove = new Set<string>();
        for (const st of body.statements) {
          if (st === gate) break;
          collectReferences(st, usedAbove);
        }
        for (const st of body.statements) {
          if (st.getStart(sf) <= gate.getEnd()) continue;
          if (!ts.isVariableStatement(st)) continue;
          for (const d of st.declarationList.declarations) {
            if (ts.isIdentifier(d.name) && usedAbove.has(d.name.text)) {
              hazards.push({
                line: sf.getLineAndCharacterOfPosition(st.getStart(sf)).line + 1,
                name: d.name.text,
              });
            }
          }
        }
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return hazards;
}

const BAD = `
function Page() {
  useEffect(() => {
    console.log(answered);
  }, []);
  if (!ready) return null;
  const answered = 1;
  return answered;
}
`;

const GOOD = `
function Page() {
  if (!ready) return null;
  const answered = 1;
  useEffect(() => {
    console.log(answered);
  }, [answered]);
  return answered;
}
`;

test("findHazards reports a variable read above the early return that guards it", () => {
  const hazards = findHazards("probe.tsx", BAD);
  assert.deepEqual(
    hazards.map((h) => h.name),
    ["answered"],
  );
});

test("findHazards accepts a declaration that only later code reads", () => {
  assert.deepEqual(findHazards("probe.tsx", GOOD), []);
});

test("no source file reads a variable that its early return can skip", () => {
  const root = join(import.meta.dirname, "..");
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name) && !e.name.endsWith(".test.ts"))
    .map((e) => join(e.parentPath, e.name));

  const found: string[] = [];
  for (const file of files) {
    for (const h of findHazards(file, readFileSync(file, "utf8"))) {
      found.push(`${file.replace(root + "/", "src/")}:${h.line} ${h.name}`);
    }
  }
  assert.deepEqual(
    found,
    [],
    `declared below an early return, read above it:\n${found.join("\n")}`,
  );
});
