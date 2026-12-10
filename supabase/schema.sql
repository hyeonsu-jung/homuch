-- Run once in Supabase SQL Editor. The service role key must stay on the server.
create table if not exists public.api_cache (
  cache_key text primary key,
  payload jsonb not null,
  cached_at timestamptz not null default now()
);

alter table public.api_cache enable row level security;
grant select, insert, update, delete on public.api_cache to service_role;

-- Bounds-queryable, nationwide apartment map cache. Refreshes automatically from Railway.
create table if not exists public.apartment_map_points (
  complex_id text primary key,
  region_code text not null,
  sido text not null,
  sigungu text not null,
  dong text,
  name text not null,
  jibun text,
  lat double precision not null check (lat between 33 and 39),
  lng double precision not null check (lng between 124 and 132),
  amount_manwon integer,
  trade_date date,
  area double precision,
  updated_at timestamptz not null default now()
);
create index if not exists apartment_map_points_lat_lng_idx on public.apartment_map_points (lat, lng);
create index if not exists apartment_map_points_region_idx on public.apartment_map_points (region_code);
create index if not exists apartment_map_points_trade_date_idx on public.apartment_map_points (trade_date desc);
alter table public.apartment_map_points enable row level security;
grant select, insert, update, delete on public.apartment_map_points to service_role;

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
