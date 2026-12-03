import type { LucideIcon } from "lucide-react";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

/**
 * The banner a page shows when it has nothing to list.
 *
 * Modelled on the owner's reference: a wide card with the illustration on the
 * left and the sentence on the right, a tinted ground rather than bare white,
 * and a gradient foot. Three things are deliberately different from it:
 *
 * - **The heading is real text, not a wordmark.** The reference set the whole
 *   sentence in one display face at one weight, which is why "MTIHANI" read as
 *   part of a logo rather than as the subject of the sentence. Here the word is
 *   set apart — its own weight, its own ink, its own rule — so the eye lands on
 *   *what* is missing before it reads the rest.
 * - **It works in the dark theme.** The reference is a light-only mock; every
 *   colour below comes from a token, so the card follows the app.
 * - **It holds a real action.** An empty page that only describes itself leaves
 *   the student stuck; the one control that resolves the state sits in the card.
 */
export type EmptyStateTone = "waiting" | "error" | "neutral";

type Palette = {
  card: string;
  halo: string;
  art: string;
  artInk: string;
  kicker: string;
  button: string;
  foot: string;
};

const TONES: Record<EmptyStateTone, Palette> = {
  waiting: {
    card: "border-primary/25 bg-gradient-to-br from-primary/[0.07] via-card to-secondary/[0.06]",
    halo: "from-primary/25 via-secondary/10 to-transparent",
    art: "border-primary/20 bg-gradient-to-br from-primary/10 to-secondary/[0.07]",
    artInk: "text-primary",
    kicker: "border-primary/30 bg-primary/10 text-primary",
    button: "bg-primary text-primary-foreground hover:bg-primary/90",
    foot: "from-primary/40 via-secondary/40 to-transparent",
  },
  error: {
    card: "border-destructive/25 bg-gradient-to-br from-destructive/[0.06] via-card to-card",
    halo: "from-destructive/20 via-destructive/5 to-transparent",
    art: "border-destructive/20 bg-gradient-to-br from-destructive/10 to-transparent",
    artInk: "text-destructive",
    kicker: "border-destructive/30 bg-destructive/10 text-destructive",
    button: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
    foot: "from-destructive/40 to-transparent",
  },
  neutral: {
    card: "border-border bg-gradient-to-br from-muted/60 via-card to-card",
    halo: "from-foreground/10 to-transparent",
    art: "border-border bg-muted/50",
    artInk: "text-muted-foreground",
    kicker: "border-border bg-muted text-muted-foreground",
    button: "bg-primary text-primary-foreground hover:bg-primary/90",
    foot: "from-foreground/20 to-transparent",
  },
};

export type EmptyStateProps = {
  icon: LucideIcon;
  /**
   * A photograph to stand in for `icon`. The panel keeps the same frame, so a
   * card with a picture and one with an icon still line up; the icon stays
   * required because it is the fallback while the file loads and the shape the
   * layout is measured against.
   */
  image?: { src: string; alt?: string };
  /** A short line above the title, e.g. "Mitihani". */
  kicker?: string;
  title: string;
  /** A word inside `title` to set apart, matched case-insensitively. */
  emphasis?: string;
  sub?: string;
  tone?: EmptyStateTone;
  action?: { label: string; onClick: () => void };
  /** A quieter way out, under the main action. */
  secondary?: ReactNode;
};

/**
 * Splits `title` around `word` so the matched part can be styled on its own.
 *
 * A `dangerouslySetInnerHTML` with a `<strong>` would be the short way to do
 * this, but the sentence comes from the dictionary and must stay one plain
 * string for a screen reader — splitting keeps it as React children.
 */
function emphasise(title: string, word?: string) {
  if (!word) return title;
  const at = title.toLowerCase().indexOf(word.toLowerCase());
  if (at < 0) return title;
  return (
    <>
      {title.slice(0, at)}
      <span className="relative inline-block whitespace-nowrap">
        <span className="bg-gradient-to-r from-primary to-secondary bg-clip-text font-black text-transparent">
          {title.slice(at, at + word.length)}
        </span>
        {/* A short rule under the word: the typographic equivalent of pointing
            at it, without a second colour competing for attention. */}
        <span
          aria-hidden="true"
          className="absolute inset-x-0 -bottom-1 h-[3px] rounded-full bg-gradient-to-r from-primary/70 to-secondary/40"
        />
      </span>
      {title.slice(at + word.length)}
    </>
  );
}

export function EmptyState({
  icon: Icon,
  image,
  kicker,
  title,
  emphasis,
  sub,
  tone = "waiting",
  action,
  secondary,
}: EmptyStateProps) {
  const c = TONES[tone];

  return (
    <div className="col-span-full animate-fade-in-up">
      <div
        className={`relative overflow-hidden rounded-3xl border shadow-[var(--shadow-soft)] ${c.card}`}
      >
        {/* The wash sits behind the illustration, not behind the text: a tint
            under body copy costs contrast for no gain. */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-gradient-to-br blur-3xl ${c.halo}`}
        />

        <div className="relative grid items-center gap-6 p-6 sm:grid-cols-[minmax(0,0.7fr)_minmax(0,1.7fr)] sm:gap-8 sm:p-8">
          {/* Left: the illustration, on its own tinted panel. A photograph is
              framed at its own 11:5 ratio instead of the icon's square, so the
              students at the edges survive the crop. */}
          <div
            className={`relative mx-auto flex shrink-0 items-center justify-center overflow-hidden rounded-2xl border sm:mx-0 sm:w-full ${c.art} ${
              image ? "aspect-[11/5] w-full" : "h-32 w-32 sm:h-40"
            }`}
          >
            {image ? (
              <img
                src={image.src}
                alt={image.alt ?? ""}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            ) : (
              <>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-[0.15] [background-image:radial-gradient(currentColor_1px,transparent_1px)] [background-size:14px_14px]"
                />
                <div className="relative" aria-hidden="true">
                  <span className="absolute inset-0 animate-pulse-ring rounded-full border border-current opacity-30" />
                  <Icon className={`h-14 w-14 sm:h-16 sm:w-16 ${c.artInk}`} strokeWidth={1.3} />
                </div>
              </>
            )}
          </div>

          {/* Right: the sentence, in reading order. */}
          <div className="min-w-0 text-center sm:text-left">
            {kicker && (
              <span
                className={`mb-2.5 inline-flex items-center rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] ${c.kicker}`}
              >
                {kicker}
              </span>
            )}

            <h3 className="text-balance font-display text-2xl font-extrabold leading-[1.15] tracking-tight text-foreground sm:text-3xl">
              {emphasise(title, emphasis)}
            </h3>

            {sub && (
              <p className="mx-auto mt-3 max-w-md text-balance text-sm leading-relaxed text-muted-foreground sm:mx-0">
                {sub}
              </p>
            )}

            {(action || secondary) && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                {action && (
                  <button
                    type="button"
                    onClick={action.onClick}
                    className={`group inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold shadow-[var(--shadow-float)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 ${c.button}`}
                  >
                    {action.label}
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                  </button>
                )}
                {secondary}
              </div>
            )}
          </div>
        </div>

        {/* The foot: a hairline that fades out, the way the reference closes
            the banner. Purely decorative, so it is hidden from the tree. */}
        <div aria-hidden="true" className={`h-1 w-full bg-gradient-to-r ${c.foot}`} />
      </div>
    </div>
  );
}
