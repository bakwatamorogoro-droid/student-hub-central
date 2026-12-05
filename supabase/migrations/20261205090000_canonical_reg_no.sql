-- ---------------------------------------------------------------------------
-- The canonical form of a registration number, in SQL.
-- ---------------------------------------------------------------------------
--
-- `src/lib/regNo.ts` already collapses `MUM2025-04-15805`, `MUM2025-04-15805 `
-- and `MUM2025 -04-15805` to one key in the app. The dashboard needs the same
-- rule server-side, or its head-count disagrees with the roster it is printed
-- next to. Lives in its own migration so the counting functions that call it
-- already exist when they are created.

CREATE OR REPLACE FUNCTION public.canonical_reg_no(raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(upper(coalesce(raw, '')), '[^A-Z0-9]+', '', 'g');
$$;

COMMENT ON FUNCTION public.canonical_reg_no(text) IS
  'Comparison form of a registration number: letters and digits only, upper-cased.';

GRANT EXECUTE ON FUNCTION public.canonical_reg_no(text) TO anon, authenticated;
