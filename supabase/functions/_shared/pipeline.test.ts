// Pipeline tests: golden files, the incident answer key, and the §15 edge
// fixtures. Run with: deno test --allow-read --allow-net _shared/
import {
  assert,
  assertEquals,
  assertExists,
} from "jsr:@std/assert@^1.0.0";
import {
  runPipeline,
  type CheckRecord,
  type PipelineError,
  type PipelineResult,
} from "./pipeline.ts";

const NOW = new Date("2026-12-04T00:00:00Z");
const ROOT = new URL("../../../", import.meta.url);
const H =
  "service_id,service_name,timestamp,status_code,latency,latency_unit,agent,region";

interface RowOverrides {
  svc?: string;
  name?: string;
  ts?: string;
  status?: string;
  lat?: string;
  unit?: string;
  agent?: string;
  region?: string;
}

const BASE: Required<RowOverrides> = {
  svc: "svc-a",
  name: "a-api",
  ts: "2025-05-01T10:00:00Z",
  status: "200",
  lat: "100",
  unit: "ms",
  agent: "agent-1",
  region: "r1",
};

function row(o: RowOverrides = {}): string {
  const x = { ...BASE, ...o };
  return [x.svc, x.name, x.ts, x.status, x.lat, x.unit, x.agent, x.region].join(
    ",",
  );
}
function doc(...rows: string[]): string {
  return `${H}\n${rows.join("\n")}\n`;
}
function enc(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}
function run(csv: string | Uint8Array, now = NOW): PipelineResult {
  const res = runPipeline(typeof csv === "string" ? enc(csv) : csv, now);
  if ("error" in res) {
    throw new Error(`unexpected error ${res.error.code}: ${res.error.message}`);
  }
  return res;
}
function runErr(csv: string | Uint8Array, now = NOW): PipelineError {
  const res = runPipeline(typeof csv === "string" ? enc(csv) : csv, now);
  if (!("error" in res)) throw new Error("expected a PipelineError");
  return res;
}
// A file with zero counted rows is a valid `no_valid_rows` error. For fixtures
// that inspect a single rejected/excluded row, add one valid companion row so
// the upload succeeds and the target row can be examined.
function inspect(csv: string): PipelineResult {
  const res = runPipeline(enc(csv), NOW);
  if (!("error" in res)) return res;
  if (res.error.code !== "no_valid_rows") {
    throw new Error(`unexpected error ${res.error.code}: ${res.error.message}`);
  }
  const augmented =
    csv.replace(/\n?$/, "\n") +
    row({ svc: "svc-companion", name: "companion", ts: "2025-05-01T11:00:00Z" }) +
    "\n";
  return run(augmented);
}
function one(csv: string, i = 0): CheckRecord {
  return inspect(csv).records[i];
}
function hasFlag(rec: CheckRecord, flag: string): void {
  assert(rec.flags.includes(flag), `expected flag ${flag}, got ${rec.flags}`);
}

// ---------------------------------------------------------------------------
// Golden: the 5 sample files must match docs/golden.json exactly.
// ---------------------------------------------------------------------------

