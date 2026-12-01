import { SKELETON_CARDS } from "@/lib/examListState";

/**
 * The exam grid while it loads.
 *
 * Drawn at the real card's proportions so the page does not jump when the rows
 * arrive: same radius, same padding rhythm, same two-column split. The bars are
 * `skeleton-shimmer` rather than a flat pulse, because a flat tinted block reads
 * as a disabled control while a moving highlight reads as work in progress.
 *
 * The whole block is `aria-hidden` and the live region lives in the page, so a
 * screen reader hears "loading" once instead of four times.
 */
export function ExamCardSkeleton() {
  return (
    <div className="col-span-full">
      <div
        aria-hidden="true"
        className="grid gap-4 sm:grid-cols-2"
        style={{ contain: "layout paint" }}
      >
        {Array.from({ length: SKELETON_CARDS }).map((_, i) => (
          <div
            key={i}
            className="relative overflow-hidden rounded-2xl border border-primary/15 bg-gradient-to-br from-card via-card to-primary/5 p-5"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="h-5 w-2/3 rounded-md bg-muted skeleton-shimmer" />
              <div className="h-5 w-20 shrink-0 rounded-full bg-muted skeleton-shimmer" />
            </div>
            <div className="mb-2 h-3 w-24 rounded-full bg-muted/80 skeleton-shimmer" />
            <div className="mb-4 space-y-1.5">
              <div className="h-3 w-full rounded bg-muted/70 skeleton-shimmer" />
              <div className="h-3 w-4/5 rounded bg-muted/70 skeleton-shimmer" />
            </div>
            <div className="mb-4 space-y-2">
              <div className="h-3 w-28 rounded bg-muted/60 skeleton-shimmer" />
              <div className="h-3 w-40 rounded bg-muted/60 skeleton-shimmer" />
            </div>
            <div className="h-10 w-full rounded-xl bg-muted skeleton-shimmer" />
          </div>
        ))}
      </div>
    </div>
  );
}
