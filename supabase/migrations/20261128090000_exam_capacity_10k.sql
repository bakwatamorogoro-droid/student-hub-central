-- Uwezo wa wanafunzi 10,000+.
--
-- Mfumo ulijengwa kwa mitihani michache na mamia ya wanafunzi. Vipimo halisi vya
-- production (2026-11-03) vinaonyesha tatizo ambalo halionekani kwa macho hadi
-- darasa linakuwa kubwa:
--
--   * panel ya mwalimu ilikuwa inapakua submissions ZOTE za mitihani yote, ikiwa
--     na `answers` (wastani 6.9 KB kwa safu). Kwa safu 1000 ni 6.7 MB kwa poll,
--     na poll ni kila sekunde 15. Sifuri ya hizo zilihitajika: panel inaonyesha
--     walio ndani sasa hivi, yaani `submitted_at IS NULL`.
--   * ukurasa wa nyumbani uliuliza `count` mara moja kwa kila mtihani, kwa mzunguko.
--   * `submissions.reg_no` haina index, ilhali `results.tsx` inatafuta kwa reg_no.
--   * `submissions` haina index ya `submitted_at`, ilhali kila count na kila
--     orodha huchuja kwa hiyo safu.
--
-- Hii ni migration ya kuongeza tu: hakuna safu iliyopo inayobadilishwa, na kila
-- kitu hapa kina `IF NOT EXISTS` au `CREATE OR REPLACE`. Endesha kwenye Supabase
-- SQL editor, au kwa Management API.

-- ---------------------------------------------------------------------------
-- 1. Indexes for the queries the app actually runs.
-- ---------------------------------------------------------------------------

-- results.tsx: `.eq("reg_no", ...)` — a sequential scan today.
CREATE INDEX IF NOT EXISTS submissions_reg_no_idx
  ON public.submissions (reg_no);

-- Every count and every roster filters "has been handed in". A partial index is
-- smaller and is the exact shape of the filter.
CREATE INDEX IF NOT EXISTS submissions_submitted_idx
  ON public.submissions (exam_id, submitted_at)
  WHERE submitted_at IS NOT NULL;

-- The live panel's query: open papers only. Already covered by
-- `submissions_live_idx (exam_id, started_at DESC) WHERE submitted_at IS NULL`;
-- repeated here so a database that never ran the tracking migration still gets
-- the right shape.
CREATE INDEX IF NOT EXISTS submissions_live_idx
  ON public.submissions (exam_id, started_at DESC)
  WHERE submitted_at IS NULL;

-- The live panel also orders by `id` to page without gaps.
CREATE INDEX IF NOT EXISTS submissions_id_idx
  ON public.submissions (id);

-- The home page ranks exams; `exams` is tiny, but ordering by `created_at` on
-- every visit is still a sort.
CREATE INDEX IF NOT EXISTS exams_created_at_idx
  ON public.exams (created_at DESC);

-- Name lookups for the live panel and the admin roster.
CREATE INDEX IF NOT EXISTS students_full_name_idx
  ON public.students (full_name);

-- ---------------------------------------------------------------------------
-- 2. One aggregate instead of one request per exam.
-- ---------------------------------------------------------------------------
--
-- Returns only the exams that have at least one finished paper: a school with 60
-- exams and 8 of them used should not pay for 52 zero rows.
--
-- SECURITY DEFINER is not needed and is deliberately avoided — the table's
-- policies already allow the read this function performs, and a definer function
-- here would widen access for no gain.

CREATE OR REPLACE FUNCTION public.exam_taker_counts()
RETURNS TABLE (exam_id uuid, takers bigint)
LANGUAGE sql
STABLE
AS $$
  SELECT s.exam_id, count(*)::bigint AS takers
    FROM public.submissions s
   WHERE s.submitted_at IS NOT NULL
   GROUP BY s.exam_id;
$$;

COMMENT ON FUNCTION public.exam_taker_counts() IS
  'How many finished papers each exam has. One round trip for the whole dashboard.';

GRANT EXECUTE ON FUNCTION public.exam_taker_counts() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. How many questions a live student has answered, without shipping `answers`.
-- ---------------------------------------------------------------------------
--
-- The live panel needs `answeredCount` for a progress bar, and it used to get it
-- by downloading the whole `answers` JSON of every sitter — 6.9 KB each. This
-- column holds just the count.
--
-- The app writes it on each heartbeat (`touchSubmission`), because `answers` is
-- `{}` until the paper is handed in: the row would otherwise have nothing to
-- count. A trigger keeps it right for writes that bypass the heartbeat — the
-- submit upsert, an admin edit — so the two paths cannot disagree.
--
-- The trigger has to be a trigger rather than `GENERATED ALWAYS AS (...)`,
-- because Postgres refuses both a subquery and a set-returning function
-- (`jsonb_each`) in a generation expression; the generated form cannot express
-- "count the non-empty keys of an object".

ALTER TABLE public.submissions
  ADD COLUMN IF NOT EXISTS answered_count integer;

COMMENT ON COLUMN public.submissions.answered_count IS
  'Questions with a non-empty answer. Written by the client heartbeat, refreshed by trigger from `answers`.';

CREATE OR REPLACE FUNCTION public.submissions_set_answered_count()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.answered_count := (
    SELECT count(*)::integer
      FROM jsonb_each(
        CASE WHEN jsonb_typeof(NEW.answers) = 'object' THEN NEW.answers ELSE '{}'::jsonb END
      ) AS kv
     WHERE kv.value IS NOT NULL
       AND kv.value <> 'null'::jsonb
       AND kv.value <> '""'::jsonb
       AND kv.value <> '{}'::jsonb
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS submissions_answered_count ON public.submissions;

CREATE TRIGGER submissions_answered_count
  BEFORE INSERT OR UPDATE OF answers ON public.submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.submissions_set_answered_count();

-- Note on the two writers: the heartbeat PATCHes `last_seen_at` and
-- `answered_count` without naming `answers`, so this trigger does not fire and the
-- client's count stands. The submit upsert does write `answers`, so the trigger
-- takes over there and the number can never be stale after a paper is handed in.

-- Fill the existing rows once, so the panel is right before anyone writes again.
UPDATE public.submissions
   SET answered_count = (
     SELECT count(*)::integer
       FROM jsonb_each(
         CASE WHEN jsonb_typeof(answers) = 'object' THEN answers ELSE '{}'::jsonb END
       ) AS kv
      WHERE kv.value IS NOT NULL
        AND kv.value <> 'null'::jsonb
        AND kv.value <> '""'::jsonb
        AND kv.value <> '{}'::jsonb
   )
 WHERE answered_count IS NULL;
