-- ---------------------------------------------------------------------------
-- Marudio: a switch of its own, next to the marks switch.
-- ---------------------------------------------------------------------------
--
-- `results_published` answers "may this student see the mark". It does not
-- answer "may they see the questions, their answers and the right ones" — a
-- teacher may well hand back the mark while still holding the paper for a class
-- that has not sat it. `revision_open` is that second answer.
--
-- Existing behaviour is preserved: every exam whose marks are already out gets
-- revision opened with it, so no student loses a page they had yesterday. The
-- backfill runs only when the column is first created, so closing revision
-- later is not undone by re-running this migration.

do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'exams'
      and column_name = 'revision_open'
  ) then
    alter table public.exams add column revision_open boolean not null default false;
    update public.exams set revision_open = true where results_published;
  end if;
end $$;

comment on column public.exams.revision_open is
  'Students may open the paper and compare their answers with the correct ones.';