Deno.test("golden: all 5 sample files match docs/golden.json", async () => {
  const golden = JSON.parse(
    await Deno.readTextFile(new URL("docs/golden.json", ROOT)),
  ) as Record<string, any>;

  for (const [file, expected] of Object.entries(golden)) {
    const bytes = await Deno.readFile(new URL(`data/${file}`, ROOT));
    const result = run(bytes);
    const r = result.report;

    assertEquals(r.rows_total, expected.rows, `${file} rows`);
    assertEquals(r.dispositions, expected.dispositions, `${file} dispositions`);
    assertEquals(r.flags, expected.flags, `${file} flags`);
    assertEquals(
      [r.period_start.replace("Z", "+00:00"), r.period_end.replace("Z", "+00:00")],
      expected.period,
      `${file} period`,
    );

    for (const [svc, exp] of Object.entries<any>(expected.services)) {
      const svcSlots = result.slots.filter((s) => s.service_id === svc);
      const counts: Record<string, number> = {};
      for (const s of svcSlots) counts[s.outcome] = (counts[s.outcome] ?? 0) + 1;
      const good = (counts.up ?? 0) + (counts.degraded ?? 0);
      const down = counts.down ?? 0;
      const scored = good + down;
      const lats = svcSlots
        .map((s) => s.latency_ms)
        .filter((v): v is number => v !== null)
        .sort((a, b) => a - b);
      const p95 = lats.length
        ? lats[Math.ceil(0.95 * lats.length) - 1]
        : null;

      assertEquals(counts, exp.slots, `${file} ${svc} slots`);
      assertEquals(
        scored ? Math.round((100000 * good) / scored) / 1000 : null,
        exp.availability_pct,
        `${file} ${svc} availability`,
      );
      assertEquals(down * 15, exp.downtime_min, `${file} ${svc} downtime`);
      assertEquals(p95, exp.p95_ms, `${file} ${svc} p95`);
      assertEquals(
        svcSlots.filter((s) => s.conflict).length,
        exp.conflicts,
        `${file} ${svc} conflicts`,
      );
      assertEquals(
        r.services.find((s) => s.id === svc)?.baseline_ms ?? null,
        exp.baseline_p50_ms,
        `${file} ${svc} baseline`,
      );
    }

    assertEquals(
      result.incidents.map((i) => ({
        service: i.service_id,
        start: i.start_ts.replace("Z", "+00:00"),
        end: i.end_ts.replace("Z", "+00:00"),
        duration_min: i.duration_min,
        down_slots: i.down_slots,
        degraded_slots: i.degraded_slots,
      })),
      expected.incidents,
      `${file} incidents`,
    );

    assertEquals(
      r.monthly.map((m) => ({
        service: m.service_id,
        month: m.month,
        availability_pct: m.availability_pct,
        coverage_pct: m.coverage_pct,
        breach: m.breach,
        credit_pct: m.credit_pct,
      })),
      expected.monthly,
      `${file} monthly`,
    );
  }
});

// ---------------------------------------------------------------------------
// Answer key: every real incident is found, no extras.
// ---------------------------------------------------------------------------

Deno.test("answer key: 8/8 incidents, 0 false positives", async () => {
  const key = JSON.parse(
    await Deno.readTextFile(new URL("dataset_incident_log.json", ROOT)),
  ) as Record<
    string,
    { start: string; incidents: Record<string, string> }
  >;

  let expectedCount = 0;
  for (const [file, info] of Object.entries(key)) {
    const bytes = await Deno.readFile(new URL(`data/${file}`, ROOT));
    const result = run(bytes);
    const startMs = Date.parse(`${info.start}T00:00:00Z`);

    for (const [label, points] of Object.entries(info.incidents)) {
      expectedCount++;
      const svc = label.split(" day ")[0];
      const day = Number(label.match(/day (\d+)/)![1]);
      const cp = Number(points.match(/check-points (\d+)/)![1]);
      const start = startMs + day * 86_400_000 + cp * 900_000;
      const match = result.incidents.find(
        (i) =>
          i.service_id === svc &&
          Date.parse(i.start_ts) <= start &&
          Date.parse(i.end_ts) > start,
      );
      assertExists(match, `${file}: missing incident ${label}`);
    }
  }

  const totalDetected = (
    await Promise.all(
      Object.keys(key).map(async (file) => {
        const bytes = await Deno.readFile(new URL(`data/${file}`, ROOT));
        return run(bytes).incidents.length;
      }),
    )
  ).reduce((a, b) => a + b, 0);

  assertEquals(totalDetected, expectedCount, "false positives detected");
});

// ---------------------------------------------------------------------------
// §15 file / transport fixtures
// ---------------------------------------------------------------------------

Deno.test("E-01: 0-byte and whitespace-only files are file_empty", () => {
  assertEquals(runErr("").error.code, "file_empty");
  assertEquals(runErr("   \n\t\n").error.code, "file_empty");
});

Deno.test("E-02: header only -> no_valid_rows", () => {
  assertEquals(runErr(`${H}\n`).error.code, "no_valid_rows");
});

Deno.test("E-03: >2 MiB -> file_too_large", () => {
  const big = new Uint8Array(2 * 1024 * 1024 + 1).fill(65);
  assertEquals(runErr(big).error.code, "file_too_large");
});

