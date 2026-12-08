-- SQL check: dashboard_stats on the 30-day upload must reproduce the golden
-- availability, p95 and incident counts (matches docs/golden.json).
-- Run: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/sql_check.sql
do $$
declare
  u record;
  got jsonb;
  exp record;
  r record;
  failures int := 0;
begin
  select * into u
  from public.uploads
  where filename like '%30d%'
  order by created_at
  limit 1;

  if u.id is null then
    raise exception 'No 30-day upload found; upload data/monitoring_checks_30d_seed404.csv first.';
  end if;

  got := public.dashboard_stats(u.id, u.period_start, u.period_end);

  for exp in
    select * from (values
      ('svc-auth',     98.993::numeric, 188::numeric, 1),
      ('svc-notify',   99.722::numeric, 148::numeric, 0),
      ('svc-payments', 98.819::numeric, 484::numeric, 0),
      ('svc-reports',  97.153::numeric, 846::numeric, 1),
      ('svc-search',   98.993::numeric, 701::numeric, 0)
    ) as t(service, avail, p95, incidents)
  loop
    select
      (s->>'availability_pct')::numeric as avail,
      (s->>'p95_ms')::numeric            as p95,
      (s->>'incident_count')::int        as incidents
    into r
    from jsonb_array_elements(got->'services') s
    where s->>'service_id' = exp.service;

    if r.avail is distinct from exp.avail then
      raise warning '% availability: got %, want %', exp.service, r.avail, exp.avail;
      failures := failures + 1;
    end if;
    if r.p95 is distinct from exp.p95 then
      raise warning '% p95: got %, want %', exp.service, r.p95, exp.p95;
      failures := failures + 1;
    end if;
    if r.incidents is distinct from exp.incidents then
      raise warning '% incidents: got %, want %', exp.service, r.incidents, exp.incidents;
      failures := failures + 1;
    end if;
  end loop;

  if (got->'totals'->>'incident_count')::int <> 2 then
    raise warning 'total incidents: got %, want 2', got->'totals'->>'incident_count';
    failures := failures + 1;
  end if;

  if failures > 0 then
    raise exception 'dashboard_stats SQL check failed (% mismatches)', failures;
  end if;

  raise notice 'dashboard_stats matches golden availability, p95 and incident counts';
end $$;
