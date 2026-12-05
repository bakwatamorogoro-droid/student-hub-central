/**
 * Malalamiko dhidi ya matokeo ya mtihani wa mtandao.
 *
 * Mwanafunzi anayesema "nilifanya lakini kwenye meka hayupo" hawezi kuandika
 * chochote atakacho: sababu inachaguliwa kutoka orodha iliyofungwa, MOJA tu,
 * kwa hiyo mwalimu anapokea kundi linalohesabika badala ya insha tano
 * zinazosema kitu kimoja kwa njia tano.
 *
 * Kila appeal inakuja na `finding`: kile mfumo kilichoona kwenye `submissions`
 * wakati wa kuwasilisha. Ndiyo "ulinganishe" — mwalimu hahitaji kufungua
 * matokeo kwa mkono ili kujua kama mwanafunzi hakuwa na submission kabisa au
 * alikuwa nayo lakini haijahakikiwa. Hiyo ni tofauti inayobadilisha jibu.
 */

export const APPEAL_REASONS = [
  {
    code: "not_in_marks",
    label: "Nilifanya mtihani lakini alama hazionekani",
    hint: "Nimemaliza mtihani, lakini jina langu halipo kwenye matokeo.",
  },
  {
    code: "wrong_score",
    label: "Alama zilizoonyeshwa si sahihi",
    hint: "Nimeona alama zangu, lakini hazilingani na nilivyojibu.",
  },
  {
    code: "not_graded",
    label: "Mtihani wangu haujahakikiwa",
    hint: "Nimewasilisha, lakini alama bado hazipo.",
  },
  {
    code: "cut_off",
    label: "Mtihani ulikatika nilipokuwa najibu",
    hint: "Mtandao au umeme ulikatika kabla sijamaliza.",
  },
  {
    code: "absent_recorded",
    label: "Nimeandikwa hakuna, kumbe nilikuwepo",
    hint: "Nilisoma kwenye kikao hiki, lakini mahudhurio hayanionyeshi.",
  },
] as const;

export type AppealReasonCode = (typeof APPEAL_REASONS)[number]["code"];

export const APPEAL_STATUSES = ["open", "in_review", "resolved", "rejected"] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

export const STATUS_LABELS: Record<AppealStatus, string> = {
  open: "Inasubiri",
  in_review: "Inakaguliwa",
  resolved: "Imetatuliwa",
  rejected: "Imekataliwa",
};

export function isAppealReason(value: unknown): value is AppealReasonCode {
  return APPEAL_REASONS.some((r) => r.code === value);
}

export function reasonLabel(code: string | null | undefined): string {
  return APPEAL_REASONS.find((r) => r.code === code)?.label ?? "Sababu haijulikani";
}

export function isOpenStatus(status: string | null | undefined): boolean {
  return status === "open" || status === "in_review";
}

export type AppealRow = {
  id: string;
  reg_no: string;
  student_id: string | null;
  exam_id: string;
  reason: AppealReasonCode;
  status: AppealStatus;
  finding: AppealFinding | Record<string, never>;
  admin_note: string | null;
  admin_seen_at: string | null;
  student_seen_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AppealMessage = {
  id: string;
  appeal_id: string;
  author: "student" | "admin";
  body: string;
  created_at: string;
};

export type SubmissionLike = {
  score?: number | null;
  max_score?: number | null;
  answers?: unknown;
  started_at?: string | null;
  submitted_at?: string | null;
};

export type AppealFinding = {
  hasSubmission: boolean;
  graded: boolean;
  score: number | null;
  maxScore: number | null;
  answered: number;
  startedAt: string | null;
  submittedAt: string | null;
  late: boolean;
  /** One line, the answer to "does the mark exist?". */
  headline: string;
  /** The supporting fact, so the admin can act without opening anything else. */
  detail: string;
};

function answeredCount(answers: unknown): number {
  if (!answers || typeof answers !== "object") return 0;
  return Object.keys(answers as Record<string, unknown>).length;
}

function asNumber(value: unknown): number | null {
  // `Number(null)` is 0, which would turn "not marked yet" into "scored zero" —
  // the exact confusion this feature exists to remove.
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * What the database says about this student and this exam, in words an admin can
 * act on. Pure, so the five cases are testable without a database.
 */
export function buildFinding(input: {
  submission: SubmissionLike | null | undefined;
  examEndsAt?: string | null;
}): AppealFinding {
  const s = input.submission ?? null;
  const answered = answeredCount(s?.answers);
  const score = asNumber(s?.score);
  const maxScore = asNumber(s?.max_score);
  const submittedAt = s?.submitted_at ?? null;
  const startedAt = s?.started_at ?? null;
  const late =
    !!submittedAt && !!input.examEndsAt && new Date(submittedAt) > new Date(input.examEndsAt);

  if (!s) {
    return {
      hasSubmission: false,
      graded: false,
      score: null,
      maxScore: null,
      answered: 0,
      startedAt: null,
      submittedAt: null,
      late: false,
      headline: "Hakuna submission ya mtihani huu",
      detail:
        "Mfumo hauna rekodi yoyote ya mtihani huu kwa Reg Namba hii. Kama mwanafunzi alifanya kwa kifaa kingine au akaunti nyingine, hiyo ndiyo ya kuangalia kwanza.",
    };
  }

  if (!submittedAt) {
    return {
      hasSubmission: false,
      graded: false,
      score: null,
      maxScore: null,
      answered,
      startedAt,
      submittedAt: null,
      late: false,
      headline: "Mtihani ulianza lakini haukuwasilishwa",
      detail:
        answered > 0
          ? `Kuna majibu ${answered} yaliyohifadhiwa, lakini hakuna tarehe ya kuwasilisha.`
          : "Mtihani ulifunguliwa, lakini hakuna jibu lililohifadhiwa na hakuna kuwasilisha.",
    };
  }

  if (score === null) {
    return {
      hasSubmission: true,
      graded: false,
      score: null,
      maxScore,
      answered,
      startedAt,
      submittedAt,
      late,
      headline: "Submission ipo, lakini haijahakikiwa",
      detail: `Ilipokelewa ${formatStamp(submittedAt)} na majibu ${answered}. Hakuna alama iliyowekwa bado.`,
    };
  }

  return {
    hasSubmission: true,
    graded: true,
    score,
    maxScore,
    answered,
    startedAt,
    submittedAt,
    late,
    headline:
      maxScore !== null && maxScore > 0
        ? `Submission ipo: alama ${score}/${maxScore}`
        : `Submission ipo: alama ${score}`,
    detail: `Ilipokelewa ${formatStamp(submittedAt)} na majibu ${answered}.`,
  };
}

function formatStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("sw-TZ", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Which appeals carry a message the reader has not seen yet. */
export type AppealSeenState = {
  id: string;
  admin_seen_at: string | null;
  student_seen_at: string | null;
};

export function unseenCount(
  appeal: AppealSeenState,
  messages: AppealMessage[],
  role: "student" | "admin",
): number {
  const seen = role === "admin" ? appeal.admin_seen_at : appeal.student_seen_at;
  const from = role === "admin" ? "student" : "admin";
  const seenAt = seen ? new Date(seen).getTime() : 0;
  return messages.filter(
    (m) =>
      m.appeal_id === appeal.id && m.author === from && new Date(m.created_at).getTime() > seenAt,
  ).length;
}
