import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { storageGet, storageSet } from "@/lib/safe-storage";
import { ArrowRight } from "lucide-react";

/** Where the "already seen it" mark lives. Session, not local: a student who
 *  reopens the tab tomorrow gets the greeting, one who refreshes mid-exam does
 *  not. */
const SEEN_KEY = "welcome_seen";

/** How long the curtain holds before it lifts on its own. Long enough to read
 *  the wordmark, short enough that nobody waits for it. */
const HOLD_MS = 2600;
const LIFT_MS = 520;

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The greeting a visitor sees on arrival.
 *
 * Three constraints shaped it:
 *
 * - **It must never block anyone.** It lifts on its own after `HOLD_MS`, a tap
 *   anywhere dismisses it, and the "enter" button is a real button so a keyboard
 *   user can leave immediately. An intro that has to be dismissed is a bug on a
 *   site students open in a hurry before a test.
 * - **It must not fire on every navigation.** It is mounted once at the root and
 *   gated on `sessionStorage`, so moving between pages does not replay it.
 * - **It must be quiet for users who asked for quiet.** `prefers-reduced-motion`
 *   skips the cascade and simply fades, which is the whole point of the setting.
 *
 * The animation itself is CSS (see `welcome-*` in `styles.css`): transforms and
 * opacity only, so it stays on the compositor on a low-end phone.
 */
export function WelcomeAgain() {
  // `null` means "have not decided yet", which keeps the first paint blank
  // rather than flashing the curtain for a returning visitor.
  const [open, setOpen] = useState<boolean | null>(null);
  const [lifting, setLifting] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { t } = useI18n();

  const dismiss = useCallback(() => {
    setLifting((was) => {
      if (was) return was;
      storageSet(SEEN_KEY, "1");
      return true;
    });
  }, []);

  useEffect(() => {
    if (storageGet(SEEN_KEY) === "1") {
      setOpen(false);
      return;
    }
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const hold = prefersReducedMotion() ? 900 : HOLD_MS;
    const id = setTimeout(dismiss, hold);
    return () => clearTimeout(id);
  }, [open, dismiss]);

  // Unmount only after the fade has finished, so the curtain does not vanish
  // mid-transition and leave a black flash.
  useEffect(() => {
    if (!lifting) return;
    closeTimer.current = setTimeout(() => setOpen(false), LIFT_MS);
    return () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, [lifting]);

  // Escape closes it. Cheap, and the expected key for a full-screen overlay.
  useEffect(() => {
    if (!open || lifting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, lifting, dismiss]);

  if (!open) return null;

  const reduced = prefersReducedMotion();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("welcome_again")}
      onClick={dismiss}
      className="fixed inset-0 z-[210] flex cursor-pointer items-center justify-center overflow-hidden bg-[#02060f] text-white"
      style={{
        animation: `${lifting ? "welcome-veil-out" : "welcome-veil"} ${lifting ? LIFT_MS : 420}ms ease-out both`,
      }}
    >
      {/* The ground: two slow coloured washes and a grain of light, drifting. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div
          className="absolute left-1/2 top-1/2 h-[130vmax] w-[130vmax] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-70 blur-3xl"
          style={{
            background:
              "radial-gradient(circle at 35% 35%, rgb(0 110 184 / 0.42), transparent 58%), radial-gradient(circle at 68% 62%, rgb(0 182 121 / 0.34), transparent 55%)",
            animation: reduced ? undefined : "welcome-drift 16s ease-in-out infinite",
          }}
        />
        {/* A single pass of light across the middle, timed to the wordmark. */}
        <div
          className="absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/12 to-transparent"
          style={{
            animation: reduced ? undefined : "welcome-sweep 2.2s 400ms ease-out both",
          }}
        />
      </div>

      <div className="relative flex w-full max-w-xl flex-col items-center px-6 text-center">
        {/* The mark: a ring that closes, then a tick inside it. */}
        <div className="relative mb-7 grid h-24 w-24 place-items-center">
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-white/25"
            style={{
              animation: reduced ? undefined : "welcome-halo 2.4s 900ms ease-out infinite",
            }}
          />
          <svg viewBox="0 0 100 100" className="h-24 w-24" aria-hidden="true">
            <defs>
              <linearGradient id="welcome-mark" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#5fb3f5" />
                <stop offset="100%" stopColor="#38d9a9" />
              </linearGradient>
            </defs>
            <circle
              cx="50"
              cy="50"
              r="44"
              fill="none"
              stroke="url(#welcome-mark)"
              strokeWidth="2.5"
              strokeLinecap="round"
              style={{
                strokeDasharray: 276,
                ["--dash" as string]: "276",
                animation: reduced ? undefined : "welcome-ring-draw 1100ms 120ms ease-out both",
                opacity: reduced ? 1 : undefined,
              }}
            />
            <path
              d="M32 51.5 L44.5 64 L69 37"
              fill="none"
              stroke="url(#welcome-mark)"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                strokeDasharray: 70,
                ["--dash" as string]: "70",
                animation: reduced ? undefined : "welcome-ring-draw 620ms 780ms ease-out both",
                opacity: reduced ? 1 : undefined,
              }}
            />
          </svg>
        </div>

        <p
          className="mb-3 text-[11px] font-black uppercase tracking-[0.42em] text-white/55"
          style={{
            animation: reduced ? undefined : "welcome-settle 700ms 260ms ease-out both",
          }}
        >
          {t("welcome_again")}
        </p>

        {/* The wordmark, split so each word rises in turn. */}
        <h1 className="font-display text-4xl font-black leading-[0.95] tracking-tighter sm:text-6xl">
          {["Islamic", "Studies", "Test", "Online"].map((word, i) => (
            <span
              key={word}
              className="mr-[0.28em] inline-block bg-gradient-to-b from-white via-white to-white/45 bg-clip-text text-transparent"
              style={{
                animation: reduced
                  ? undefined
                  : `welcome-rise 760ms ${300 + i * 90}ms cubic-bezier(0.22,1,0.36,1) both`,
              }}
            >
              {word}
            </span>
          ))}
        </h1>

        <p
          className="mt-5 max-w-sm text-sm leading-relaxed text-white/60"
          style={{
            animation: reduced ? undefined : "welcome-settle 700ms 760ms ease-out both",
          }}
        >
          {t("welcome_tagline")}
        </p>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            dismiss();
          }}
          className="group mt-9 inline-flex items-center gap-2 rounded-full bg-white px-7 py-3 text-sm font-bold text-[#02060f] shadow-[0_10px_40px_-12px_rgba(255,255,255,0.5)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5"
          style={{
            animation: reduced ? undefined : "welcome-settle 700ms 980ms ease-out both",
          }}
        >
          {t("welcome_enter")}
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </button>

        <p
          className="mt-4 text-[11px] font-medium uppercase tracking-[0.2em] text-white/30"
          style={{
            animation: reduced ? undefined : "welcome-settle 700ms 1200ms ease-out both",
          }}
        >
          {t("welcome_skip")}
        </p>
      </div>
    </div>
  );
}
