-- Run once in Supabase SQL Editor. The service role key must stay on the server.
create table if not exists public.api_cache (
  cache_key text primary key,
  payload jsonb not null,
  cached_at timestamptz not null default now()
);

alter table public.api_cache enable row level security;
grant select, insert, update, delete on public.api_cache to service_role;

create table if not exists public.api_daily_usage (
  bucket text not null,
  usage_date date not null,
  used integer not null default 0,
  primary key (bucket, usage_date)
);

alter table public.api_daily_usage enable row level security;
grant select, insert, update on public.api_daily_usage to service_role;

create or replace function public.consume_api_call_limit(p_bucket text, p_daily_limit integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used integer;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  insert into public.api_daily_usage (bucket, usage_date, used)
  values (p_bucket, v_today, 1)
  on conflict (bucket, usage_date) do update
    set used = least(public.api_daily_usage.used + 1, greatest(p_daily_limit, 0) + 1)
  returning used into v_used;
  return v_used;
end;
$$;

revoke all on function public.consume_api_call_limit(text, integer) from public, anon, authenticated;
grant execute on function public.consume_api_call_limit(text, integer) to service_role;
