/**
 * The numbers on the marks dashboard: how many sat a paper, how many are on the
 * register but never submitted, and how the marks are spread — overall and per
 * student group.
 *
 * Marks are cut into three bands at two thirds and one third of the total, the
 * same line `/results` calls a pass. On a 15-mark paper that reads "10 – 15",
 * "5 – 9" and "0 – 4".
 */

export type ScoreBand = {
  from: number;
  to: number;
  count: number;
  /** Share of the students who sat, 0–100, rounded to one decimal. */
  pct: number;
};

export type GroupRow = {
  group: string;
  /** Students in this group with a submission. */
  takers: number;
  /** Counts for the three bands, high to low; empty when the total is unknown. */
  bands: number[];
};

export type MarksOverview = {
  /** Students with a submission. */
  takers: number;
  /** Registered students who never submitted; null when the roll is unknown. */
  missing: number | null;
  /** Registered students the paper was meant for; null when the roll is unknown. */
  expected: number | null;
  average: number | null;
  highest: number | null;
  max: number | null;
  bands: ScoreBand[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Where the three bands start: [two thirds, one third]. */
export function bandCuts(max: number): [number, number] {
  return [Math.max(1, Math.ceil((max * 2) / 3)), Math.max(1, Math.ceil(max / 3))];
}

export function splitBands(scores: number[], max: number): ScoreBand[] {
  const total = scores.length;
  const [highCut, midCut] = bandCuts(max);
  const high = scores.filter((s) => s >= highCut).length;
  const mid = scores.filter((s) => s >= midCut && s < highCut).length;
  const low = total - high - mid;
  const pct = (n: number) => (total === 0 ? 0 : round1((n / total) * 100));
  return [
    { from: highCut, to: max, count: high, pct: pct(high) },
    { from: midCut, to: Math.max(midCut, highCut - 1), count: mid, pct: pct(mid) },
    { from: 0, to: Math.max(0, midCut - 1), count: low, pct: pct(low) },
  ];
}

export function marksOverview(input: {
  /** One entry per submission; repeats for the same student are fine. */
  scores: number[];
  maxScore: number | null;
  /** Students on the register the paper was meant for; null when unknown. */
  expected: number | null;
  /** Distinct reg numbers that submitted. */
  takers: number;
}): MarksOverview {
  const scores = input.scores.filter((s) => Number.isFinite(s));
  const max = input.maxScore && input.maxScore > 0 ? input.maxScore : null;
  const sum = scores.reduce((a, b) => a + b, 0);
  return {
    takers: input.takers,
    expected: input.expected,
    missing: input.expected == null ? null : Math.max(0, input.expected - input.takers),
    average: scores.length === 0 ? null : round1(sum / scores.length),
    highest: scores.length === 0 ? null : Math.max(...scores),
    max,
    bands: max ? splitBands(scores, max) : [],
  };
}

/** "GROUP 3" sorts before "GROUP 10"; an empty group is kept, not dropped. */
const groupOrder = (a: string, b: string) => {
  const num = (s: string) => {
    const m = s.match(/(\d+)/);
    return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
  };
  const diff = num(a) - num(b);
  return diff !== 0 ? diff : a.localeCompare(b);
};

/** "GROUP  7", "group 7" and "G7" are all GROUP 7; anything else is kept as typed. */
export function normalizeGroup(raw: string | null | undefined): string {
  const text = (raw || "").replace(/\s+/g, " ").trim().toUpperCase();
  if (!text) return "Bila group";
  const short = text.match(/^G\s*(\d+)$/);
  return short ? `GROUP ${short[1]}` : text;
}

/**
 * The same three bands, per student group. One row per group that has at least
 * one submission; the group name comes from the student roll.
 */
export function byGroup(
  entries: Array<{ group: string | null; score: number | null }>,
  max: number | null,
): GroupRow[] {
  const rows: Record<string, GroupRow> = {};
  for (const entry of entries) {
    const group = normalizeGroup(entry.group);
    const row = (rows[group] = rows[group] || { group, takers: 0, bands: [0, 0, 0] });
    row.takers += 1;
    if (max == null || entry.score == null || !Number.isFinite(entry.score)) continue;
    const [highCut, midCut] = bandCuts(max);
    const index = entry.score >= highCut ? 0 : entry.score >= midCut ? 1 : 2;
    row.bands[index] += 1;
  }
  return Object.values(rows).sort((a, b) => groupOrder(a.group, b.group));
}
