/**
 * Asking the app's own endpoint how much of a document reads as AI-written.
 *
 * Every failure is a plain outcome rather than an exception: the check is
 * advice, and a student whose work is finished must not be kept off the send
 * button because a model was slow.
 */

import { MIN_AI_TEXT_CHARS, parseAiCheck, type AiCheck } from "./aiDetection";

export type AiDetectOutcome =
  | { status: "ok"; check: AiCheck }
  | { status: "short"; chars: number }
  | { status: "unavailable"; message: string };

/** A little more than the endpoint's own limit, so its answer wins. */
const TIMEOUT_MS = 45_000;

const REASONS: Record<string, string> = {
  not_configured: "Uchunguzi wa AI haujawekwa kwenye server bado.",
  too_short: "Kazi ni fupi mno kuchunguzwa.",
  bad_key: "Uchunguzi wa AI haupatikani kwa sasa (ufunguo wa server).",
  provider: "Huduma ya AI imeshindwa kujibu. Jaribu tena baadaye.",
  unreachable: "Huduma ya AI haipatikani kwa sasa.",
  bad_reply: "AI haikutoa jibu linaloeleweka. Jaribu tena.",
};

export async function detectAi(text: string): Promise<AiDetectOutcome> {
  const body = String(text ?? "").trim();
  if (body.length < MIN_AI_TEXT_CHARS) return { status: "short", chars: body.length };

  try {
    const response = await fetch("/api/detect-ai", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: body }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload?.ok) {
      const reason = String(payload?.reason ?? "");
      return {
        status: "unavailable",
        message: REASONS[reason] ?? "Uchunguzi wa AI haupatikani kwa sasa.",
      };
    }
    const check = parseAiCheck(payload);
    if (!check) {
      return { status: "unavailable", message: "AI haikutoa jibu linaloeleweka. Jaribu tena." };
    }
    return { status: "ok", check };
  } catch {
    return {
      status: "unavailable",
      message: "Uchunguzi umeshindikana — angalia intaneti yako kisha ujaribu tena.",
    };
  }
}