Deno.test("E-04/E-06: binary and UTF-16 are not_utf8", () => {
  assertEquals(runErr(enc("abc\u0000def")).error.code, "not_utf8");
  assertEquals(
    runErr(new Uint8Array([0xff, 0xfe, 0x61, 0x00])).error.code,
    "not_utf8",
  );
});

Deno.test("E-05: UTF-8 BOM is stripped", () => {
  const res = run("\uFEFF" + doc(row()));
  assertEquals(res.records.length, 1);
  assertEquals(res.records[0].service_id, "svc-a");
});

Deno.test("E-07: semicolon delimiter -> wrong_delimiter", () => {
  const csv = H.replace(/,/g, ";") + "\n" + row().replace(/,/g, ";") + "\n";
  assertEquals(runErr(csv).error.code, "wrong_delimiter");
});

Deno.test("E-08/E-09: reordered header and case/space noise work", () => {
  const csv =
    " Region , AGENT,Latency_Unit,latency,status_code,TIMESTAMP,Service_Name, service_id \n" +
    "r1,agent-1,ms,100,200,2025-05-01T10:00:00Z,a-api,svc-a\n";
  const res = run(csv);
  assertEquals(res.records[0].service_id, "svc-a");
  assertEquals(res.records[0].latency_ms, 100);
});

Deno.test("E-10: missing latency_unit -> missing_columns detail", () => {
  const csv =
    "service_id,service_name,timestamp,status_code,latency,agent,region\n" +
    "svc-a,a-api,2025-05-01T10:00:00Z,200,100,agent-1,r1\n";
  const err = runErr(csv);
  assertEquals(err.error.code, "missing_columns");
  assertEquals((err.error.details as any).missing_columns, ["latency_unit"]);
});

Deno.test("E-11: duplicate column -> duplicate_columns", () => {
  const csv = H.replace("latency,", "latency,latency,") + "\n" + row() + "\n";
  assertEquals(runErr(csv).error.code, "duplicate_columns");
});

Deno.test("E-12: extra column is ignored and reported", () => {
  const res = run(H + ",notes\n" + row() + ",hello\n");
  assertEquals(res.report.extra_columns, ["notes"]);
});

Deno.test("E-13/E-14/E-15: CRLF, CR-only, mixed and no trailing newline", () => {
  const base = doc(row(), row({ ts: "2025-05-01T10:15:00Z" }));
  for (const csv of [
    base.replace(/\n/g, "\r\n"),
    base.replace(/\n/g, "\r"),
    base.trimEnd(),
  ]) {
    const res = run(csv);
    assertEquals(res.records.length, 2);
  }
});

Deno.test("E-16: blank lines are skipped and counted", () => {
  const csv = `${H}\n${row()}\n\n   \n${row({ ts: "2025-05-01T10:15:00Z" })}\n`;
  const res = run(csv);
  assertEquals(res.records.length, 2);
  assertEquals(res.report.blank_lines, 2);
});

Deno.test("a row of empty CSV fields is rejected, not a blank line", () => {
  const result = run(doc(row(), ",,,,,,,"));
  assertEquals(result.report.blank_lines, 0);
  assertEquals(result.report.rows_total, 2);
  assertEquals(result.records[1].disposition, "rejected");
  hasFlag(result.records[1], "missing_service");
});

Deno.test("E-17: quoted comma is one field", () => {
  const rec = one(doc(row({ agent: '"agent, 1"' })));
  assertEquals(rec.agent, "agent, 1");
});

Deno.test("E-18: unbalanced quote rejects only that row", () => {
  const csv = `${H}\n${row()}\nsvc-a,"oops,2025-05-01T10:15:00Z,200,1,ms,a,r\n${row({ ts: "2025-05-01T10:30:00Z" })}\n`;
  const res = run(csv);
  assertEquals(res.report.dispositions.rejected, 1);
  assertEquals(res.report.dispositions.counted, 2);
});

