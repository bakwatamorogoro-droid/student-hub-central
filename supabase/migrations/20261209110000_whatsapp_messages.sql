-- A record of what was sent, so "nilituma?" has an answer and a number that
-- failed can be found again without scrolling the screen that produced it.
--
-- The row keeps the text that was actually sent, not a pointer to the template:
-- the template is edited between batches, and a log that renders the current
-- template would describe a message nobody received.

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  reg_no text,
  full_name text,
  phone text not null,
  message text not null,
  status text not null default 'sent',
  error text,
  batch_id uuid,
  sent_at timestamptz not null default now()
);

create index if not exists whatsapp_messages_sent_at_idx
  on public.whatsapp_messages (sent_at desc);

alter table public.whatsapp_messages enable row level security;

drop policy if exists "read whatsapp log" on public.whatsapp_messages;
create policy "read whatsapp log" on public.whatsapp_messages
  for select using (true);

drop policy if exists "write whatsapp log" on public.whatsapp_messages;
create policy "write whatsapp log" on public.whatsapp_messages
  for insert with check (true);

comment on table public.whatsapp_messages is
  'Matokeo ya kutuma WhatsApp kwa wanafunzi. Rows are written by the admin screen after each batch.';
