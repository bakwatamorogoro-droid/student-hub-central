-- The appeal window is opened by the teacher per paper, not by publishing marks.
-- `assignment_mode` is otherwise unused; it carries the marker "appeals_open".
comment on column public.exams.assignment_mode is
  'Free text marker. "appeals_open" means the teacher opened the appeal window for this paper.';

-- The page hides the form when the marker is absent. This trigger makes the
-- same rule hold when a student calls the API directly.
create or replace function public.appeals_within_window()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  opened boolean;
  started_at timestamptz;
begin
  select coalesce(assignment_mode = 'appeals_open', false), results_published_at
    into opened, started_at
    from public.exams
   where id = new.exam_id;

  if not coalesce(opened, false) then
    raise exception 'Dirisha la rufaa halijafunguliwa kwa mtihani huu.'
      using errcode = 'check_violation';
  end if;

  if started_at is not null and now() >= started_at + interval '24 hours' then
    raise exception 'Muda wa kuwasilisha malalamiko umekwisha (saa 24 baada ya dirisha kufunguliwa).'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;
