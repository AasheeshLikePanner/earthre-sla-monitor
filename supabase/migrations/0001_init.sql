-- SLA Monitor — schema, read-only RLS, and the dashboard_stats RPC.
-- All timestamps are timestamptz. Ranges use >= / <, never BETWEEN.

create extension if not exists pgcrypto;

-- Local Postgres does not ship Supabase's API roles. Create them when absent
-- so this migration runs unchanged on Supabase and on a plain Postgres.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
end $$;

create table public.uploads (
  id            uuid primary key default gen_random_uuid(),
  filename      text not null check (length(filename) between 1 and 255),
  sha256        text not null unique,                 -- idempotency key
  size_bytes    integer not null check (size_bytes > 0),
  period_start  timestamptz not null,
  period_end    timestamptz not null check (period_end > period_start),
  report        jsonb not null,
  created_at    timestamptz not null default now()
);

create table public.check_records (
  id            bigint generated always as identity primary key,
  upload_id     uuid not null references public.uploads(id) on delete cascade,
  line          integer not null,
  disposition   text not null check (disposition in ('counted','excluded','duplicate','rejected')),
  duplicate_of  integer,
  flags         text[] not null default '{}',
  service_id    text, service_name text, agent text, region text,
  slot_ts       timestamptz,
  status_code   smallint check (status_code between 100 and 599),
  outcome       text check (outcome in ('up','down')),
  latency_ms    numeric(12,3) check (latency_ms >= 0),
  raw_timestamp text not null, raw_status text not null, raw_latency text not null, raw_unit text not null,
  unique (upload_id, line)
);
create index check_records_browse on public.check_records (upload_id, slot_ts, service_id);
create index check_records_issues on public.check_records (upload_id)
  where cardinality(flags) > 0 or disposition <> 'counted';
create index check_records_service on public.check_records (upload_id, service_id);

create table public.slot_results (
  upload_id     uuid not null references public.uploads(id) on delete cascade,
  service_id    text not null,
  slot_ts       timestamptz not null,
  outcome       text not null check (outcome in ('up','degraded','down','unknown')),
  latency_ms    numeric(12,3),
  observations  smallint not null,
  conflict      boolean not null default false,
  primary key (upload_id, service_id, slot_ts)
);
create index slot_results_browse on public.slot_results (upload_id, slot_ts, service_id);

create table public.incidents (
  id            bigint generated always as identity primary key,
  upload_id     uuid not null references public.uploads(id) on delete cascade,
  service_id    text not null,
  start_ts      timestamptz not null,
  end_ts        timestamptz not null check (end_ts > start_ts),
  duration_min  integer not null,
  down_slots    integer not null, degraded_slots integer not null,
  peak_latency_ms numeric(12,3)
);
create index incidents_by_upload on public.incidents (upload_id, start_ts);

-- Security: public read-only. Writes only via the function (DB owner).
alter table public.uploads       enable row level security;
alter table public.check_records enable row level security;
alter table public.slot_results  enable row level security;
alter table public.incidents     enable row level security;

revoke all on table public.uploads       from anon, authenticated;
revoke all on table public.check_records from anon, authenticated;
revoke all on table public.slot_results  from anon, authenticated;
revoke all on table public.incidents     from anon, authenticated;

grant select on table public.uploads       to anon, authenticated;
grant select on table public.check_records to anon, authenticated;
grant select on table public.slot_results  to anon, authenticated;
grant select on table public.incidents     to anon, authenticated;

