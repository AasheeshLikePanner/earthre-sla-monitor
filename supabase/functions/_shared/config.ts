// All tunable constants live here. The pipeline imports this file; the report
// embeds a copy of it so any stored result can be reproduced.
//
// The incident thresholds were tuned on the five synthetic sample files
// (8/8 incidents, 0 false positives). See "Incident detection" in the README.

export const SLOT_SECONDS = 900;
export const SLA_TARGET = 99.9;
export const CREDIT_TIERS = [
  { min: 99.0, credit: 10 },
  { min: 95.0, credit: 30 },
  { min: -1, credit: 100 },
] as const;
export const DEGRADED_MULTIPLIER = 3.0;
export const INCIDENT_MAX_GAP_SLOTS = 2;
export const INCIDENT_MIN_BAD_SLOTS = 4;
// A near-5 MiB ingest exceeded the deployed free-tier worker resource limit.
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_ROWS = 100_000;
export const HIGH_REJECT_RATE = 0.5;
export const MIN_TS = Date.UTC(2000, 0, 1);

export const REQUIRED_COLUMNS = [
  "service_id",
  "service_name",
  "timestamp",
  "status_code",
  "latency",
  "latency_unit",
  "agent",
  "region",
] as const;

export type RequiredColumn = (typeof REQUIRED_COLUMNS)[number];

/** Snapshot used inside `uploads.report.config`. */
export function configSnapshot() {
  return {
    SLOT_SECONDS,
    SLA_TARGET,
    CREDIT_TIERS: CREDIT_TIERS.map((t) => ({ ...t })),
    DEGRADED_MULTIPLIER,
    INCIDENT_MAX_GAP_SLOTS,
    INCIDENT_MIN_BAD_SLOTS,
    MAX_UPLOAD_BYTES,
    MAX_ROWS,
    HIGH_REJECT_RATE,
    MIN_TS,
  };
}
