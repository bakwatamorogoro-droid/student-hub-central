import { DB_DOWN_MESSAGE, setDbStatus } from "./dbStatus.ts";

/**
 * A `fetch` for Supabase that gives up instead of hanging forever.
 *
 * Without it a dead database is indistinguishable from a slow one: every query
 * sat on the socket until Cloudflare cut it at ~20 s, so a page showed its
 * "Inapakia…" state for half a minute and then an empty list. The student in
 * front of it concluded the data was lost. Two changes fix that: a per-request
 * timeout, and a second attempt for reads (which are safe to repeat) so a
 * single dropped connection is not an error.
 *
 * The timeout is enforced by racing the request against a timer, not only by
 * aborting it. `AbortController` does not cancel a request that is waiting on a
 * CORS preflight, and during an outage that preflight hangs too.
 *
 * The clock stops when the response headers arrive, not when the last byte does:
 * a large answer on a slow phone may take a while to download, but that is
 * progress, and killing it would be wrong. Eight seconds to a first byte is a
 * dead connection, not a slow one.
 *
 * Writes are never retried. A repeated POST can create the row twice, and a
 * duplicate submission is worse than an error message.
 */

export const READ_TIMEOUT_MS = 8_000;
export const WRITE_TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 400;

const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface ResilientFetchOptions {
  readTimeoutMs?: number;
  writeTimeoutMs?: number;
  retryDelayMs?: number;
}

interface TimeoutHandle {
  signal: AbortSignal;
  /** Rejects when the deadline passes, whether or not the socket notices. */
  expired: Promise<never>;
  done: () => void;
}

function timeoutSignal(ms: number, parent?: AbortSignal | null): TimeoutHandle {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const reason = new DOMException(`Request timed out after ${ms} ms`, "TimeoutError");
      controller.abort(reason);
      reject(reason);
    }, ms);
  });
  // The loser of the race must not surface as an unhandled rejection.
  expired.catch(() => {});

  if (parent) {
    if (parent.aborted) controller.abort(parent.reason);
    else parent.addEventListener("abort", () => controller.abort(parent.reason), { once: true });
  }

  return {
    signal: controller.signal,
    expired,
    done: () => {
      if (timer) clearTimeout(timer);
    },
  };
}

function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== "undefined" && input instanceof Request) return input.method.toUpperCase();
  return "GET";
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createResilientFetch(
  inner: typeof fetch = fetch,
  options: ResilientFetchOptions = {},
): typeof fetch {
  const readTimeoutMs = options.readTimeoutMs ?? READ_TIMEOUT_MS;
  const writeTimeoutMs = options.writeTimeoutMs ?? WRITE_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;

  return async function resilientFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const method = methodOf(input, init);
    const repeatable = IDEMPOTENT_METHODS.has(method);
    const attempts = repeatable ? 2 : 1;
    const timeoutMs = repeatable ? readTimeoutMs : writeTimeoutMs;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const isLast = attempt === attempts;
      const timeout = timeoutSignal(timeoutMs, init?.signal);
      try {
        const response = await Promise.race([
          inner(input, { ...init, signal: timeout.signal }),
          timeout.expired,
        ]);
        // 4xx is the database answering: the query is wrong, the server is fine.
        if (response.status < 500) {
          setDbStatus("up");
          return response;
        }
        if (isLast) {
          setDbStatus("down");
          return response;
        }
      } catch (error) {
        // A caller's own abort is not an outage.
        if (init?.signal?.aborted) throw error;
        if (isLast) setDbStatus("down");
      } finally {
        timeout.done();
      }
      await sleep(retryDelayMs);
    }

    const failure = new Error(DB_DOWN_MESSAGE);
    failure.name = "DatabaseUnavailableError";
    throw failure;
  };
}
