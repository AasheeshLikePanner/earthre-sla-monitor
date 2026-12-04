// Plain-English names for pipeline flags. Used by the logs table (short chip)
// and the data-quality panel (one-line explanation).

const LABELS: Record<string, string> = {
  epoch_seconds: "Epoch timestamp",
  epoch_millis: "Epoch ms timestamp",
  offset_normalized: "Timezone → UTC",
  naive_assumed_utc: "Assumed UTC",
  bad_timestamp: "Bad timestamp",
  timestamp_out_of_range: "Out of range",
  off_grid_snapped: "Snapped to slot",
  no_response: "No response",
  client_error_4xx: "4xx (counted up)",
  invalid_status: "Invalid status",
  latency_missing: "Latency missing",
  latency_unparseable: "Latency unparseable",
  latency_unit_unknown: "Unknown unit",
  latency_seconds_converted: "s → ms",
  latency_negative: "Negative latency",
  column_count_mismatch: "Wrong column count",
  missing_service: "Missing service",
  same_agent_conflict: "Agent conflict",
  value_truncated: "Value truncated",
};

const EXPLANATIONS: Record<string, string> = {
  epoch_seconds: "Unix epoch seconds, read as UTC.",
  epoch_millis: "Unix epoch milliseconds, read as UTC.",
  offset_normalized:
    "A non-UTC offset was converted to UTC; the local date can differ.",
  naive_assumed_utc: "The timestamp had no offset, so UTC was assumed.",
  bad_timestamp: "Unparseable or impossible date/time; the row was rejected.",
  timestamp_out_of_range:
    "Outside 2000-01-01 … now + 1 day; the row was rejected.",
  off_grid_snapped: "Snapped to the nearest 15-minute UTC slot.",
  no_response: "Empty status code; counted as down (timeout/no response).",
  client_error_4xx: "4xx responses count as up; the client was at fault.",
  invalid_status:
    "Not a 3-digit 100–599 status; kept for audit but excluded from SLA.",
  latency_missing: "No latency value; the row still counts for availability.",
  latency_unparseable: "Not a finite number; latency set to null.",
  latency_unit_unknown: "Unit was not ms or s; latency set to null.",
  latency_seconds_converted: "Seconds converted to milliseconds.",
  latency_negative: "Negative latency dropped to null; the row still counts.",
  column_count_mismatch: "Wrong number of fields; the row was rejected.",
  missing_service: "Empty service_id; the row was rejected.",
  same_agent_conflict:
    "One agent reported both up and down in the same slot; the first row wins.",
  value_truncated: "A very long value was truncated for display.",
};

export function flagLabel(flag: string): string {
  return LABELS[flag] ?? flag.replaceAll("_", " ");
}

export function flagExplanation(flag: string): string {
  return EXPLANATIONS[flag] ?? "Pipeline flag.";
}
