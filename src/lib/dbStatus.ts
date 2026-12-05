/**
 * Whether the database is answering at all.
 *
 * Supabase can be reachable while its Postgres is not: the gateway answers 200
 * for storage metadata and every table query hangs until Cloudflare gives up at
 * ~20 s with a 520/521/522. When that happens the app must say so, because an
 * empty list on a page that never loaded reads to a teacher as "the data is
 * gone" — the one thing that is not true.
 */

export type DbStatus = "up" | "down";

export const DB_DOWN_MESSAGE =
  "Hifadhidata haipatikani kwa sasa. Data yako haijapotea — jaribu tena baada ya sekunde chache.";

let status: DbStatus = "up";
const listeners = new Set<(next: DbStatus) => void>();

export function getDbStatus(): DbStatus {
  return status;
}

export function setDbStatus(next: DbStatus): void {
  if (next === status) return;
  status = next;
  for (const listener of listeners) listener(next);
}

export function subscribeDbStatus(listener: (next: DbStatus) => void): () => void {
  listeners.add(listener);
  listener(status);
  return () => {
    listeners.delete(listener);
  };
}

export function isDbDownError(error: unknown): boolean {
  return error instanceof Error && error.message === DB_DOWN_MESSAGE;
}

/**
 * The same question for a PostgREST error object. A page that falls back to a
 * narrower `select` when the full one fails must not do it here: the fallback
 * would spend another timeout to learn nothing.
 */
export function isDbDownMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    // PostgREST prefixes the message with the error name, so a plain equality
    // check misses the very case this exists for.
    message.includes(DB_DOWN_MESSAGE) ||
    /AbortError|TimeoutError|Failed to fetch|Load failed|networkerror/i.test(message)
  );
}
