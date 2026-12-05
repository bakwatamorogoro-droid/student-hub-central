/**
 * The four numbers on the admin dashboard, in one round trip.
 *
 * They answer different questions and used to be conflated: 3,738 answer sheets
 * were shown as "Waliofanya Mtihani" while the roster held 1,463 students. Papers
 * and people are now separate fields so the label can say which one it means.
 *
 * `peopleSubmitted` is `null` when `dashboard_counts()` is missing (production
 * before the migration): a guessed number is worse than a dash.
 */

import { supabase } from "@/integrations/supabase/client";

export type DashboardCounts = {
  students: number;
  studentRows: number;
  papersTotal: number;
  papersSubmitted: number;
  peopleSubmitted: number | null;
};

function isMissingFunction(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883") return true;
  return /could not find the function|does not exist/i.test(error.message ?? "");
}

type RpcRow = {
  students: number | string | null;
  student_rows: number | string | null;
  papers_total: number | string | null;
  papers_submitted: number | string | null;
  people_submitted: number | string | null;
};

export async function loadDashboardCounts(): Promise<DashboardCounts | null> {
  const { data, error } = await (
    supabase as never as {
      rpc: (
        fn: string,
      ) => Promise<{ data: RpcRow[] | null; error: { code?: string; message?: string } | null }>;
    }
  ).rpc("dashboard_counts");

  if (!error && data && data[0]) {
    const row = data[0];
    return {
      students: Number(row.students) || 0,
      studentRows: Number(row.student_rows) || Number(row.students) || 0,
      papersTotal: Number(row.papers_total) || 0,
      papersSubmitted: Number(row.papers_submitted) || 0,
      peopleSubmitted: Number(row.people_submitted) || 0,
    };
  }
  if (error && !isMissingFunction(error)) return null;

  const [people, papers, done] = await Promise.all([
    supabase.from("students").select("id", { count: "exact", head: true }),
    supabase.from("submissions").select("id", { count: "exact", head: true }),
    supabase
      .from("submissions")
      .select("id", { count: "exact", head: true })
      .not("submitted_at", "is", null),
  ]);
  if (people.error || papers.error || done.error) return null;
  return {
    students: people.count || 0,
    studentRows: people.count || 0,
    papersTotal: papers.count || 0,
    papersSubmitted: done.count || 0,
    peopleSubmitted: null,
  };
}
