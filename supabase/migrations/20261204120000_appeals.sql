-- Malalamiko (appeals) dhidi ya matokeo ya mtihani wa mtandao.
--
-- Tatizo lililoripotiwa: "nilifanya mtihani lakini kwenye meka hayupo". Hadi
-- sasa mwanafunzi hakuwa na njia ya kusema hilo ndani ya mfumo, kwa hiyo
-- mwalimu alipata taarifa kwa simu au kwa mdomo, na mwanafunzi hakupata jibu
-- lolote lililoandikwa.
--
-- Kanuni mbili za muundo ziko kwenye database yenyewe, si kwenye UI:
--   * sababu MOJA tu kwa kila appeal (`reason` ni safu moja yenye orodha
--     iliyofungwa), kwa hiyo hakuwezi kuwekwa "na pia..." ya pili;
--   * appeal moja iliyo hai kwa kila mwanafunzi kwa kila mtihani, kwa hiyo
--     mwanafunzi hawezi kufungua malalamiko manne yanayofanana.
--
-- `finding` ni picha ya kile mfumo kilichoona wakati wa kuwasilisha (submission
-- ipo? alama ngapi? ilikaguliwa?). Mwalimu anaiuona papo hapo badala ya
-- kufungua matokeo ya mwanafunzi kwa mkono.

create table if not exists public.appeals (
  id uuid primary key default gen_random_uuid(),
  reg_no text not null check (length(btrim(reg_no)) > 0),
  student_id uuid references public.students (id) on delete set null,
  exam_id uuid not null references public.exams (id) on delete cascade,
  reason text not null check (
    reason in ('not_in_marks', 'wrong_score', 'not_graded', 'cut_off', 'absent_recorded')
  ),
  status text not null default 'open' check (
    status in ('open', 'in_review', 'resolved', 'rejected')
  ),
  finding jsonb not null default '{}'::jsonb,
  admin_note text,
  admin_seen_at timestamptz,
  student_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- "Malalamiko ya mtihani huu" na "malalamiko yangu yote" ni maswali mawili
-- makuu; yote yanapita kwenye index hizi.
create index if not exists appeals_reg_no_idx on public.appeals (reg_no, created_at desc);
create index if not exists appeals_status_idx on public.appeals (status, created_at desc);
create index if not exists appeals_exam_idx on public.appeals (exam_id);

-- Appeal moja iliyo hai kwa mwanafunzi + mtihani. Baada ya kuisha (resolved /
-- rejected) anaweza kufungua nyingine ikiwa bado hakuridhika.
create unique index if not exists appeals_one_open_per_exam
  on public.appeals (reg_no, exam_id)
  where status in ('open', 'in_review');

create table if not exists public.appeal_messages (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.appeals (id) on delete cascade,
  author text not null check (author in ('student', 'admin')),
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists appeal_messages_appeal_idx
  on public.appeal_messages (appeal_id, created_at);

-- `updated_at` inabadilika kila jibu linapowekwa, kwa hiyo orodha ya admin
-- inaweza kupanga kwa "yenye harakati za hivi karibuni" bila kuhesabu messages.
create or replace function public.touch_appeal()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists appeals_touch on public.appeals;
create trigger appeals_touch
  before update on public.appeals
  for each row execute function public.touch_appeal();

-- Sera: mfumo huu hauna login ya mwanafunzi — mwanafunzi anajitambulisha kwa
-- Reg Namba + simu kwenye ukurasa, kama ilivyo kwenye matokeo. Anon key ni
-- funguo ya umma, kwa hiyo RLS hapa inaruhusu anon kama meza nyingine za app;
-- faragha inalindwa na lango la reg + simu, na kwa hiyo usiweke kitu kwenye
-- `appeals` ambacho hakiwezi kuonekana na mwanafunzi mwenyewe.
alter table public.appeals enable row level security;
alter table public.appeal_messages enable row level security;

drop policy if exists "appeals read" on public.appeals;
create policy "appeals read" on public.appeals for select using (true);
drop policy if exists "appeals insert" on public.appeals;
create policy "appeals insert" on public.appeals for insert with check (true);
drop policy if exists "appeals update" on public.appeals;
create policy "appeals update" on public.appeals for update using (true);

drop policy if exists "appeal messages read" on public.appeal_messages;
create policy "appeal messages read" on public.appeal_messages for select using (true);
drop policy if exists "appeal messages insert" on public.appeal_messages;
create policy "appeal messages insert" on public.appeal_messages for insert with check (true);
