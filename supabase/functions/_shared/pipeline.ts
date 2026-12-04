// Pure cleaning + scoring pipeline. No I/O, no Deno globals except @std/csv.
//
//   runPipeline(bytes, now) -> PipelineResult | PipelineError
//
// The same bytes + the same `now` always produce the same result. The ingest
// function is a thin HTTP/DB wrapper around this module.

import { parse } from "jsr:@std/csv@^1.0.6";
import {
  CREDIT_TIERS,
  DEGRADED_MULTIPLIER,
  HIGH_REJECT_RATE,
  INCIDENT_MAX_GAP_SLOTS,
  INCIDENT_MIN_BAD_SLOTS,
  MAX_ROWS,
  MAX_UPLOAD_BYTES,
  MIN_TS,
  REQUIRED_COLUMNS,
  SLOT_SECONDS,
  SLA_TARGET,
  configSnapshot,
  type RequiredColumn,
} from "./config.ts";

export type Disposition = "counted" | "excluded" | "duplicate" | "rejected";
export type Outcome = "up" | "degraded" | "down" | "unknown" | "missing";
export type RecordOutcome = "up" | "down" | null;

export interface CheckRecord {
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
  outcome: RecordOutcome;
  latency_ms: number | null;
  raw_timestamp: string;
  raw_status: string;
  raw_latency: string;
  raw_unit: string;
}

export interface SlotResult {
  service_id: string;
  slot_ts: string;
  outcome: Outcome;
  latency_ms: number | null;
  observations: number;
  conflict: boolean;
}

export interface Incident {
  service_id: string;
  start_ts: string;
  end_ts: string;
  duration_min: number;
  down_slots: number;
  degraded_slots: number;
  peak_latency_ms: number | null;
}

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

export interface Report {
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
  config: ReturnType<typeof configSnapshot>;
  duration_ms: number;
}

export interface PipelineResult {
  report: Report;
  records: CheckRecord[];
  slots: SlotResult[];
  incidents: Incident[];
}

export type ErrorCode =
  | "file_too_large"
  | "file_empty"
  | "not_utf8"
  | "csv_malformed"
  | "missing_columns"
  | "duplicate_columns"
  | "wrong_delimiter"
  | "too_many_rows"
  | "no_valid_rows";

export interface PipelineError {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(Z|z|[+-](?:0\d|1[0-4]):?[0-5]\d)?$/;

const SLOT_MS = SLOT_SECONDS * 1000;

function isoUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/\.000Z$/, "Z");
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

function monthKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

function fail(
  code: ErrorCode,
  message: string,
  details?: unknown,
): PipelineError {
  return { error: { code, message, ...(details === undefined ? {} : { details }) } };
}

function isRealDate(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
  ms: number,
): boolean {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d &&
    dt.getUTCHours() === h &&
    dt.getUTCMinutes() === mi &&
    dt.getUTCSeconds() === s
  );
}

interface ParsedTs {
  slotMs: number;
  flags: string[];
}

function parseTimestamp(raw: string, nowMs: number): ParsedTs | null {
  const s = raw.trim();
  const flags: string[] = [];
  let t: number;

  if (/^\d{10}$/.test(s)) {
    t = Number(s) * 1000;
    flags.push("epoch_seconds");
  } else if (/^\d{13}$/.test(s)) {
    t = Number(s);
    flags.push("epoch_millis");
  } else {
    const m = ISO_RE.exec(s);
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const h = Number(m[4]);
    const mi = Number(m[5]);
    const sec = m[6] === undefined ? 0 : Number(m[6]);
    const frac = m[7] ?? "";
    const ms = frac ? Number((frac + "000").slice(0, 3)) : 0;
    const off = m[8];
    if (!isRealDate(y, mo, d, h, mi, sec, ms)) {
      return { slotMs: NaN, flags: ["bad_timestamp"] };
    }
    let offsetMin = 0;
    if (off === undefined) {
      flags.push("naive_assumed_utc");
    } else if (off !== "Z" && off !== "z") {
      const sign = off[0] === "-" ? -1 : 1;
      const body = off.slice(1).replace(":", "");
      const oh = Number(body.slice(0, 2));
      const om = Number(body.slice(2, 4));
      offsetMin = sign * (oh * 60 + om);
      if (offsetMin !== 0) flags.push("offset_normalized");
    }
    t = Date.UTC(y, mo - 1, d, h, mi, sec, ms) - offsetMin * 60_000;
  }

  if (!Number.isFinite(t) || t < MIN_TS || t > nowMs + 86_400_000) {
    return { slotMs: NaN, flags: ["timestamp_out_of_range"] };
  }

  const slotMs = Math.round(t / SLOT_MS) * SLOT_MS;
  if (slotMs !== t) flags.push("off_grid_snapped");
  return { slotMs, flags };
}

