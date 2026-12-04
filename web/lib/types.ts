export interface ServiceSummary {
  id: string;
  name: string;
  baseline_ms: number | null;
}

export interface MonthlyRow {
  service_id: string;
  month: string;
  availability_pct: number | null;
  coverage_pct: number;
  breach: boolean;
  credit_pct: number;
  provisional: boolean;
}

export interface UploadReport {
  rows_total: number;
  blank_lines: number;
  dispositions: Record<string, number>;
  flags: Record<string, number>;
  extra_columns: string[];
  warnings: string[];
  services: ServiceSummary[];
  period_start: string;
  period_end: string;
  monthly: MonthlyRow[];
  missing_slots: Record<string, number>;
  config: Record<string, unknown>;
  duration_ms: number;
}

export interface Upload {
  id: string;
  filename: string;
  sha256: string;
  size_bytes: number;
  period_start: string;
  period_end: string;
  report: UploadReport;
  created_at: string;
}

export interface ServiceStat {
  service_id: string;
  name: string;
  up: number;
  degraded: number;
  down: number;
  unknown: number;
  missing: number;
  availability_pct: number | null;
  downtime_min: number;
  error_budget_min: number;
  budget_used_pct: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  incident_count: number;
}

export interface DayStat {
  service_id: string;
  day: string;
  availability_pct: number | null;
  downtime_min: number;
  worst: "up" | "degraded" | "down" | "unknown" | "missing";
  incident_count: number;
  up: number;
  degraded: number;
  down: number;
  unknown: number;
  present: number;
}

export interface IncidentStat {
  id: number;
  service_id: string;
  start_ts: string;
  end_ts: string;
  duration_min: number;
  down_slots: number;
  degraded_slots: number;
  peak_latency_ms: number | null;
}

export interface StatsTotals {
  services_breaching: number;
  services_scored: number;
  worst_availability: number | null;
  worst_service: string | null;
  downtime_min: number;
  incident_count: number;
  rows_fixed: number;
  rows_total: number;
}

export interface DashboardStats {
  upload: Upload;
  range: {
    from: string;
    to: string;
    clamped_from: string;
    clamped_to: string;
  };
  services: ServiceStat[];
  days: DayStat[];
  incidents: IncidentStat[];
  totals: StatsTotals;
}

export type Disposition = "counted" | "excluded" | "duplicate" | "rejected";

export interface LogRow {
  id: number;
  line: number;
  disposition: Disposition;
  duplicate_of: number | null;
  flags: string[];
  service_id: string | null;
  service_name: string | null;
  agent: string | null;
  region: string | null;
  slot_ts: string | null;
  status_code: number | null;
  outcome: "up" | "down" | null;
  latency_ms: number | null;
  raw_timestamp: string;
  raw_status: string;
  raw_latency: string;
  raw_unit: string;
}

export interface LogsResult {
  rows: LogRow[];
  count: number;
  page: number;
  pageCount: number;
}
