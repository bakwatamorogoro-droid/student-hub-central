import { regNoSerial, sameRegNo } from "./regNo.ts";

/**
 * The rules of the student search, kept away from the network.
 *
 * `studentSearch.ts` holds the one query that uses these; splitting them out is
 * what lets the matching rules be tested without a database — and the rules are
 * the part that decides whether a student is found at all.
 */

/**
 * The nine digits a phone number is really made of, or `null` when the term is
 * not one.
 *
 * The roster stores `0781535530`. A student may type `0781 535 530`,
 * `+255781535530` or `781535530`, and all three end in the same nine digits, so
 * that is what gets matched.
 *
 * A term carrying letters is a Reg Namba or a name, never a phone number:
 * `MUM2025-04-14106` holds eleven digits and would otherwise be searched as one.
 */
export function phoneDigitsForSearch(term: string): string | null {
  if (/[A-Za-z]/.test(term)) return null;
  const digits = term.replace(/\D/g, "");
  if (digits.length < 9) return null;
  return digits.slice(-9);
}

/**
 * The PostgREST `or` filters for a typed term: Reg Namba, name, and — when the
 * term is a number — phone.
 *
 * PostgREST reads commas, parens and percent signs as filter syntax, so they are
 * replaced before the term goes into the string.
 */
export function searchFilters(term: string): string[] {
  const upper = term.trim().toUpperCase();
  const safe = upper.replace(/[%,()]/g, " ").trim();
  if (!safe) return [];

  // A full Reg Namba is searched by its serial, because the stored row may spell
  // the rest differently (`MUM2025-04-14106 ` or `MUM2025 -04-14106`).
  const regKey = regNoSerial(upper) ?? safe;
  const filters = [`reg_no.ilike.%${regKey}%`, `full_name.ilike.%${safe}%`];

  const phoneKey = phoneDigitsForSearch(term);
  if (phoneKey) filters.push(`phone.ilike.%${phoneKey}%`);

  return filters;
}

type Row = { reg_no?: string | null; phone?: string | null } & Record<string, unknown>;

/**
 * The rows that are certainly the student who typed, so they are not asked to
 * pick themselves out of a list.
 *
 * Reg Namba first: it is unique by design. A phone number is only "exact" when
 * it ends in the same nine digits, and two students can share one (a family
 * phone), so a phone match that fits several rows still goes back as a list.
 */
export function pickExactMatches<T extends Row>(rows: T[], term: string): T[] {
  const byReg = rows.filter((r) => sameRegNo(r.reg_no, term));
  if (byReg.length > 0) return byReg;

  const phoneKey = phoneDigitsForSearch(term);
  if (phoneKey) {
    const byPhone = rows.filter((r) =>
      String(r.phone ?? "")
        .replace(/\D/g, "")
        .endsWith(phoneKey),
    );
    if (byPhone.length > 0) return byPhone;
  }

  return rows;
}
