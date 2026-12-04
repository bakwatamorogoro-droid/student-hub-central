import { useEffect, useState } from "react";

/**
 * The difference between this device's clock and the server's.
 *
 * Every "is the paper open yet" decision compares `start_time`/`end_time` — which
 * Postgres wrote with the server's clock — against the browser's clock. On a phone
 * whose time is set by hand, or whose automatic time has been failing, that
 * comparison is wrong by hours: an open paper is announced as "Imefungwa" and the
 * start button never unlocks, while the same account works on another phone. It is
 * not a database problem and a refresh alone cannot fix it — the phone has to be
 * told what time it really is.
 *
 * `/api/time` answers with the server's `Date.now()`. The offset is measured from
 * the round trip: the server stamped its answer somewhere between the request
 * leaving and the reply arriving, so the midpoint of the trip is the least wrong
 * estimate of when. On a slow link the residual error is half the round trip,
 * which is a second or two — far below the hours that were wrong.
 *
 * Only window comparisons use this. The countdown for the student's own duration
 * is a span, not a moment, so it is unaffected by either clock.
 */

/** How long a reading is reused before asking again. */
const SYNC_TTL_MS = 60_000;

/** A failed sync is not retried on every render either. */
const RETRY_AFTER_MS = 30_000;

/** The request is abandoned after this long; the device clock stays in use. */
const REQUEST_TIMEOUT_MS = 4000;

let offsetMs = 0;
let lastSuccessAt = 0;
let lastAttemptAt = 0;
let inFlight: Promise<number> | null = null;

/**
 * Everything on screen that decided a phase from the clock.
 *
 * A reading is taken once per page and then shared; without this the exam cards
 * that rendered before it landed would keep the phase they guessed from the
 * phone's clock, and an "ended" window has no next tick to correct itself.
 */
const listeners = new Set<(offset: number) => void>();

function publish(): void {
  for (const listener of listeners) listener(offsetMs);
}

/**
 * The offset implied by one exchange, in milliseconds.
 *
 * Positive means the server is ahead of this device, so a device clock that is
 * running late is corrected forward.
 */
export function clockOffsetFrom(serverNow: number, sentAt: number, receivedAt: number): number {
  const midpoint = sentAt + (receivedAt - sentAt) / 2;
  return Math.round(serverNow - midpoint);
}

/** The current moment, corrected by the last reading. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

/** The correction in force, for anything that wants to show it. */
export function clockOffsetMs(): number {
  return offsetMs;
}

/** Whether a reading has been taken at all, so callers can tell "0" from "unknown". */
export function clockIsSynced(): boolean {
  return lastSuccessAt > 0;
}

async function readOffset(): Promise<number | null> {
  const sentAt = Date.now();
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : undefined;
  try {
    const res = await fetch("/api/time", {
      cache: "no-store",
      signal: controller ? controller.signal : undefined,
    });
    const receivedAt = Date.now();
    if (!res.ok) return null;
    const body = (await res.json()) as { now?: unknown };
    const serverNow = Number(body?.now);
    // A missing or nonsensical answer must not move the clock at all: an offset
    // built from `NaN` would put every deadline in the year 1970.
    if (!Number.isFinite(serverNow) || serverNow <= 0) return null;
    return clockOffsetFrom(serverNow, sentAt, receivedAt);
  } catch {
    // Offline, blocked, or not deployed (the Vite dev server has no `/api`).
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Measures the offset, reusing a recent reading unless `force` is set.
 *
 * Concurrent callers share one request: a list of ten cards asking on mount is
 * one round trip, not ten.
 */
export async function syncServerClock(force = false): Promise<number> {
  const now = Date.now();
  if (!force) {
    if (lastSuccessAt > 0 && now - lastSuccessAt < SYNC_TTL_MS) return offsetMs;
    if (lastSuccessAt === 0 && lastAttemptAt > 0 && now - lastAttemptAt < RETRY_AFTER_MS) {
      return offsetMs;
    }
  }
  if (inFlight) return inFlight;

  inFlight = (async () => {
    lastAttemptAt = Date.now();
    const measured = await readOffset();
    if (measured !== null) {
      offsetMs = measured;
      lastSuccessAt = Date.now();
      publish();
    }
    return offsetMs;
  })();

  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

/**
 * Syncs once on mount and re-renders whenever a reading lands.
 *
 * Returns the offset so a component can put it in an effect's dependencies: the
 * first render happens before the measurement, and a clock that decided "the
 * paper has ended" would otherwise keep that answer until something else changed
 * — for an ended window there is no next tick to wake it up.
 *
 * A forced sync elsewhere on the page reaches these components too, which is what
 * the refresh button relies on.
 */
export function useServerClock(): number {
  const [offset, setOffset] = useState(offsetMs);

  useEffect(() => {
    const listener = (value: number) => setOffset(value);
    listeners.add(listener);
    // A reading may have landed between the first render and this subscription.
    if (offsetMs !== 0) setOffset(offsetMs);
    void syncServerClock();
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return offset;
}
