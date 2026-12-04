import { fmtDuration, fmtInt, fmtPct, plural } from "@/lib/format";
import type { StatsTotals } from "@/lib/types";

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "ok" | "warn" | "bad";
}) {
  const color = tone === "bad" ? "bg-bad" : tone === "warn" ? "bg-warn" : tone === "ok" ? "bg-ok" : "bg-text-3";
  return (
    <div className="min-w-0 bg-surface-1 px-4 py-5 last:col-span-2 sm:px-6 sm:py-6 lg:last:col-span-1">
      <div className="flex items-center gap-2 text-[12px] font-medium text-text-2"><span aria-hidden className={`size-1.5 shrink-0 rounded-full ${color}`} />{label}</div>
      <div className="num mt-4 truncate text-[30px] font-semibold leading-none tracking-[-0.04em] text-text-1">
        {value}
      </div>
      {sub ? (
        <div className="mt-2 text-[12px] leading-4 text-text-3">{sub}</div>
      ) : null}
    </div>
  );
}

export function KpiStrip({
  totals,
  serviceNames,
}: {
  totals: StatsTotals;
  serviceNames: Record<string, string>;
}) {
  const breaching = totals.services_breaching;
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-border bg-border lg:grid-cols-5">
      <Kpi
        label="Breaching SLA"
        value={`${fmtInt(breaching)}/${fmtInt(totals.services_scored)}`}
        sub={breaching > 0 ? "below 99.9% in this range" : "all services above target"}
        tone={breaching > 0 ? "bad" : "ok"}
      />
      <Kpi
        label="Worst availability"
        value={fmtPct(totals.worst_availability)}
        sub={
          totals.worst_service
            ? serviceNames[totals.worst_service] ?? totals.worst_service
            : "no scored slots"
        }
        tone={
          totals.worst_availability === null
            ? undefined
            : totals.worst_availability < 99.9
              ? "bad"
              : "ok"
        }
      />
      <Kpi
        label="Downtime"
        value={fmtDuration(totals.downtime_min)}
        sub="15 min per down slot"
        tone={totals.downtime_min > 0 ? "warn" : "ok"}
      />
      <Kpi
        label="Incidents"
        value={fmtInt(totals.incident_count)}
        sub={plural(totals.incident_count, "incident")}
        tone={totals.incident_count > 0 ? "bad" : "ok"}
      />
      <Kpi
        label="Rows fixed or dropped"
        value={fmtInt(totals.rows_fixed)}
        sub={`of ${fmtInt(totals.rows_total)} rows`}
        tone={totals.rows_fixed > 0 ? "warn" : "ok"}
      />
    </div>
  );
}
