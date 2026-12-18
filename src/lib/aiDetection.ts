/**
 * How much of a group's work reads as machine-written.
 *
 * The number itself comes from DeepSeek, through `api/detect-ai.ts`. This module
 * holds the parts that must not depend on the network: what a percentage means,
 * the words the student and the teacher read, and the check that a reply from
 * the model is a real result rather than a shape we would render as "0%".
 *
 * Kept import-free so `node --test` can exercise it.
 */

export type AiLevel = "human" | "mixed" | "ai";

export type AiCheck = {
  /** 0-100: the share of the work the model judged machine-written. */
  percent: number;
  level: AiLevel;
  /** One or two sentences for the student, in Swahili. */
  verdict: string;
  /** Short reasons, at most three, each a handful of words. */
  signals: string[];
  /** ISO time the check ran. */
  checked_at: string;
  /** Which model answered, for the teacher's benefit. */
  model?: string;
};

/** Below this there is not enough prose for any judgement to mean anything. */
export const MIN_AI_TEXT_CHARS = 200;

/** The model is asked about at most this much text: the start carries the voice. */
export const MAX_AI_TEXT_CHARS = 12_000;

/** 70 and above is called AI; 35-69 is "some of it"; below that reads as the student. */
export const AI_LEVEL_THRESHOLDS = { mixed: 35, ai: 70 } as const;

export function clampPercent(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

export function aiLevelFor(percent: number): AiLevel {
  const p = clampPercent(percent);
  if (p >= AI_LEVEL_THRESHOLDS.ai) return "ai";
  if (p >= AI_LEVEL_THRESHOLDS.mixed) return "mixed";
  return "human";
}

/**
 * What the student is told, by level.
 *
 * The wording deliberately stops short of an accusation: a detector is an
 * estimate, and a student who wrote every word themselves must not be called a
 * cheat by a percentage. Each level says what to do next.
 */
export const AI_LEVEL_COPY: Record<AiLevel, { title: string; body: string; tone: string }> = {
  human: {
    title: "Kazi yako inaonekana kufanywa na wewe mwenyewe",
    body: "Mtindo wa kuandika ni wako. Endelea hivyo — mwalimu atafurahi kuona kazi yako halisi.",
    tone: "good",
  },
  mixed: {
    title: "Sehemu ya kazi inaonekana kama ya AI",
    body:
      "Baadhi ya sentensi zina mtindo unaofanana na wa AI. Andika upya sehemu hizo kwa maneno " +
      "yako, ongeza mifano ya kweli unayoifahamu, kisha angalia tena kabla ya kutuma.",
    tone: "warn",
  },
  ai: {
    title: "Kazi hii inaonekana kufanywa na AI",
    body:
      "Mwalimu ataona alama hii pamoja na kazi yako. Tafadhali andika kwa maneno yako " +
      "mwenyewe; kama ulitumia AI kama msaada, andika upya kwa lugha yako na uongeze " +
      "mifano ya darasani.",
    tone: "bad",
  },
};

/** "Hii ni makadirio, sio hukumu" — shown with every result. */
export const AI_DISCLAIMER =
  "Hii ni makadirio ya AI, sio hukumu. Mwalimu wako ndiye anayeamua mwisho.";

export function aiLevelLabel(level: AiLevel): string {
  if (level === "ai") return "Inaonekana ya AI";
  if (level === "mixed") return "Mchanganyiko";
  return "Ya mwanadamu";
}

/** "AI 82%" — short enough for a badge in the teacher's list. */
export function aiBadgeText(check: AiCheck | null | undefined): string | null {
  if (!check) return null;
  return `AI ${clampPercent(check.percent)}%`;
}

/**
 * Reads the endpoint's answer.
 *
 * A missing or malformed percentage is `null`, not zero: a broken reply must not
 * be shown to a student as "0% AI", which would read as a clean bill of health.
 */
export function parseAiCheck(payload: unknown): AiCheck | null {
  if (!payload || typeof payload !== "object") return null;
  const raw = payload as Record<string, unknown>;
  if (raw.percent == null) return null;
  const percent = clampPercent(raw.percent);
  const verdict = String(raw.verdict ?? "").trim();
  const signals = Array.isArray(raw.signals)
    ? raw.signals
        .map((s) => String(s).trim())
        .filter(Boolean)
        .slice(0, 3)
    : [];
  const checked_at = String(raw.checked_at ?? "").trim() || new Date().toISOString();
  const model = String(raw.model ?? "").trim();
  return {
    percent,
    level: aiLevelFor(percent),
    verdict: verdict || AI_LEVEL_COPY[aiLevelFor(percent)].title,
    signals,
    checked_at,
    ...(model ? { model } : {}),
  };
}

/** The instruction sent to the model. Kept here so the wording is reviewable. */
export const AI_SYSTEM_PROMPT = [
  "You are an academic integrity reviewer for an Islamic-studies college in Tanzania.",
  "You read a student's coursework and estimate what share of it was written by an AI assistant",
  "rather than by the student.",
  "",
  "Judge only from the text. Signals of machine writing: uniform sentence rhythm, generic filler,",
  "transitions that say nothing, lists that restate the question, no local examples, no personal",
  "detail, flawless but empty formality, and sudden changes of register inside one document.",
  "Do not punish correct formal Swahili or English: students are taught to write formally, and a",
  "well-organised answer is not by itself machine-written. Quote-ready concrete detail, uneven",
  "sentence length, small errors and personal examples all point to a human author.",
  "",
  "Answer with JSON only, no prose around it.",
].join("\n");

export function aiUserPrompt(text: string): string {
  const body = String(text ?? "").slice(0, MAX_AI_TEXT_CHARS);
  return [
    "Estimate the share of the text below that was written by an AI assistant.",
    'Reply as JSON: {"ai_percent": <number 0-100>, "verdict": "<max 2 sentences in Swahili,',
    'addressed to the student>", "signals": ["<max 3 short reasons in Swahili, max 12 words each>"]}',
    "",
    "TEXT:",
    body,
  ].join("\n");
}
