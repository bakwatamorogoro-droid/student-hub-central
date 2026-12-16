/**
 * The only place that talks to Evolution API.
 *
 * The WhatsApp instance is a long-running service, so its address and key live
 * on the server and never in the bundle: the browser sends the text and the
 * numbers, this function adds the `apikey` header and calls Evolution.
 *
 * The caller has to present `x-admin-key`, which is compared against
 * `WHATSAPP_ADMIN_KEY`. The admin screens themselves are unlocked in the browser
 * (see `admin-session.ts`), so that header is what keeps a stranger from using
 * this endpoint as a free messaging gateway. Without the environment variable
 * the endpoint refuses everything — an unconfigured deploy must not send.
 *
 * At most `MAX_PER_REQUEST` messages go out per call: a Vercel function has a
 * wall-clock limit, and half a batch that was reported as sent is worse than a
 * smaller batch the caller can retry.
 */

export const config = { runtime: "edge" };

const MAX_PER_REQUEST = 20;
const PER_MESSAGE_TIMEOUT_MS = 12_000;

interface SendItem {
  to: string;
  text: string;
  reg_no?: string;
  full_name?: string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function settings() {
  const base = (process.env.EVOLUTION_API_URL ?? "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.EVOLUTION_API_KEY ?? "").trim();
  const instance = (process.env.EVOLUTION_INSTANCE ?? "").trim();
  const adminKey = (process.env.WHATSAPP_ADMIN_KEY ?? "").trim();
  return { base, apiKey, instance, adminKey, configured: Boolean(base && apiKey && instance) };
}

async function evolution(
  path: string,
  init: { method: string; body?: unknown },
): Promise<{ ok: boolean; status: number; data: any }> {
  const { base, apiKey } = settings();
  const response = await fetch(`${base}${path}`, {
    method: init.method,
    headers: {
      "content-type": "application/json",
      apikey: apiKey,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(PER_MESSAGE_TIMEOUT_MS),
  });
  const text = await response.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Evolution answers plain text on some errors; the text is the message.
  }
  return { ok: response.ok, status: response.status, data };
}

async function status() {
  const { configured, instance } = settings();
  if (!configured) {
    return json({
      configured: false,
      connected: false,
      state: "not_configured",
      instance: instance || null,
    });
  }
  try {
    const result = await evolution(`/instance/connectionState/${encodeURIComponent(instance)}`, {
      method: "GET",
    });
    const state = result.data?.instance?.state ?? result.data?.state ?? null;
    return json({
      configured: true,
      connected: state === "open",
      state: state ?? (result.ok ? "unknown" : "error"),
      instance,
      detail: result.ok ? null : result.data,
    });
  } catch (error) {
    return json({
      configured: true,
      connected: false,
      state: "unreachable",
      instance,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

async function send(messages: SendItem[], dryRun: boolean) {
  const { configured, instance } = settings();
  if (!configured) return json({ error: "not_configured" }, 503);
  if (!Array.isArray(messages) || messages.length === 0) return json({ error: "no_messages" }, 400);
  if (messages.length > MAX_PER_REQUEST)
    return json({ error: "too_many", max: MAX_PER_REQUEST }, 400);

  const results: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    const to = String(message.to ?? "").replace(/\D/g, "");
    const text = String(message.text ?? "");
    if (!/^\d{10,15}$/.test(to) || !text.trim()) {
      results.push({ to, ok: false, error: "Namba au ujumbe si sahihi" });
      continue;
    }
    if (dryRun) {
      results.push({ to, ok: true, dryRun: true });
      continue;
    }
    try {
      const result = await evolution(`/message/sendText/${encodeURIComponent(instance)}`, {
        method: "POST",
        body: {
          number: to,
          text,
          options: { delay: 1200, presence: "composing", linkPreview: false },
        },
      });
      if (result.ok) {
        results.push({ to, ok: true, id: result.data?.key?.id ?? null });
      } else {
        const detail =
          typeof result.data === "string"
            ? result.data
            : (result.data?.message ?? result.data?.error ?? `HTTP ${result.status}`);
        results.push({ to, ok: false, error: String(detail).slice(0, 300) });
      }
    } catch (error) {
      results.push({
        to,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return json({ results, dryRun });
}

async function check(numbers: string[]) {
  const { configured, instance } = settings();
  if (!configured) return json({ error: "not_configured" }, 503);
  const list = (numbers ?? []).map((n) => String(n).replace(/\D/g, "")).filter(Boolean);
  if (list.length === 0) return json({ error: "no_numbers" }, 400);
  const result = await evolution(`/chat/whatsappNumbers/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: { numbers: list.slice(0, MAX_PER_REQUEST) },
  });
  return json({ ok: result.ok, numbers: result.data });
}

export default async function handler(request: Request): Promise<Response> {
  const { adminKey } = settings();
  if (!adminKey) return json({ error: "admin_key_not_set" }, 503);
  if ((request.headers.get("x-admin-key") ?? "") !== adminKey) {
    return json({ error: "unauthorized" }, 401);
  }

  if (request.method === "GET") return status();

  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }

  switch (body?.action) {
    case "send":
      return send(body.messages, Boolean(body.dryRun));
    case "check":
      return check(body.numbers);
    default:
      return json({ error: "unknown_action" }, 400);
  }
}
