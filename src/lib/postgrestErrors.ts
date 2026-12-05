/**
 * Reading PostgREST's complaints.
 *
 * The live panel asks for columns that arrive with migrations the database may
 * not have run, and drops the ones it is told about. Telling them apart matters:
 * `error.code === "42703"` says *a* column is missing, not *which* one, and
 * treating the code as the answer made the panel drop whatever it happened to
 * ask about first — `students(full_name)` — and then fail the same way on every
 * retry, so it showed an empty room while a class was writing.
 */

export type PostgrestErrorish =
  | { code?: string; message?: string; details?: string | null }
  | null
  | undefined;

/**
 * The column the database says it does not have, or `null` for any other error.
 *
 * PostgREST writes `column submissions.live_distance_m does not exist`; plain
 * Postgres writes `column "live_distance_m" of relation "submissions" does not
 * exist`. Both are read, because which one arrives depends on the path the
 * request took.
 */
export function missingColumn(error: PostgrestErrorish): string | null {
  if (!error) return null;
  const message = error.message ?? "";
  const patterns = [
    /column\s+(?:"?[A-Za-z_][\w]*"?\.)?"?([A-Za-z_][\w]*)"?\s+does not exist/i,
    /column\s+"?([A-Za-z_][\w]*)"?\s+of relation/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(message);
    if (match) return match[1];
  }
  return null;
}

/**
 * True when the error is about the embedded relationship `table`, not a column.
 *
 * PostgREST answers `PGRST200` with "Could not find a relationship between
 * 'submissions' and 'students'"; a missing column never mentions the table.
 */
export function missingEmbed(error: PostgrestErrorish, table: string): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  if (!/relationship|embed|schema cache/i.test(message)) return false;
  return message.includes(table);
}
