// Dev-only: run the pipeline over data/*.csv and diff against docs/golden.json.
// deno run --allow-read --allow-net scripts/check_golden.ts
import { runPipeline } from "../supabase/functions/_shared/pipeline.ts";

const root = new URL("../", import.meta.url);
const golden = JSON.parse(
  await Deno.readTextFile(new URL("docs/golden.json", root)),
);
const now = new Date("2026-12-04T00:00:00Z");
let failed = 0;

for (const [file, expected] of Object.entries<any>(golden)) {
  const bytes = await Deno.readFile(new URL(`data/${file}`, root));
  const result = runPipeline(bytes, now);
  if ("error" in result) {
    console.log(`✗ ${file}: ${result.error.code} ${result.error.message}`);
    failed++;
    continue;
  }
  const r = result.report;
  const problems: string[] = [];
  const eq = (label: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      problems.push(`${label}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
    }
  };
  eq("rows", r.rows_total, expected.rows);
  eq("dispositions", r.dispositions, expected.dispositions);
  eq("flags", r.flags, expected.flags);
  eq("period", [r.period_start.replace("Z", "+00:00"), r.period_end.replace("Z", "+00:00")], expected.period);

  for (const [svc, exp] of Object.entries<any>(expected.services)) {
    const svcSlots = result.slots.filter((s) => s.service_id === svc);
    const counts: Record<string, number> = {};
    for (const s of svcSlots) counts[s.outcome] = (counts[s.outcome] ?? 0) + 1;
    const good = (counts.up ?? 0) + (counts.degraded ?? 0);
    const down = counts.down ?? 0;
    const scored = good + down;
    const lats = svcSlots.map((s) => s.latency_ms).filter((v): v is number => v !== null).sort((a, b) => a - b);
    const p95 = lats.length ? lats[Math.ceil(0.95 * lats.length) - 1] : null;
    eq(`${svc}.slots`, counts, exp.slots);
    eq(`${svc}.availability`, scored ? Math.round((100000 * good) / scored) / 1000 : null, exp.availability_pct);
    eq(`${svc}.downtime`, down * 15, exp.downtime_min);
    eq(`${svc}.p95`, p95, exp.p95_ms);
    eq(`${svc}.conflicts`, svcSlots.filter((s) => s.conflict).length, exp.conflicts);
    eq(`${svc}.baseline`, r.services.find((s) => s.id === svc)?.baseline_ms ?? null, exp.baseline_p50_ms);
  }

  const inc = result.incidents.map((i) => ({
    service: i.service_id,
    start: i.start_ts.replace("Z", "+00:00"),
    end: i.end_ts.replace("Z", "+00:00"),
    duration_min: i.duration_min,
    down_slots: i.down_slots,
    degraded_slots: i.degraded_slots,
  }));
  eq("incidents", inc, expected.incidents);

  const monthly = r.monthly.map((m) => ({
    service: m.service_id,
    month: m.month,
    availability_pct: m.availability_pct,
    coverage_pct: m.coverage_pct,
    breach: m.breach,
    credit_pct: m.credit_pct,
  }));
  eq("monthly", monthly, expected.monthly);

  if (problems.length) {
    failed++;
    console.log(`✗ ${file}`);
    for (const p of problems.slice(0, 12)) console.log(`   ${p}`);
  } else {
    console.log(`✓ ${file}`);
  }
}
console.log(failed ? `\n${failed} file(s) failed` : "\nall golden files match");
if (failed) Deno.exit(1);
