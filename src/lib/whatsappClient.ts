/**
 * The browser half of the WhatsApp sender.
 *
 * The admin key is typed once by the teacher and kept in this browser only: the
 * server compares it with `WHATSAPP_ADMIN_KEY`, and because it is not in the
 * bundle, someone who reads the site's JavaScript still cannot send messages.
 */

import { storageGet, storageSet } from "@/lib/safe-storage";
import type { OutgoingMessage } from "@/lib/whatsapp";

const KEY = "whatsapp_admin_key";

export function getWhatsappKey(): string {
  return storageGet(KEY) ?? "";
}

export function setWhatsappKey(value: string): void {
  storageSet(KEY, value.trim());
}

export interface ConnectionStatus {
  configured: boolean;
  connected: boolean;
  state: string;
  instance: string | null;
  detail?: unknown;
}

export interface SendResult {
  to: string;
  ok: boolean;
  error?: string;
  id?: string | null;
  dryRun?: boolean;
}

async function call(init: RequestInit): Promise<{ status: number; data: any }> {
  const response = await fetch("/api/whatsapp", {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-admin-key": getWhatsappKey(),
      ...(init.headers ?? {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

export async function whatsappStatus(): Promise<ConnectionStatus> {
  const { status, data } = await call({ method: "GET" });
  if (status === 401) {
    return { configured: false, connected: false, state: "unauthorized", instance: null };
  }
  if (status === 503 && data?.error === "admin_key_not_set") {
    return { configured: false, connected: false, state: "admin_key_not_set", instance: null };
  }
  return {
    configured: Boolean(data?.configured),
    connected: Boolean(data?.connected),
    state: String(data?.state ?? "unknown"),
    instance: data?.instance ?? null,
    detail: data?.detail ?? null,
  };
}

export async function whatsappSend(
  messages: Pick<OutgoingMessage, "to" | "text">[],
  dryRun: boolean,
): Promise<{ status: number; results: SendResult[]; error?: string }> {
  const { status, data } = await call({
    method: "POST",
    body: JSON.stringify({ action: "send", messages, dryRun }),
  });
  if (!Array.isArray(data?.results)) {
    return { status, results: [], error: String(data?.error ?? `HTTP ${status}`) };
  }
  return { status, results: data.results as SendResult[] };
}