create policy "public read" on public.uploads       for select to anon, authenticated using (true);
create policy "public read" on public.check_records for select to anon, authenticated using (true);
create policy "public read" on public.slot_results  for select to anon, authenticated using (true);
create policy "public read" on public.incidents     for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- dashboard_stats: one round-trip for the whole stats section.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_stats(
  p_upload uuid,
  p_from   timestamptz,
  p_to     timestamptz
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
with upload as (
  select * from public.uploads where id = p_upload
),
bounds as (
  select
    greatest(p_from, u.period_start) as lo,
    least(p_to, u.period_end)        as hi,
    u.period_start,
    u.period_end,
    u.report
  from upload u
),
range_slots as (
  select greatest(0, floor(extract(epoch from (hi - lo)) / 900))::int as expected
  from bounds
),
services as (
  select distinct service_id
  from public.slot_results
  where upload_id = p_upload
),
svc_rows as (
  select
    s.service_id,
    coalesce(count(*) filter (where sr.outcome = 'up'), 0)::int       as up,
    coalesce(count(*) filter (where sr.outcome = 'degraded'), 0)::int as degraded,
    coalesce(count(*) filter (where sr.outcome = 'down'), 0)::int     as down,
    coalesce(count(*) filter (where sr.outcome = 'unknown'), 0)::int  as unknown,
    count(sr.*)::int                                                   as present,
    percentile_disc(0.5) within group (order by sr.latency_ms)
      filter (where sr.latency_ms is not null)                         as p50,
    percentile_disc(0.95) within group (order by sr.latency_ms)
      filter (where sr.latency_ms is not null)                         as p95
  from services s
  left join public.slot_results sr
    on sr.upload_id = p_upload
   and sr.service_id = s.service_id
   and sr.slot_ts >= p_from and sr.slot_ts < p_to
  group by s.service_id
),
svc_stats as (
  select
    r.service_id,
    r.up, r.degraded, r.down, r.unknown, r.present,
    greatest(0, (select expected from range_slots) - r.present) as missing,
    case when (r.up + r.degraded + r.down) > 0
      then round(100.0 * (r.up + r.degraded) / (r.up + r.degraded + r.down), 3)
      else null end as availability_pct,
    (r.down * 15)::int as downtime_min,
    round((100.0 - 99.9) / 100.0 * (r.up + r.degraded + r.down) * 15, 3) as error_budget_min,
    case when (r.up + r.degraded + r.down) > 0
      then round(100.0 * (r.down * 15) / ((100.0 - 99.9) / 100.0 * (r.up + r.degraded + r.down) * 15), 3)
      else null end as budget_used_pct,
    r.p50, r.p95,
    (select count(*)::int from public.incidents i
      where i.upload_id = p_upload and i.service_id = r.service_id
        and i.start_ts < p_to and i.end_ts > p_from) as incident_count
  from svc_rows r
),
svc_json as (
  select coalesce(jsonb_agg(jsonb_build_object(
    'service_id', service_id,
    'name', coalesce((select s2->>'name' from jsonb_array_elements((select report->'services' from bounds)) s2
                      where s2->>'id' = service_id), service_id),
    'up', up, 'degraded', degraded, 'down', down, 'unknown', unknown,
    'missing', missing,
    'availability_pct', availability_pct,
    'downtime_min', downtime_min,
    'error_budget_min', error_budget_min,
    'budget_used_pct', budget_used_pct,
    'p50_ms', p50, 'p95_ms', p95,
    'incident_count', incident_count
  ) order by service_id), '[]'::jsonb) as services
  from svc_stats
),
day_series as (
  select generate_series(
    (p_from at time zone 'UTC')::date,
    ((p_to - interval '1 microsecond') at time zone 'UTC')::date,
    interval '1 day'
  )::date as day
),
day_rows as (
  select
    s.service_id,
    d.day,
    coalesce(count(*) filter (where sr.outcome = 'up'), 0)::int       as up,
    coalesce(count(*) filter (where sr.outcome = 'degraded'), 0)::int as degraded,
    coalesce(count(*) filter (where sr.outcome = 'down'), 0)::int     as down,
    coalesce(count(*) filter (where sr.outcome = 'unknown'), 0)::int  as unknown,
    count(sr.*)::int as present
  from services s
  cross join day_series d
  left join public.slot_results sr
    on sr.upload_id = p_upload
   and sr.service_id = s.service_id
   and sr.slot_ts >= (d.day::timestamp at time zone 'UTC')
   and sr.slot_ts <  ((d.day + 1)::timestamp at time zone 'UTC')
   and sr.slot_ts >= p_from and sr.slot_ts < p_to
  group by s.service_id, d.day
),
day_stats as (
  select
    service_id, day, up, degraded, down, unknown, present,
    case when (up + degraded + down) > 0
      then round(100.0 * (up + degraded) / (up + degraded + down), 3)
      else null end as availability_pct,
    (down * 15)::int as downtime_min,
    case
      when down > 0 then 'down'
      when degraded > 0 then 'degraded'
      when unknown > 0 then 'unknown'
      when up > 0 then 'up'
      else 'missing'
    end as worst,
    (select count(*)::int from public.incidents i
      where i.upload_id = p_upload and i.service_id = day_rows.service_id
        and i.start_ts < ((day + 1)::timestamp at time zone 'UTC')
        and i.end_ts   > (day::timestamp at time zone 'UTC')) as incident_count
  from day_rows
),
days_json as (
  select coalesce(jsonb_agg(jsonb_build_object(
    'service_id', service_id,
    'day', to_char(day, 'YYYY-MM-DD'),
    'availability_pct', availability_pct,
    'downtime_min', downtime_min,
    'worst', worst,
    'incident_count', incident_count,
    'up', up, 'degraded', degraded, 'down', down,
    'unknown', unknown, 'present', present
  ) order by service_id, day), '[]'::jsonb) as days
  from day_stats
),
incidents_json as (
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'service_id', i.service_id,
    'start_ts', i.start_ts,
    'end_ts', i.end_ts,
    'duration_min', i.duration_min,
    'down_slots', i.down_slots,
    'degraded_slots', i.degraded_slots,
    'peak_latency_ms', i.peak_latency_ms
  ) order by i.start_ts, i.service_id), '[]'::jsonb) as incidents
  from public.incidents i
  where i.upload_id = p_upload and i.start_ts < p_to and i.end_ts > p_from
),
totals as (
  select
    count(*) filter (where availability_pct is not null and availability_pct < 99.9)::int as breaching,
    min(availability_pct) as worst_availability,
    (select service_id from svc_stats where availability_pct is not null
      order by availability_pct asc, service_id asc limit 1) as worst_service,
    coalesce(sum(downtime_min), 0)::int as downtime_min,
    coalesce(sum(incident_count), 0)::int as incident_count,
    (select count(*)::int from public.check_records c
      where c.upload_id = p_upload
        and (c.disposition <> 'counted' or cardinality(c.flags) > 0)) as rows_fixed,
    (select count(*)::int from public.check_records c where c.upload_id = p_upload) as rows_total,
    (select count(*)::int from svc_stats where availability_pct is not null) as services_scored
  from svc_stats
)
select jsonb_build_object(
  'upload', (select jsonb_build_object(
    'id', id, 'filename', filename, 'sha256', sha256,
    'size_bytes', size_bytes, 'period_start', period_start,
    'period_end', period_end, 'created_at', created_at, 'report', report
  ) from upload),
  'range', jsonb_build_object('from', p_from, 'to', p_to,
    'clamped_from', (select lo from bounds), 'clamped_to', (select hi from bounds)),
  'services', (select services from svc_json),
  'days', (select days from days_json),
  'incidents', (select incidents from incidents_json),
  'totals', (select jsonb_build_object(
    'services_breaching', breaching,
    'services_scored', services_scored,
    'worst_availability', worst_availability,
    'worst_service', worst_service,
    'downtime_min', downtime_min,
    'incident_count', incident_count,
    'rows_fixed', rows_fixed,
    'rows_total', rows_total
  ) from totals)
);
$$;

grant execute on function public.dashboard_stats(uuid, timestamptz, timestamptz) to anon, authenticated;
