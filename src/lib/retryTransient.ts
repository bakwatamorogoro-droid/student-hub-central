/**
 * Retrying a write that failed for a reason that is not the student's fault.
 *
 * When a whole cohort submits in the same minute a few requests come back 429 or
 * 503: the database is briefly saturated, not broken. Treating that as a failed
 * paper asks ten thousand students to press "Tuma" again at the same instant,
 * which is the load that caused the refusal in the first place. The answers are
 * still in memory and still autosaved, so a short backoff is free.
 */

export type RetryOptions = {
  /** Total tries, including the first. */
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Injected for tests; defaults to `Math.random`. */
  random?: () => number;
  /** Injected for tests; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
};

/** HTTP statuses that mean "try again", not "your request is wrong". */
const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/** PostgREST and socket codes that clear up on their own. */
const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "PGRST000",
  "PGRST001",
  "PGRST002",
  "PGRST003",
]);

const TRANSIENT_MESSAGE =
  /failed to fetch|network ?error|fetch failed|timed? ?out|connection (reset|refused|closed)|too many requests|service unavailable|bad gateway|gateway timeout|load ?shed/i;

export function isTransientDbError(error: unknown): boolean {
  if (!error) return false;
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown };
  const status = typeof e.status === "number" ? e.status : e.statusCode;
  if (typeof status === "number" && TRANSIENT_STATUS.has(status)) return true;
  if (typeof e.code === "string" && TRANSIENT_CODES.has(e.code)) return true;
  return typeof e.message === "string" && TRANSIENT_MESSAGE.test(e.message);
}

/**
 * Runs `attempt` until it succeeds, fails for a non-transient reason, or the tries
 * run out. `errorOf` reads the failure out of the result shape the caller uses —
 * Supabase resolves with `{ error }` rather than rejecting.
 *
 * Backoff is exponential with jitter (`0.5x`–`1.5x` of the step), so a cohort that
 * all retries at once does not retry in lockstep either.
 */
export async function retryTransient<T>(
  attempt: () => Promise<T>,
  errorOf: (result: T) => unknown,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 5);
  const base = Math.max(1, options.baseDelayMs ?? 400);
  const maxDelay = Math.max(base, options.maxDelayMs ?? 8000);
  const random = options.random ?? Math.random;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let result = await attempt();
  for (let i = 1; i < attempts; i++) {
    if (!isTransientDbError(errorOf(result))) return result;
    const step = Math.min(maxDelay, base * 2 ** (i - 1));
    await sleep(Math.round(step * (0.5 + random())));
    result = await attempt();
  }
  return result;
}