function parseStatus(raw: string): {
  code: number | null;
  outcome: RecordOutcome;
  flags: string[];
} {
  const s = raw.trim();
  if (s === "") return { code: null, outcome: "down", flags: ["no_response"] };
  if (/^\d{3}$/.test(s)) {
    const c = Number(s);
    if (c >= 100 && c <= 599) {
      if (c >= 500) return { code: c, outcome: "down", flags: [] };
      if (c >= 400) {
        return { code: c, outcome: "up", flags: ["client_error_4xx"] };
      }
      return { code: c, outcome: "up", flags: [] };
    }
  }
  return { code: null, outcome: null, flags: ["invalid_status"] };
}

function parseLatency(
  raw: string,
  rawUnit: string,
): { latency: number | null; flags: string[] } {
  const s = raw.trim();
  const u = rawUnit.trim().toLowerCase();
  if (s === "") return { latency: null, flags: ["latency_missing"] };

  const v = Number(s);
  if (!Number.isFinite(v)) {
    return { latency: null, flags: ["latency_unparseable"] };
  }

  let flags: string[] = [];
  let ms: number;
  if (u === "s") {
    ms = v * 1000;
    flags = ["latency_seconds_converted"];
  } else if (u === "ms") {
    ms = v;
  } else {
    return { latency: null, flags: ["latency_unit_unknown"] };
  }

  if (ms < 0) return { latency: null, flags: [...flags, "latency_negative"] };
  return { latency: round3(ms), flags };
}

// ---------------------------------------------------------------------------
// CSV record scanning: keeps the physical starting line of every record so
// `line`, `duplicate_of` and the audit view are accurate.
// ---------------------------------------------------------------------------

interface RawRecord {
  line: number;
  raw: string;
}

function scanRecords(text: string): { records: RawRecord[]; blankLines: number } {
  const out: RawRecord[] = [];
  let blankLines = 0;
  let i = 0;
  let line = 1;
  let recStart = 0;
  let recStartLine = 1;
  let inQuotes = false;

  const push = (end: number) => {
    const raw = text.slice(recStart, end);
    // std/csv drops truly empty lines; count them but keep indices aligned.
    if (raw === "") blankLines++;
    else out.push({ line: recStartLine, raw });
  };

  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes) {
        if (text[i + 1] === '"') {
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      const prev = i === recStart ? "," : text[i - 1];
      if (prev === ",") {
        inQuotes = true;
        i++;
        continue;
      }
      i++;
      continue;
    }
    if (c === "\n") {
      if (inQuotes) {
        line++;
      } else {
        push(i);
        line++;
        recStart = i + 1;
        recStartLine = line;
      }
      i++;
      continue;
    }
    i++;
  }
  if (recStart < text.length) push(text.length);
  return { records: out, blankLines };
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