Deno.test("a malformed row does not destroy an earlier quoted multiline row", () => {
  const csv = doc(
    row({ agent: '"agent\nteam"' }),
    'svc-a,"oops,2025-05-01T10:15:00Z,200,1,ms,a,r',
    row({ ts: "2025-05-01T10:30:00Z" }),
  );
  const result = run(csv);
  assertEquals(result.records.map((r) => [r.line, r.disposition, r.agent]), [
    [2, "counted", "agent\nteam"],
    [4, "rejected", null],
    [5, "counted", "agent-1"],
  ]);
});

Deno.test("E-19: wrong field count -> rejected column_count_mismatch", () => {
  for (const bad of [
    "svc-a,a-api,2025-05-01T10:00:00Z,200,100,ms,agent-1",
    "svc-a,a-api,2025-05-01T10:00:00Z,200,100,ms,agent-1,r1,extra",
  ]) {
    const res = inspect(`${H}\n${bad}\n`);
    assertEquals(res.report.dispositions.rejected, 1);
    hasFlag(res.records[0], "column_count_mismatch");
  }
});

Deno.test("E-27: 100,001 rows -> too_many_rows", () => {
  const rows: string[] = [];
  for (let i = 0; i < 100_001; i++) {
    rows.push("s,n,1,200,1,ms,a,r");
  }
  assertEquals(runErr(`${H}\n${rows.join("\n")}\n`).error.code, "too_many_rows");
});

Deno.test("E-28/E-29: hostile text and long ids are stored verbatim", () => {
  const formula = one(doc(row({ agent: "=SUM(A1:A2)" })));
  assertEquals(formula.agent, "=SUM(A1:A2)");
  const longId = "x".repeat(10_000);
  assertEquals(one(doc(row({ svc: longId }))).service_id, longId);
});

// ---------------------------------------------------------------------------
// §15 timestamp fixtures
// ---------------------------------------------------------------------------

Deno.test("E-30..E-35: timestamp formats and flags", () => {
  const z = one(doc(row({ ts: "2025-05-01T10:00:00Z" })));
  assertEquals(z.slot_ts, "2025-05-01T10:00:00Z");

  const epoch = one(doc(row({ ts: "1746093600" })));
  hasFlag(epoch, "epoch_seconds");
  assertEquals(epoch.slot_ts, "2025-05-01T10:00:00Z");

  const millis = one(doc(row({ ts: "1746093600000" })));
  hasFlag(millis, "epoch_millis");
  assertEquals(millis.slot_ts, "2025-05-01T10:00:00Z");

  // 02:00+05:30 is 20:30Z the previous day.
  const offset = one(doc(row({ ts: "2025-05-13T02:00:00+05:30" })));
  hasFlag(offset, "offset_normalized");
  assertEquals(offset.slot_ts, "2025-05-12T20:30:00Z");

  for (const ts of [
    "2025-05-01T10:00:00+05:45",
    "2025-05-01T10:00:00-03:30",
    "2025-05-01T10:00:00+0530",
  ]) {
    hasFlag(one(doc(row({ ts }))), "offset_normalized");
  }

  const naive = one(doc(row({ ts: "2025-05-01T10:00:00" })));
  hasFlag(naive, "naive_assumed_utc");
  assertEquals(naive.slot_ts, "2025-05-01T10:00:00Z");
});

Deno.test("E-36: malformed dates/times are rejected", () => {
  for (const ts of [
    "05/13/2025 10:00",
    "2025-13-01T10:00:00Z",
    "2025-02-30T10:00:00Z",
    "2025-05-01T24:00:00Z",
    "not a date",
  ]) {
    const rec = one(doc(row({ ts })));
    assertEquals(rec.disposition, "rejected");
    hasFlag(rec, "bad_timestamp");
  }
});

