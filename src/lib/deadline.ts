/**
 * A time limit for work that is allowed to be skipped.
 *
 * Submitting an exam has a promise the student can feel: the paper is in. That
 * promise cannot be left to the marking service. Grading a short answer calls a
 * model over the network, and on a bad classroom connection a single call can
 * take twenty seconds; a paper that waits on it looks like a broken button, and
 * a student who presses it again submits twice.
 *
 * So the call is given a budget. Whatever it produces inside the budget is used;
 * outside it, the caller's own answer — which it computed locally and already
 * has — is used instead. The abandoned call is not cancelled (there is no way to
 * cancel a `fetch` through the Supabase client) but its result is dropped, and
 * its rejection is swallowed so it cannot surface as an unhandled error.
 */

/**
 * Resolves with `work`'s value if it settles within `ms`, otherwise with
 * `fallback`. Never rejects.
 */
export function withDeadline<T>(work: Promise<T>, fallback: T, ms: number): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;

    const settle = (value: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => settle(fallback), Math.max(0, ms));
    work.then(settle, () => settle(fallback));
  });
}
