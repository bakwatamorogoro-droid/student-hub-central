/**
 * The only place that talks to DeepSeek.
 *
 * The browser sends the text of a group's work; this function adds the API key
 * and asks the model how much of it was machine-written. The key never reaches
 * the bundle: `DEEPSEEK_API_KEY` lives in the Vercel environment.
 *
 * The endpoint is public because the group page is public — a student does not
 * log in to submit. What keeps it from being a free model proxy is the shape of
 * the request: one short call per document, a fixed prompt, a capped input and a
 * capped answer, and no way to choose the model.
 *
 * A failure here is never a reason to block a submission. The caller treats
 * every error as "no check today" and the work still goes to the teacher.
 */

export const config = { runtime: "edge" };

import {
  AI_SYSTEM_PROMPT,
  MAX_AI_TEXT_CHARS,
  MIN_AI_TEXT_CHARS,
  aiUserPrompt,
  clampPercent,
} from "../src/lib/aiDetection.ts";

const ENDPOINT = "https://api.deepseek.com/chat/completions";
const MODEL = "deepseek-chat";
/** Edge functions get ~25s; stop well inside it so the student gets a reason. */
const TIMEOUT_MS = 20_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ ok: false, reason: "method" }, 405);

  const key = (process.env.DEEPSEEK_API_KEY ?? "").trim();
  if (!key) return json({ ok: false, reason: "not_configured" }, 503);

  let body: { text?: unknown };
  try {
    body = (await request.json()) as { text?: unknown };
  } catch {
    return json({ ok: false, reason: "bad_json" }, 400);
  }

  const text = String(body?.text ?? "").trim();
  if (text.length < MIN_AI_TEXT_CHARS) return json({ ok: false, reason: "too_short" }, 400);
  const clipped = text.slice(0, MAX_AI_TEXT_CHARS);

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        max_tokens: 400,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: AI_SYSTEM_PROMPT },
          { role: "user", content: aiUserPrompt(clipped) },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return json({ ok: false, reason: "unreachable" }, 504);
  }

  if (!response.ok) {
    // The provider's own message is not passed on: it can name the key, the
    // account or the quota, and the student has no use for any of that.
    const status = response.status === 401 || response.status === 403 ? "bad_key" : "provider";
    return json({ ok: false, reason: status }, 502);
  }

  let payload: any;
  try {
    payload = await response.json();
  } catch {
    return json({ ok: false, reason: "bad_reply" }, 502);
  }

  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string") return json({ ok: false, reason: "bad_reply" }, 502);

  let parsed: any;
  try {
    parsed = JSON.parse(content);
  } catch {
    // A model that wrapped its JSON in a sentence still has one object in it.
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) return json({ ok: false, reason: "bad_reply" }, 502);
    try {
      parsed = JSON.parse(match[0]);
    } catch {
      return json({ ok: false, reason: "bad_reply" }, 502);
    }
  }

  if (parsed?.ai_percent == null) return json({ ok: false, reason: "bad_reply" }, 502);

  const signals = Array.isArray(parsed.signals)
    ? parsed.signals
        .map((s: unknown) => String(s).trim())
        .filter(Boolean)
        .slice(0, 3)
    : [];

  return json({
    ok: true,
    percent: clampPercent(parsed.ai_percent),
    verdict: String(parsed.verdict ?? "")
      .trim()
      .slice(0, 600),
    signals,
    // The provider names the model that actually answered, which is not always
    // the alias that was asked for.
    model: String(payload?.model ?? MODEL),
    checked_at: new Date().toISOString(),
  });
}
