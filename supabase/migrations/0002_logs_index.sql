-- Logs browse: filter by disposition, ordered by slot_ts/service/line, so the
-- page query can read rows already in order instead of sorting.
create index if not exists check_records_logs
  on public.check_records (upload_id, disposition, slot_ts, service_id, line);
