/**
 * The server's clock.
 *
 * A cheap Android phone with a hand-set clock — or one whose automatic time has
 * been failing since the battery was last replaced — can be hours off. The exam
 * list decides whether a paper is open by comparing `start_time` and `end_time`
 * with the device's idea of now, so on those phones an open paper is announced
 * as "Imefungwa" and the button never becomes pressable.
 *
 * `Date.now()` here is the runtime's clock, which is the same clock Postgres
 * writes timestamps with, so the browser can correct itself by the difference.
 * The reply is deliberately uncacheable: a cached answer would keep handing back
 * a stale moment and the correction would drift.
 */

export const config = { runtime: "edge" };

export default async function handler(_request: Request): Promise<Response> {
  return new Response(JSON.stringify({ now: Date.now() }), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store, max-age=0",
    },
  });
}
