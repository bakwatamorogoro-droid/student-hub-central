/**
 * Stops waiting for a promise that has not settled in time.
 *
 * The Supabase client sets no request timeout of its own, so on a weak phone
 * connection a write can hang for minutes while the screen spins with nothing
 * to read. Racing the request against a timer turns silence into a sentence the
 * student can act on.
 *
 * The original promise keeps running — it cannot be cancelled from here — so
 * the message must say that we stopped waiting, not that the work failed.
 */
export async function withTimeout<T>(
  promise: PromiseLike<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
