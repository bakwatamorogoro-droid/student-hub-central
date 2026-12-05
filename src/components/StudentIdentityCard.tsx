import type { ComponentType } from "react";
import {
  BookOpen,
  CalendarDays,
  GraduationCap,
  Hash,
  Phone,
  ShieldCheck,
  Users,
} from "lucide-react";

/**
 * The student's own record, shown where they identify themselves and again on the
 * screen before a paper opens.
 *
 * The one question this card answers is "is this me?" — asked in a hall, in a
 * hurry, on a phone. So the name is the largest thing on it, the Reg Namba sits
 * under it in the same monospace the rest of the app uses, and everything else is
 * a chip that can be read on its own without a label column.
 */
export type StudentIdentity = {
  full_name?: string | null;
  reg_no?: string | null;
  phone?: string | null;
  semina?: string | null;
  student_group?: string | null;
  course?: string | null;
  study_year?: string | number | null;
  academic_year?: string | null;
};

type Chip = {
  key: string;
  label: string;
  value: string;
  icon: ComponentType<{ className?: string }>;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function chipsFor(student: StudentIdentity): Chip[] {
  const year = text(student.study_year);
  return [
    { key: "semina", label: "Semina", value: text(student.semina), icon: Users },
    { key: "group", label: "Group", value: text(student.student_group), icon: Users },
    { key: "course", label: "Kozi", value: text(student.course), icon: GraduationCap },
    { key: "year", label: "Mwaka", value: year ? `Mwaka wa ${year}` : "", icon: CalendarDays },
    { key: "academic", label: "Kitaaluma", value: text(student.academic_year), icon: BookOpen },
    { key: "phone", label: "Simu", value: text(student.phone), icon: Phone },
  ].filter((c) => c.value !== "");
}

export function StudentIdentityCard({
  student,
  className = "",
}: {
  student: StudentIdentity;
  className?: string;
}) {
  const name = text(student.full_name) || "Mwanafunzi";
  const reg = text(student.reg_no);
  const chips = chipsFor(student);

  return (
    <section className={`id-card ${className}`} aria-label="Taarifa zako">
      <div className="relative flex items-start gap-3">
        <div className="id-avatar" aria-hidden="true">
          {initials(name)}
        </div>
        <div className="min-w-0 flex-1">
          <span className="inline-flex items-center gap-1 rounded-full border border-secondary/30 bg-secondary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-secondary-foreground dark:border-secondary/40 dark:bg-secondary/20 dark:text-secondary">
            <ShieldCheck className="h-3 w-3" /> Imethibitishwa
          </span>
          <h3 className="mt-1 truncate font-display text-lg font-extrabold tracking-tight">
            {name}
          </h3>
          {reg && (
            <p className="mt-0.5 flex items-center gap-1 font-mono text-xs font-semibold text-muted-foreground">
              <Hash className="h-3 w-3 shrink-0" aria-hidden="true" />
              {reg}
            </p>
          )}
        </div>
      </div>

      {chips.length > 0 && (
        <dl className="relative mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {chips.map(({ key, label, value, icon: Icon }) => (
            <div key={key} className="id-chip">
              <Icon className="h-3.5 w-3.5 shrink-0 text-primary" />
              <div className="min-w-0">
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {label}
                </dt>
                <dd className="line-clamp-2 text-xs font-semibold leading-snug">{value}</dd>
              </div>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
