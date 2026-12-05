import { useEffect, useState } from "react";
import { CloudOff, RefreshCw } from "lucide-react";

import { DB_DOWN_MESSAGE, subscribeDbStatus, type DbStatus } from "@/lib/dbStatus";

/**
 * A teacher who opens the admin panel during an outage sees empty lists. Without
 * this strip the natural reading is that the records were deleted; the strip says
 * the opposite, in one sentence, and offers the only useful action.
 */
export function DatabaseStatusBanner() {
  const [status, setStatus] = useState<DbStatus>("up");
  const [retrying, setRetrying] = useState(false);

  useEffect(() => subscribeDbStatus(setStatus), []);

  if (status === "up") return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 bottom-0 z-[60] border-t border-destructive/30 bg-destructive/95 px-3 py-2.5 text-destructive-foreground shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.4)] backdrop-blur-sm"
    >
      <div className="mx-auto flex max-w-3xl items-center gap-2.5">
        <CloudOff className="h-4 w-4 shrink-0" />
        <p className="min-w-0 flex-1 text-[12px] leading-snug">{DB_DOWN_MESSAGE}</p>
        <button
          type="button"
          onClick={() => {
            setRetrying(true);
            window.location.reload();
          }}
          disabled={retrying}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-destructive-foreground/15 px-2.5 py-1.5 text-[11px] font-semibold transition-colors hover:bg-destructive-foreground/25 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${retrying ? "animate-spin" : ""}`} />
          Jaribu tena
        </button>
      </div>
    </div>
  );
}
