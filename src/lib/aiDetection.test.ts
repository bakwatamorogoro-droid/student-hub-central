import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_LEVEL_THRESHOLDS,
  MIN_AI_TEXT_CHARS,
  aiBadgeText,
  aiLevelFor,
  aiUserPrompt,
  clampPercent,
  parseAiCheck,
} from "./aiDetection.ts";

test("the level follows the percentage, at the boundaries", () => {
  assert.equal(aiLevelFor(0), "human");
  assert.equal(aiLevelFor(AI_LEVEL_THRESHOLDS.mixed - 1), "human");
  assert.equal(aiLevelFor(AI_LEVEL_THRESHOLDS.mixed), "mixed");
  assert.equal(aiLevelFor(AI_LEVEL_THRESHOLDS.ai - 1), "mixed");
  assert.equal(aiLevelFor(AI_LEVEL_THRESHOLDS.ai), "ai");
  assert.equal(aiLevelFor(100), "ai");
});

test("a percentage outside 0-100 is clamped, and nonsense is zero", () => {
  assert.equal(clampPercent(-20), 0);
  assert.equal(clampPercent(180), 100);
  assert.equal(clampPercent(72.6), 73);
  assert.equal(clampPercent("41"), 41);
  assert.equal(clampPercent("nyingi"), 0);
  assert.equal(clampPercent(Number.NaN), 0);
});

test("a reply without a percentage is no result, not 0%", () => {
  assert.equal(parseAiCheck(null), null);
  assert.equal(parseAiCheck({}), null);
  assert.equal(parseAiCheck({ percent: undefined }), null);
  assert.equal(parseAiCheck("82"), null);
});

test("a real reply becomes a check with its level and at most three signals", () => {
  const check = parseAiCheck({
    percent: 78,
    verdict: "Kazi hii inaonekana kufanywa na AI.",
    signals: ["Mistari inafanana", "Hakuna mifano", "Maneno ya jumla", "Ya nne"],
    model: "deepseek-chat",
    checked_at: "2026-12-04T10:00:00.000Z",
  });
  assert.ok(check);
  assert.equal(check?.percent, 78);
  assert.equal(check?.level, "ai");
  assert.equal(check?.signals.length, 3);
  assert.equal(check?.model, "deepseek-chat");
  assert.equal(check?.checked_at, "2026-12-04T10:00:00.000Z");
});

test("a missing verdict falls back to the level's own title, never to blank", () => {
  const check = parseAiCheck({ percent: 10 });
  assert.ok(check);
  assert.ok((check?.verdict ?? "").length > 10);
});

test("the badge says the percentage the teacher needs", () => {
  const check = parseAiCheck({ percent: 82, verdict: "x" });
  assert.equal(aiBadgeText(check), "AI 82%");
  assert.equal(aiBadgeText(null), null);
});

test("the prompt carries the text and the JSON shape the endpoint parses", () => {
  const prompt = aiUserPrompt("Kazi ya group kuhusu tawhid.");
  assert.match(prompt, /ai_percent/);
  assert.match(prompt, /Kazi ya group kuhusu tawhid\./);
});

test("a document shorter than the minimum is not worth sending", () => {
  assert.equal(MIN_AI_TEXT_CHARS, 200);
  assert.ok(aiUserPrompt("fupi").length > 0);
});
