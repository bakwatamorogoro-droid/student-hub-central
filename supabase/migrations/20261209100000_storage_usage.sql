-- Uploads have to fit in a known envelope, and the browser cannot see how much
-- the bucket already holds: `storage.objects` is not readable with the
-- publishable key. This function answers that one question, and nothing else.
--
-- `month_bytes` counts the files written since the first day of the current
-- month, which is what the 500 MB monthly budget is measured against.
-- `total_bytes` is the whole bucket, so the admin screen can show the trend
-- without a second call.

create or replace function public.storage_usage()
returns table (month_bytes bigint, total_bytes bigint)
language sql
security definer
set search_path = storage, public
as $$
  select
    coalesce(sum(case when created_at >= date_trunc('month', now()) then size else 0 end), 0)::bigint,
    coalesce(sum(size), 0)::bigint
  from (
    select
      created_at,
      coalesce((metadata ->> 'size')::bigint, 0) as size
    from storage.objects
  ) files;
$$;

grant execute on function public.storage_usage() to anon, authenticated, service_role;

comment on function public.storage_usage() is
  'Bytes written to storage this month and in total. Read by the upload gate (src/lib/uploadGuard.ts) and by the admin settings screen.';