Deno.test("E-37: timestamps outside 2000..now+1d are rejected", () => {
  for (const ts of ["1970-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "0000000000"]) {
    const rec = one(doc(row({ ts })));
    assertEquals(rec.disposition, "rejected");
    hasFlag(rec, "timestamp_out_of_range");
  }
});

Deno.test("E-38: 9/11-digit numbers are bad_timestamp", () => {
  for (const ts of ["123456789", "12345678901"]) {
    hasFlag(one(doc(row({ ts }))), "bad_timestamp");
  }
});

Deno.test("E-39: off-grid snapping uses round-half-up", () => {
  assertEquals(
    one(doc(row({ ts: "2025-05-01T10:07:29Z" }))).slot_ts,
    "2025-05-01T10:00:00Z",
  );
  assertEquals(
    one(doc(row({ ts: "2025-05-01T10:07:30Z" }))).slot_ts,
    "2025-05-01T10:15:00Z",
  );
  assertEquals(
    one(doc(row({ ts: "2025-05-01T10:22:30Z" }))).slot_ts,
    "2025-05-01T10:30:00Z",
  );
});

Deno.test("E-40: fractional seconds accepted and flagged", () => {
  const rec = one(doc(row({ ts: "2025-05-01T10:00:00.123Z" })));
  hasFlag(rec, "off_grid_snapped");
  assertEquals(rec.slot_ts, "2025-05-01T10:00:00Z");
});

Deno.test("E-40b: hour/minute/second/offset bounds are enforced", () => {
  for (const ts of [
    "2025-05-01T24:00:00Z",
    "2025-05-01T23:59:60Z",
    "2025-05-01T10:60:00Z",
    "2025-05-01T10:00:00+15:00",
  ]) {
    hasFlag(one(doc(row({ ts }))), "bad_timestamp");
  }
});

// ---------------------------------------------------------------------------
// §15 status / latency fixtures
// ---------------------------------------------------------------------------

Deno.test("E-50: 999 -> excluded invalid_status, slot unknown", () => {
  const res = inspect(doc(row({ status: "999" })));
  assertEquals(res.records[0].disposition, "excluded");
  hasFlag(res.records[0], "invalid_status");
  const badSlot = res.slots.find((s) => s.service_id === "svc-a")!;
  assertEquals(badSlot.outcome, "unknown");
});

Deno.test("E-51..E-54: status parsing", () => {
  const empty = one(doc(row({ status: "" })));
  assertEquals(empty.outcome, "down");
  hasFlag(empty, "no_response");

  for (const status of ["404", "429"]) {
    const rec = one(doc(row({ status })));
    assertEquals(rec.outcome, "up");
    hasFlag(rec, "client_error_4xx");
  }

  assertEquals(one(doc(row({ status: "302" }))).outcome, "up");

  assertEquals(one(doc(row({ status: " 200 " }))).status_code, 200);
  for (const status of ["200.0", "abc", "-1", "1000"]) {
    const rec = one(doc(row({ status })));
    assertEquals(rec.disposition, "excluded");
    hasFlag(rec, "invalid_status");
  }
});

Deno.test("E-55..E-61: latency parsing", () => {
  const seconds = one(doc(row({ lat: "0.717", unit: "s" })));
  assertEquals(seconds.latency_ms, 717);
  hasFlag(seconds, "latency_seconds_converted");

  for (const unit of ["MS", " ms "]) {
    assertEquals(one(doc(row({ unit }))).latency_ms, 100);
  }

  for (const unit of ["us", ""]) {
    const rec = one(doc(row({ unit })));
    assertEquals(rec.latency_ms, null);
    hasFlag(rec, "latency_unit_unknown");
    assertEquals(rec.disposition, "counted");
  }

  const missing = one(doc(row({ lat: "" })));
  assertEquals(missing.latency_ms, null);
  hasFlag(missing, "latency_missing");

  const negative = one(doc(row({ lat: "-286" })));
  assertEquals(negative.latency_ms, null);
  hasFlag(negative, "latency_negative");

  for (const lat of ["NaN", "Infinity", '"1,234"', "12ms"]) {
    const rec = one(doc(row({ lat })));
    assertEquals(rec.latency_ms, null);
    hasFlag(rec, "latency_unparseable");
  }

  assertEquals(one(doc(row({ lat: "0" }))).latency_ms, 0);
});

Deno.test("E-62: a 3x latency spike becomes degraded", () => {
  const rows = [
    row({ ts: "2025-05-01T10:00:00Z", lat: "100" }),
    row({ ts: "2025-05-01T10:15:00Z", lat: "100" }),
    row({ ts: "2025-05-01T10:30:00Z", lat: "100" }),
    row({ ts: "2025-05-01T10:45:00Z", lat: "3000" }),
  ];
  const res = run(doc(...rows));
  const spike = res.slots.find((s) => s.slot_ts === "2025-05-01T10:45:00Z")!;
  assertEquals(spike.outcome, "degraded");
});

Deno.test("a positive latency exceeds a valid zero baseline", () => {
  const result = run(doc(
    row({ ts: "2025-05-01T10:00:00Z", lat: "0" }),
    row({ ts: "2025-05-01T10:15:00Z", lat: "0" }),
    row({ ts: "2025-05-01T10:30:00Z", lat: "1" }),
  ));
  assertEquals(result.report.services[0].baseline_ms, 0);
  assertEquals(result.slots.map((s) => s.outcome), ["up", "up", "degraded"]);
});

// ---------------------------------------------------------------------------
// §15 duplicate / agent fixtures
// ---------------------------------------------------------------------------

Deno.test("E-70: an exact duplicate is removed", () => {
  const res = run(doc(row(), row()));
  assertEquals(res.report.dispositions.counted, 1);
  assertEquals(res.report.dispositions.duplicate, 1);
  assertEquals(res.records[1].duplicate_of, 2);
});

Deno.test("E-71: ISO + epoch for the same check collapse", () => {
  const epoch = String(Date.parse("2025-05-01T10:00:00Z") / 1000);
  const res = run(doc(row(), row({ ts: epoch })));
  assertEquals(res.report.dispositions.duplicate, 1);
});

Deno.test("E-72: same agent duplicate keeps the row with latency", () => {
  const res = run(
    doc(
      row({ ts: "2025-05-01T10:00:00Z", lat: "" }),
      row({ ts: "2025-05-01T10:00:00Z", lat: "269" }),
    ),
  );
  const winner = res.records.find((r) => r.disposition === "counted")!;
  assertEquals(winner.latency_ms, 269);
  assertEquals(res.records.find((r) => r.disposition === "duplicate")!.duplicate_of, winner.line);
});

Deno.test("E-73: two agents agree -> median latency, 2 observations", () => {
  const res = run(
    doc(
      row({ agent: "agent-1", lat: "100" }),
      row({ agent: "agent-2", lat: "300" }),
    ),
  );
  assertEquals(res.slots.length, 1);
  assertEquals(res.slots[0].observations, 2);
  assertEquals(res.slots[0].latency_ms, 200);
  assertEquals(res.slots[0].outcome, "up");
});

Deno.test("E-74: 503 vs 200 -> down, conflict", () => {
  const res = run(
    doc(
      row({ agent: "agent-1", status: "503" }),
      row({ agent: "agent-2", status: "200" }),
    ),
  );
  assertEquals(res.slots[0].outcome, "down");
  assertEquals(res.slots[0].conflict, true);
});

Deno.test("E-75: 2 up vs 1 down -> up, conflict", () => {
  const res = run(
    doc(
      row({ agent: "agent-1", status: "200" }),
      row({ agent: "agent-2", status: "200" }),
      row({ agent: "agent-3", status: "503" }),
    ),
  );
  assertEquals(res.slots[0].outcome, "up");
  assertEquals(res.slots[0].conflict, true);
});

Deno.test("E-76: 999 + 200 -> up from the valid agent only", () => {
  const res = run(
    doc(
      row({ agent: "agent-1", status: "999" }),
      row({ agent: "agent-2", status: "200" }),
    ),
  );
  assertEquals(res.slots[0].outcome, "up");
  assertEquals(res.slots[0].observations, 1);
});

Deno.test("E-77: same agent 200 + 503 -> winner flagged same_agent_conflict", () => {
  const res = run(
    doc(
      row({ status: "200", lat: "100" }),
      row({ status: "503", lat: "100" }),
    ),
  );
  const winner = res.records.find((r) => r.disposition === "counted")!;
  hasFlag(winner, "same_agent_conflict");
  assertEquals(res.report.dispositions.duplicate, 1);
});

// ---------------------------------------------------------------------------
// §15 coverage / SLA fixtures
// ---------------------------------------------------------------------------

Deno.test("E-80: a 2-hour gap yields 8 missing slots and no downtime", () => {
  const res = run(
    doc(
      row({ ts: "2025-05-01T10:00:00Z" }),
      row({ ts: "2025-05-01T12:15:00Z" }),
    ),
  );
  assertEquals(res.slots.length, 10);
  assertEquals(res.report.missing_slots["svc-a"], 8);
  assertEquals(res.slots.filter((s) => s.outcome === "missing").length, 8);
  assertEquals(res.report.monthly[0].availability_pct, 100);
});

Deno.test("E-81: a service that starts later has missing earlier slots", () => {
  const res = run(
    doc(
      row({ svc: "svc-a", ts: "2025-05-01T10:00:00Z" }),
      row({ svc: "svc-b", ts: "2025-05-01T11:00:00Z" }),
    ),
  );
  assertEquals(res.report.missing_slots["svc-b"], 4);
});

Deno.test("E-82/E-83: month boundary produces two rows; partial month is provisional", () => {
  const res = run(
    doc(
      row({ ts: "2025-05-31T23:45:00Z" }),
      row({ ts: "2025-06-01T00:00:00Z" }),
    ),
  );
  assertEquals(res.report.monthly.length, 2);
  assertEquals(res.report.monthly.map((m) => m.month), ["2025-05", "2025-06"]);
  assertEquals(res.report.monthly[1].provisional, true);
});

Deno.test("E-84: an all-unknown service has no availability and a warning", () => {
  const res = run(
    doc(
      row({ svc: "svc-bad", status: "999", ts: "2025-05-01T10:00:00Z" }),
      row({ svc: "svc-ok", status: "200", ts: "2025-05-01T10:00:00Z" }),
    ),
  );
  const bad = res.report.monthly.find((m) => m.service_id === "svc-bad")!;
  assertEquals(bad.availability_pct, null);
  assertEquals(bad.breach, false);
  assert(res.report.warnings.includes("no_scored_slots"));
});

Deno.test("E-85: no downtime -> 100% and no breach", () => {
  const res = run(doc(row(), row({ ts: "2025-05-01T10:15:00Z" })));
  assertEquals(res.report.monthly[0].availability_pct, 100);
  assertEquals(res.report.monthly[0].breach, false);
});

Deno.test("E-86: exactly 99.9% is not a breach", () => {
  const rows: string[] = [];
  const start = Date.UTC(2025, 4, 1);
  for (let i = 0; i < 1000; i++) {
    const ts = new Date(start + i * 900_000).toISOString().replace(".000Z", "Z");
    rows.push(row({ ts, status: i === 500 ? "503" : "200" }));
  }
  const res = run(doc(...rows));
  const may = res.report.monthly.find((m) => m.month === "2025-05")!;
  assertEquals(may.availability_pct, 99.9);
  assertEquals(may.breach, false);
});

Deno.test("E-87: most frequent service name wins, warning emitted", () => {
  const res = run(
    doc(
      row({ name: "alpha", ts: "2025-05-01T10:00:00Z" }),
      row({ name: "alpha", ts: "2025-05-01T10:15:00Z" }),
      row({ name: "beta", ts: "2025-05-01T10:30:00Z" }),
    ),
  );
  assertEquals(res.report.services[0].name, "alpha");
  assert(res.report.warnings.includes("service_name_conflict"));
});

Deno.test("E-88: a single-slot upload works and has no incidents", () => {
  const res = run(doc(row()));
  assertEquals(res.slots.length, 1);
  assertEquals(res.incidents.length, 0);
});

Deno.test("E-89: an incident crossing midnight is one incident", () => {
  const res = run(
    doc(
      row({ ts: "2025-05-01T23:30:00Z", status: "503" }),
      row({ ts: "2025-05-01T23:45:00Z", status: "503" }),
      row({ ts: "2025-05-02T00:00:00Z", status: "503" }),
      row({ ts: "2025-05-02T00:15:00Z", status: "503" }),
    ),
  );
  assertEquals(res.incidents.length, 1);
  assertEquals(res.incidents[0].start_ts, "2025-05-01T23:30:00Z");
  assertEquals(res.incidents[0].end_ts, "2025-05-02T00:30:00Z");
});
