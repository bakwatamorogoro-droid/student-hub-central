import { formatEatFull, type DeadlineParts } from "@/lib/examDeadline";

/**
 * Both limits on a paper, named and counted separately.
 *
 * The header clock answers "how long have I got". It cannot answer "when does
 * the hall shut", and those are different questions with different answers: a
 * student may have forty minutes of their own time left and only ten minutes
 * before the window closes. Showing one number for both is how a student gets
 * locked out believing they still had half an hour.
 *
 * The absolute end is printed in full — weekday, date, time to the second — so
 * it can be compared against the clock on the wall of the hall.
 */
export function ExamDeadlineBar({
  durationLeft,
  durationEndsAt,
  windowLeft,
  windowEndsAt,
}: {
  durationLeft: DeadlineParts | null;
  durationEndsAt: string | null;
  windowLeft: DeadlineParts | null;
  windowEndsAt: string | null;
}) {
  if (!durationLeft && !windowLeft) return null;

  return (
    <div className="flex flex-wrap items-stretch gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs">
      {durationLeft && (
        <div className="flex min-w-[11rem] flex-1 flex-col rounded-lg bg-background px-2.5 py-1.5 ring-1 ring-border">
          <span className="font-semibold uppercase tracking-wide text-muted-foreground">
            Muda wako umebaki
          </span>
          <span className="font-mono text-sm font-bold tabular-nums text-foreground">
            {durationLeft.days > 0 && `${durationLeft.days} siku `}
            {durationLeft.clock}
          </span>
          <span className="text-[10px] text-muted-foreground">
            {durationEndsAt ? `Unaishia ${formatEatFull(durationEndsAt)}` : "—"}
          </span>
        </div>
      )}
      {windowLeft && windowEndsAt && (
        <div
          className={`flex min-w-[13rem] flex-1 flex-col rounded-lg px-2.5 py-1.5 ring-1 ${
            windowLeft.totalSeconds <= 900
              ? "bg-amber-400/15 ring-amber-400/50"
              : "bg-background ring-border"
          }`}
        >
          <span className="font-semibold uppercase tracking-wide text-muted-foreground">
            Mtihani unafungwa
          </span>
          <span className="font-mono text-sm font-bold tabular-nums text-foreground">
            {windowLeft.days > 0 && `${windowLeft.days} siku `}
            {windowLeft.clock}
          </span>
          <span className="text-[10px] text-muted-foreground">{formatEatFull(windowEndsAt)}</span>
        </div>
      )}
    </div>
  );
}
