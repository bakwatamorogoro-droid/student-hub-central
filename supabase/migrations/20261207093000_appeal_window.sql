-- An appeal is only accepted in the day that follows the publication of the
-- marks. The clock needs a start time, so record when the teacher published.
alter table public.exams
  add column if not exists results_published_at timestamptz;

comment on column public.exams.results_published_at is
  'When results_published was switched on; appeals close 24 hours later.';

-- Papers already published when this migration runs get a fresh day from now.
update public.exams
   set results_published_at = now()
 where results_published is true
   and results_published_at is null;

-- The page counts down, and the database enforces the same deadline: a student
-- whose clock ran out cannot file by calling the API directly.
create or replace function public.appeals_within_window()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  published_at timestamptz;
begin
  select results_published_at into published_at from public.exams where id = new.exam_id;
  if published_at is not null and now() >= published_at + interval '24 hours' then
    raise exception 'Muda wa kuwasilisha malalamiko umekwisha (saa 24 baada ya matokeo kutangazwa).'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists appeals_within_window on public.appeals;
create trigger appeals_within_window
  before insert on public.appeals
  for each row execute function public.appeals_within_window();
