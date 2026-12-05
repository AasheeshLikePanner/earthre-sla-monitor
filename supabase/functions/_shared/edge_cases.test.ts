// Named tests for SPEC §15 edge cases not already covered in pipeline.test.ts.
import { assert, assertEquals } from "jsr:@std/assert@^1.0.0";
import { runPipeline, type CheckRecord } from "./pipeline.ts";

const NOW = new Date("2026-12-04T00:00:00Z");
const H = "service_id,service_name,timestamp,status_code,latency,latency_unit,agent,region";
const row = (ts: string, status = "200", lat = "100", unit = "ms") =>
  ["svc-a", "a-api", ts, status, lat, unit, "agent-1", "r1"].join(",");
// a companion valid row on another service keeps the file valid
const COMPANION = ["svc-b", "b-api", "2025-05-01T11:00:00Z", "200", "100", "ms", "agent-1", "r1"].join(",");

function rec(line: string): CheckRecord {
  const res = runPipeline(new TextEncoder().encode(`${H}\n${line}\n${COMPANION}\n`), NOW);
  if ("error" in res) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.records.find((r) => r.line === 2)!;
}
const slot = (r: CheckRecord) => (r.slot_ts ? new Date(r.slot_ts).toISOString() : null);
const has = (r: CheckRecord, f: string) => assert(r.flags.includes(f), `want ${f}, got ${r.flags}`);

Deno.test("E-31 10-digit epoch seconds -> UTC + epoch_seconds", () => {
  const r = rec(row("1746093600"));
  assertEquals(slot(r), "2025-05-01T10:00:00.000Z");
  has(r, "epoch_seconds");
});

Deno.test("E-32 13-digit epoch millis -> UTC + epoch_millis", () => {
  const r = rec(row("1746093600000"));
  assertEquals(slot(r), "2025-05-01T10:00:00.000Z");
  has(r, "epoch_millis");
});

Deno.test("E-33 +05:30 converts and can move the UTC date back a day", () => {
  assertEquals(slot(rec(row("2025-05-01T02:00:00+05:30"))), "2025-04-30T20:30:00.000Z");
});

Deno.test("E-34 +05:45, -03:30 and +0530 offsets convert", () => {
  assertEquals(slot(rec(row("2025-05-01T10:00:00+05:45"))), "2025-05-01T04:15:00.000Z");
  assertEquals(slot(rec(row("2025-05-01T10:00:00-03:30"))), "2025-05-01T13:30:00.000Z");
  assertEquals(slot(rec(row("2025-05-01T10:00:00+0530"))), "2025-05-01T04:30:00.000Z");
});

Deno.test("E-52 404 and 429 count as up with client_error_4xx", () => {
  for (const s of ["404", "429"]) {
    const r = rec(row("2025-05-01T10:00:00Z", s));
    assertEquals(r.outcome, "up");
    has(r, "client_error_4xx");
  }
});

Deno.test("E-53 302 counts as up", () => {
  assertEquals(rec(row("2025-05-01T10:00:00Z", "302")).outcome, "up");
});

Deno.test("E-56 unit MS and ' ms ' are valid after trim/lower-case", () => {
  for (const u of ["MS", " ms "]) {
    const r = rec(row("2025-05-01T10:00:00Z", "200", "120", u));
    assertEquals(r.latency_ms, 120);
    assert(!r.flags.includes("latency_unit_unknown"), `unexpected flag for '${u}'`);
  }
});

Deno.test("E-57 unknown or empty unit -> null latency, still counted", () => {
  for (const u of ["us", ""]) {
    const r = rec(row("2025-05-01T10:00:00Z", "200", "120", u));
    assertEquals(r.latency_ms, null);
    has(r, "latency_unit_unknown");
    assertEquals(r.disposition, "counted");
  }
});

Deno.test("E-58 empty latency -> null + latency_missing, still counted", () => {
  const r = rec(row("2025-05-01T10:00:00Z", "200", ""));
  assertEquals(r.latency_ms, null);
  has(r, "latency_missing");
  assertEquals(r.disposition, "counted");
});

Deno.test("E-59 negative latency -> null + latency_negative", () => {
  const r = rec(row("2025-05-01T10:00:00Z", "200", "-5"));
  assertEquals(r.latency_ms, null);
  has(r, "latency_negative");
});

Deno.test("E-60 NaN, Infinity, 1,234 and 12ms -> null + latency_unparseable", () => {
  for (const l of ["NaN", "Infinity", '"1,234"', "12ms"]) {
    const r = rec(row("2025-05-01T10:00:00Z", "200", l));
    assertEquals(r.latency_ms, null, `latency for ${l}`);
    has(r, "latency_unparseable");
  }
});
