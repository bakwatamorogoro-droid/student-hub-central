/**
 * The parts of "tuma WhatsApp kwa wanafunzi" that can be decided without a
 * network: which number is usable, what the message says for this student, and
 * how the batch is cut up for the server.
 *
 * Numbers are stored by hand across years of registration forms, so the same
 * student can appear as `0712 345 678`, `+255712345678`, `255712345678` or
 * `712345678`. Evolution API wants the full international form, and a message
 * sent to the wrong string is a silent failure — the API accepts it and nothing
 * arrives — so every number is normalised here first, and a number that cannot
 * be normalised is reported instead of sent.
 */

export interface StudentForMessage {
  reg_no: string;
  full_name: string;
  phone: string | null;
  course?: string | null;
  semina?: string | null;
  student_group?: string | null;
}

export interface OutgoingMessage {
  to: string;
  reg_no: string;
  full_name: string;
  text: string;
}

export interface SkippedStudent {
  reg_no: string;
  full_name: string;
  phone: string | null;
  reason: string;
}

export interface PreparedBatch {
  messages: OutgoingMessage[];
  skipped: SkippedStudent[];
}

/** `0712-345-678` -> `255712345678`; null when it cannot be a phone number. */
export function normalizePhone(raw: string | null | undefined, countryCode = "255"): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  if (!digits) return null;

  let value = digits.startsWith("+") ? digits.slice(1) : digits;
  if (value.startsWith("00")) value = value.slice(2);
  if (value.startsWith("0")) value = countryCode + value.slice(1);
  else if (!value.startsWith(countryCode) && value.length <= 9) value = countryCode + value;

  if (!/^\d{10,15}$/.test(value)) return null;
  if (!value.startsWith(countryCode)) return null;
  return value;
}

/**
 * Fills `{jina}`, `{reg_no}`, `{kozi}`, `{semina}`, `{group}`.
 *
 * An unknown `{token}` is left in place rather than blanked: the preview then
 * shows the typo instead of quietly sending a message with a hole in it.
 */
export function renderMessage(template: string, student: StudentForMessage): string {
  const values: Record<string, string> = {
    jina: student.full_name ?? "",
    jina_kamili: student.full_name ?? "",
    reg_no: student.reg_no ?? "",
    kozi: student.course ?? "",
    semina: student.semina ?? "",
    group: student.student_group ?? "",
  };
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = values[key.toLowerCase()];
    return value === undefined ? whole : value;
  });
}

/** Cuts a list into runs the server can finish inside one request. */
export function chunk<T>(items: T[], size: number): T[][] {
  if (size <= 0) return [items];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Builds the batch, keeping one message per number: a parent with two children
 * in the class would otherwise get the same text twice.
 */
export function buildMessages(
  students: StudentForMessage[],
  template: string,
  countryCode = "255",
): PreparedBatch {
  const messages: OutgoingMessage[] = [];
  const skipped: SkippedStudent[] = [];
  const seen = new Set<string>();

  for (const student of students) {
    const to = normalizePhone(student.phone, countryCode);
    if (!to) {
      skipped.push({
        reg_no: student.reg_no,
        full_name: student.full_name,
        phone: student.phone,
        reason: student.phone ? "Namba si sahihi" : "Hakuna namba",
      });
      continue;
    }
    if (seen.has(to)) continue;
    seen.add(to);
    messages.push({
      to,
      reg_no: student.reg_no,
      full_name: student.full_name,
      text: renderMessage(template, student),
    });
  }

  return { messages, skipped };
}
