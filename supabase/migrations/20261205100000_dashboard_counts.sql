-- ---------------------------------------------------------------------------
-- 1. The dashboard's totals, in one round trip.
-- ---------------------------------------------------------------------------
--
-- "Waliofanya Mtihani" used to be `count(*)` over submitted rows: 3,738 papers
-- presented as 3,738 people, next to 1,463 registered students. One student sits
-- three papers, so the number said nothing a head teacher could use.
--
-- Two numbers, both true, named apart:
--   papers_submitted — answer sheets handed in (what the per-exam frames count);
--   people_submitted — distinct students who handed in at least one.
--
-- `trim()` because old rows carry a trailing space in `reg_no`; without it the
-- same student counts twice and the total drifts above the roster.
--
-- `student_rows` sits next to `students` so the dashboard can say "1,463 records,
-- 4 duplicates" instead of looking wrong against the students page, which lists
-- rows. The duplicates page is where those get merged.

DROP FUNCTION IF EXISTS public.dashboard_counts();

CREATE FUNCTION public.dashboard_counts()
RETURNS TABLE (
  students bigint,
  student_rows bigint,
  papers_total bigint,
  papers_submitted bigint,
  people_submitted bigint
)
LANGUAGE sql
STABLE
AS $$
  SELECT (SELECT count(DISTINCT trim(reg_no)) FROM public.students),
         (SELECT count(*) FROM public.students),
         (SELECT count(*) FROM public.submissions),
         (SELECT count(*) FROM public.submissions WHERE submitted_at IS NOT NULL),
         (SELECT count(DISTINCT trim(reg_no)) FROM public.submissions
           WHERE submitted_at IS NOT NULL);
$$;

COMMENT ON FUNCTION public.dashboard_counts() IS
  'Roster size (people and records), answer sheets and distinct students who submitted.';

GRANT EXECUTE ON FUNCTION public.dashboard_counts() TO anon, authenticated;