export function runPipeline(
  bytes: Uint8Array,
  now: Date = new Date(),
): PipelineResult | PipelineError {
  const started = performance.now();

  // 5.1 File-level checks -------------------------------------------------
  if (bytes.length > MAX_UPLOAD_BYTES) {
    return fail(
      "file_too_large",
      `File is larger than the ${MAX_UPLOAD_BYTES / 1024 / 1024} MiB limit.`,
    );
  }
  if (bytes.length === 0) return fail("file_empty", "The file is empty.");

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail(
      "not_utf8",
      "The file is not valid UTF-8. Save it as a UTF-8 CSV and try again.",
    );
  }
  if (text.includes("\u0000")) {
    return fail(
      "not_utf8",
      "The file looks binary. Save it as a UTF-8 CSV and try again.",
    );
  }
  if (text.trim() === "") return fail("file_empty", "The file is empty.");

  // BOM + zero-width characters in the header line (fixes, not errors).
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstNl = text.indexOf("\n");
  const headerEnd = firstNl === -1 ? text.length : firstNl;
  const cleanHeader = text
    .slice(0, headerEnd)
    .replace(/[\u200B-\u200D\u2060]/g, "");
  text = cleanHeader + text.slice(headerEnd);

  // Normalize line endings (CRLF / CR / LF). Quoted CRs become LF too; the
  // sample files never contain a CR inside a quoted field.
  text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  // Header must parse on its own; a quote error here fails the whole file.
  const headerLineText = text.slice(0, text.indexOf("\n") === -1 ? text.length : text.indexOf("\n"));
  let header: string[] = [];
  try {
    header = (parse(headerLineText)[0] ?? []).map((h) => h.trim().toLowerCase());
  } catch {
    return fail("csv_malformed", "The CSV header could not be parsed.");
  }

  // Wrong delimiter (European Excel) before the missing-columns error.
  if (header.length === 1 && /[;\t]/.test(header[0])) {
    return fail(
      "wrong_delimiter",
      "This looks semicolon- or tab-separated. Use a comma-separated CSV.",
    );
  }

  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const h of header) {
    if (seen.has(h)) dupes.add(h);
    seen.add(h);
  }
  if (dupes.size > 0) {
    return fail(
      "duplicate_columns",
      `Duplicate column names: ${[...dupes].join(", ")}.`,
      { duplicate_columns: [...dupes] },
    );
  }

  const missing = REQUIRED_COLUMNS.filter((c) => !seen.has(c));
  if (missing.length > 0) {
    return fail("missing_columns", `Missing columns: ${missing.join(", ")}.`, {
      missing_columns: missing,
    });
  }

  const extraColumns = header.filter(
    (h) => h !== "" && !(REQUIRED_COLUMNS as readonly string[]).includes(h),
  );

  // Parse the whole file. If one row is malformed, retain already-scanned
  // complete records (including quoted multiline fields) during recovery.
  let records: string[][];
  let lines: number[];
  const scan = scanRecords(text);
  const scanned = scan.records;
  let recoveryBlankLines = 0;
  try {
    records = parse(text);
    if (records.length !== scanned.length) throw new Error("line mapping");
    lines = scanned.map((r) => r.line);
  } catch {
    records = [];
    lines = [];
    for (const record of scanned) {
      try {
        const parsed = parse(record.raw);
        if (parsed.length !== 1) throw new Error("invalid record");
        records.push(parsed[0]);
        lines.push(record.line);
      } catch {
        const fallback = parseLineByLine(record.raw);
        for (let i = 0; i < fallback.records.length; i++) {
          records.push(fallback.records[i]);
          lines.push(record.line + fallback.lines[i] - 1);
        }
        recoveryBlankLines += record.raw.split("\n").filter((line) => line === "").length;
      }
    }
  }

  if (records.length === 0) {
    return fail("file_empty", "The file has no header row.");
  }

  const physicalLines = text.split("\n");
  const isBlankLine = (line: number) => (physicalLines[line - 1] ?? "").trim() === "";
  const dataRows = lines.slice(1).filter((line) => !isBlankLine(line)).length;
  if (dataRows > MAX_ROWS) {
    return fail(
      "too_many_rows",
      `The file has ${dataRows.toLocaleString("en-US")} rows; the limit is ${MAX_ROWS.toLocaleString("en-US")}.`,
    );
  }

  const index = new Map<string, number>();
  header.forEach((h, i) => {
    if (!index.has(h)) index.set(h, i);
  });
  const col = (name: RequiredColumn) => index.get(name)!;

  const recordsOut: CheckRecord[] = [];
  let blankLines = scan.blankLines + recoveryBlankLines;

  for (let r = 1; r < records.length; r++) {
    const fields = records[r];
    const line = lines[r];

    if (isBlankLine(line)) {
      blankLines++;
      continue;
    }

    const rec: CheckRecord = {
      line,
      disposition: "counted",
      duplicate_of: null,
      flags: [],
      service_id: null,
      service_name: null,
      agent: null,
      region: null,
      slot_ts: null,
      status_code: null,
      outcome: null,
      latency_ms: null,
      raw_timestamp: "",
      raw_status: "",
      raw_latency: "",
      raw_unit: "",
    };

    if (fields.length !== header.length) {
      rec.disposition = "rejected";
      rec.flags.push("column_count_mismatch");
      recordsOut.push(rec);
      continue;
    }

    const get = (name: RequiredColumn) => (fields[col(name)] ?? "").trim();
    rec.service_id = get("service_id");
    rec.service_name = get("service_name");
    rec.agent = get("agent") || "unknown";
    rec.region = get("region") || "unknown";
    rec.raw_timestamp = fields[col("timestamp")] ?? "";
    rec.raw_status = fields[col("status_code")] ?? "";
    rec.raw_latency = fields[col("latency")] ?? "";
    rec.raw_unit = fields[col("latency_unit")] ?? "";

    if (!rec.service_id) {
      rec.disposition = "rejected";
      rec.flags.push("missing_service");
      recordsOut.push(rec);
      continue;
    }

    const ts = parseTimestamp(rec.raw_timestamp, now.getTime());
    if (!ts || Number.isNaN(ts.slotMs)) {
      rec.disposition = "rejected";
      rec.flags.push(...(ts?.flags ?? ["bad_timestamp"]));
      recordsOut.push(rec);
      continue;
    }
    rec.slot_ts = isoUtc(ts.slotMs);
    rec.flags.push(...ts.flags);

    const st = parseStatus(rec.raw_status);
    rec.status_code = st.code;
    rec.outcome = st.outcome;
    rec.flags.push(...st.flags);

    const lat = parseLatency(rec.raw_latency, rec.raw_unit);
    rec.latency_ms = lat.latency;
    rec.flags.push(...lat.flags);

    rec.disposition = rec.outcome === null ? "excluded" : "counted";
    recordsOut.push(rec);
  }

  // 5.3 Dedupe within (service_id, slot, agent) --------------------------
  const groups = new Map<string, CheckRecord[]>();
  for (const rec of recordsOut) {
    if (rec.disposition === "rejected" || rec.slot_ts === null) continue;
    const key = `${rec.service_id}\u0000${rec.slot_ts}\u0000${rec.agent}`;
    const list = groups.get(key);
    if (list) list.push(rec);
    else groups.set(key, [rec]);
  }

  for (const group of groups.values()) {
    group.sort((a, b) => {
      const ca = a.disposition === "counted" ? 0 : 1;
      const cb = b.disposition === "counted" ? 0 : 1;
      if (ca !== cb) return ca - cb;
      const la = a.latency_ms === null ? 1 : 0;
      const lb = b.latency_ms === null ? 1 : 0;
      if (la !== lb) return la - lb;
      return a.line - b.line;
    });
    const outcomes = new Set(
      group.filter((x) => x.disposition === "counted").map((x) => x.outcome),
    );
    if (outcomes.size > 1) group[0].flags.push("same_agent_conflict");
    for (let i = 1; i < group.length; i++) {
      group[i].disposition = "duplicate";
      group[i].duplicate_of = group[0].line;
    }
  }

  const counted = recordsOut.filter((r) => r.disposition === "counted");
  const placed = recordsOut.filter((r) => r.slot_ts !== null);

  // 5.4 Slot grid + aggregation ------------------------------------------
  const serviceIds = [...new Set(placed.map((r) => r.service_id!))].sort();
  const allSlots = placed.map((r) => Date.parse(r.slot_ts!));
  const lo = Math.min(...allSlots);
  const hi = Math.max(...allSlots);
  const grid: number[] = [];
  for (let t = lo; t <= hi; t += SLOT_MS) grid.push(t);

  const bySlot = new Map<string, CheckRecord[]>();
  for (const rec of counted) {
    const key = `${rec.service_id}\u0000${rec.slot_ts}`;
    const list = bySlot.get(key);
    if (list) list.push(rec);
    else bySlot.set(key, [rec]);
  }

  // Any placed row (counted/excluded/duplicate) means the slot was observed.
  const observed = new Set<string>();
  for (const rec of placed) observed.add(`${rec.service_id}\u0000${rec.slot_ts}`);

  // Baseline: median of counted, outcome=up observations, before slotting.
  const baseline = new Map<string, number | null>();
  for (const svc of serviceIds) {
    const lats = counted
      .filter(
        (r) =>
          r.service_id === svc &&
          r.outcome === "up" &&
          r.latency_ms !== null,
      )
      .map((r) => r.latency_ms as number);
    baseline.set(svc, median(lats));
  }

  const slots: SlotResult[] = [];
  for (const svc of serviceIds) {
    const base = baseline.get(svc) ?? null;
    for (const t of grid) {
      const key = `${svc}\u0000${isoUtc(t)}`;
      const obs = bySlot.get(key) ?? [];
      let outcome: Outcome;
      let latency: number | null = null;
      let conflict = false;

      if (obs.length === 0) {
        outcome = observed.has(key) ? "unknown" : "missing";
      } else {
        const down = obs.filter((o) => o.outcome === "down").length;
        const up = obs.length - down;
        outcome = down >= up ? "down" : "up";
        conflict = up > 0 && down > 0;
        latency = median(
          obs
            .map((o) => o.latency_ms)
            .filter((v): v is number => v !== null),
        );
        if (
          outcome === "up" &&
          latency !== null &&
          base !== null &&
          latency > DEGRADED_MULTIPLIER * base
        ) {
          outcome = "degraded";
        }
      }

      slots.push({
        service_id: svc,
        slot_ts: isoUtc(t),
        outcome,
        latency_ms: latency,
        observations: obs.length,
        conflict,
      });
    }
  }

  // 6 + 7. Metrics, incidents, monthly ------------------------------------
  const incidents: Incident[] = [];
  const monthly: MonthlyRow[] = [];
  const missingSlots: Record<string, number> = {};
  const serviceNameCount = new Map<string, Map<string, number>>();

  for (const rec of placed) {
    if (!rec.service_name) continue;
    let names = serviceNameCount.get(rec.service_id!);
    if (!names) {
      names = new Map();
      serviceNameCount.set(rec.service_id!, names);
    }
    names.set(rec.service_name, (names.get(rec.service_name) ?? 0) + 1);
  }

  const warnings: string[] = [];

  for (const svc of serviceIds) {
    const svcSlots = slots.filter((s) => s.service_id === svc);
    const counts: Record<string, number> = {
      up: 0,
      degraded: 0,
      down: 0,
      unknown: 0,
      missing: 0,
    };
    for (const s of svcSlots) counts[s.outcome]++;
    missingSlots[svc] = counts.missing;
    if (counts.up + counts.degraded + counts.down === 0) {
      warnings.push("no_scored_slots");
    }

    // Incidents: bad slots in time order, cluster gap <= 3 slots, min 4.
    const bad = svcSlots.filter(
      (s) => s.outcome === "down" || s.outcome === "degraded",
    );
    const clusters: SlotResult[][] = [];
    let current: SlotResult[] = [];
    for (const s of bad) {
      const t = Date.parse(s.slot_ts);
      if (
        current.length > 0 &&
        t - Date.parse(current[current.length - 1].slot_ts) <=
          SLOT_MS * (INCIDENT_MAX_GAP_SLOTS + 1)
      ) {
        current.push(s);
      } else {
        if (current.length > 0) clusters.push(current);
        current = [s];
      }
    }
    if (current.length > 0) clusters.push(current);

    for (const cluster of clusters) {
      if (cluster.length < INCIDENT_MIN_BAD_SLOTS) continue;
      const start = Date.parse(cluster[0].slot_ts);
      const last = Date.parse(cluster[cluster.length - 1].slot_ts);
      const end = last + SLOT_MS;
      const window = svcSlots.filter((s) => {
        const t = Date.parse(s.slot_ts);
        return t >= start && t <= last;
      });
      const peak = window.reduce<number | null>((acc, s) => {
        if (s.latency_ms === null) return acc;
        return acc === null ? s.latency_ms : Math.max(acc, s.latency_ms);
      }, null);
      incidents.push({
        service_id: svc,
        start_ts: isoUtc(start),
        end_ts: isoUtc(end),
        duration_min: (last - start) / 60_000 + SLOT_SECONDS / 60,
        down_slots: window.filter((s) => s.outcome === "down").length,
        degraded_slots: window.filter((s) => s.outcome === "degraded").length,
        peak_latency_ms: peak,
      });
    }

    // Monthly SLA over the whole upload.
    const months = [...new Set(grid.map((t) => monthKey(t)))].sort();
    for (const m of months) {
      const mSlots = svcSlots.filter((s) => s.slot_ts.slice(0, 7) === m);
      const good = mSlots.filter(
        (s) => s.outcome === "up" || s.outcome === "degraded",
      ).length;
      const down = mSlots.filter((s) => s.outcome === "down").length;
      const scored = good + down;
      const [y, mo] = m.split("-").map(Number);
      const expected = daysInMonth(y, mo) * 96;
      const availability =
        scored > 0 ? round3((100 * good) / scored) : null;
      // Coverage is intentionally 1 dp (the UI never needs more).
      const coverage = Math.round((1000 * scored) / expected) / 10;
      let credit = 0;
      if (availability !== null) {
        for (const tier of CREDIT_TIERS) {
          if (availability >= tier.min) {
            credit = tier.credit;
            break;
          }
        }
        // First tier starts at 99.0; >= 99.9 means no credit.
        if (availability >= SLA_TARGET) credit = 0;
      }
      monthly.push({
        service_id: svc,
        month: m,
        availability_pct: availability,
        coverage_pct: coverage,
        breach: availability !== null && availability < SLA_TARGET,
        credit_pct: credit,
        provisional: coverage < 100,
      });
    }
  }

  // Report ---------------------------------------------------------------
  const dispositions: Record<string, number> = {};
  const flags: Record<string, number> = {};
  for (const rec of recordsOut) {
    dispositions[rec.disposition] = (dispositions[rec.disposition] ?? 0) + 1;
    for (const f of rec.flags) flags[f] = (flags[f] ?? 0) + 1;
  }
  const sortedFlags = Object.fromEntries(
    Object.entries(flags).sort(([a], [b]) => a.localeCompare(b)),
  );

  if (
    recordsOut.length > 0 &&
    (dispositions.rejected ?? 0) / recordsOut.length > HIGH_REJECT_RATE
  ) {
    warnings.push("high_reject_rate");
  }

  const services: ServiceSummary[] = serviceIds.map((id) => {
    const names = serviceNameCount.get(id);
    let name = id;
    if (names && names.size > 0) {
      name = [...names.entries()].sort(
        (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
      )[0][0];
      if (names.size > 1) warnings.push("service_name_conflict");
    }
    return { id, name, baseline_ms: baseline.get(id) ?? null };
  });

  const countedCount = dispositions.counted ?? 0;
  if (countedCount === 0) {
    return fail(
      "no_valid_rows",
      "No valid rows could be read from this file.",
      {
        dispositions,
        flags: sortedFlags,
      },
    );
  }

  const report: Report = {
    rows_total: recordsOut.length,
    blank_lines: blankLines,
    dispositions,
    flags: sortedFlags,
    extra_columns: extraColumns,
    warnings: [...new Set(warnings)],
    services,
    period_start: isoUtc(lo),
    period_end: isoUtc(hi + SLOT_MS),
    monthly,
    missing_slots: missingSlots,
    config: configSnapshot(),
    duration_ms: round3(performance.now() - started),
  };

  return { report, records: recordsOut, slots, incidents };
}

// ---------------------------------------------------------------------------
// Tolerant fallback: only used when a data row has an unbalanced quote.
// Parses each physical line independently so one bad row cannot kill the file.
// ---------------------------------------------------------------------------

function parseLineByLine(
  text: string,
): { records: string[][]; lines: number[]; error?: PipelineError } {
  const physical = text.split("\n");
  const records: string[][] = [];
  const lines: number[] = [];
  for (let i = 0; i < physical.length; i++) {
    const raw = physical[i];
    if (raw === "") continue;
    try {
      const parsed = parse(raw);
      records.push(parsed[0] ?? []);
    } catch {
      // Keep the row with a sentinel field count so it is rejected as
      // column_count_mismatch rather than silently dropped.
      records.push(["__malformed__"]);
    }
    lines.push(i + 1);
  }
  if (records.length === 0) {
    return {
      records,
      lines,
      error: fail("csv_malformed", "The CSV could not be parsed."),
    };
  }
  return { records, lines };
}
