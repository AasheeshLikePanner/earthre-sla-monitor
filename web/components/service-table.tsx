import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { Badge } from "./ui/badge";
import { Tip } from "./ui/tooltip";
import { UptimeBar } from "./uptime-bar";
import { fmtDuration, fmtInt, fmtLatency, fmtPct } from "@/lib/format";
import type { DashboardStats, ServiceStat } from "@/lib/types";

function availTone(v: number | null): "ok" | "warn" | "bad" | "muted" {
  if (v === null) return "muted";
  if (v < 99) return "bad";
  if (v < 99.9) return "warn";
  return "ok";
}

function BudgetBar({ value }: { value: number | null }) {
  if (value === null) return <span className="text-text-3">—</span>;
  const pct = Math.min(100, Math.max(0, value));
  const tone = value >= 100 ? "bg-bad" : value >= 80 ? "bg-warn" : "bg-ok";
  return (
    <div className="flex min-w-[90px] items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-3">
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="num text-[12px] text-text-2">
        {value > 100 ? ">100%" : fmtPct(value, 0)}
      </span>
    </div>
  );
}

export function ServiceTable({
  stats,
  uploadId,
}: {
  stats: DashboardStats;
  uploadId: string;
}) {
  const sorted = [...stats.services].sort((a, b) => {
    if (a.availability_pct === null && b.availability_pct === null) {
      return a.service_id.localeCompare(b.service_id);
    }
    if (a.availability_pct === null) return 1;
    if (b.availability_pct === null) return -1;
    return a.availability_pct - b.availability_pct;
  });

  const daysByService = new Map<string, number>();
  for (const d of stats.days) {
    daysByService.set(d.service_id, (daysByService.get(d.service_id) ?? 0) + 1);
  }
  const weekly = Math.max(0, ...daysByService.values()) > 45;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-[15px] font-semibold tracking-[-0.02em]">Services</h2><span className="text-[12px] text-text-3">Sorted by availability</span></div>
      <div className="overflow-x-auto sm:rounded-xl sm:border sm:border-border sm:bg-surface-1 sm:px-4">
        <table className="service-table w-full border-collapse text-[13px]">
        <caption className="sr-only">
          Per-service health: availability, error budget, downtime, incidents and
          latency percentiles.
        </caption>
        <thead>
          <tr className="border-b border-border text-left text-[11px] font-medium text-text-2">
            <th scope="col" className="py-2 pr-3 font-medium">Service</th>
            <th scope="col" className="w-[26%] py-2 pr-3 font-medium">Uptime</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">Availability</th>
            <th scope="col" className="py-2 pr-3 font-medium">Error budget</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">Downtime</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">Incidents</th>
            <th scope="col" className="py-2 text-right font-medium">p50 / p95</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((s: ServiceStat) => {
            const days = stats.days.filter((d) => d.service_id === s.service_id);
            const tone = availTone(s.availability_pct);
            return (
              <tr key={s.service_id} className="border-b border-border last:border-0">
                <td className="min-w-0 py-4 pr-3" data-label="Service">
                  <div className="flex items-center gap-2 truncate font-medium" title={s.name}>
                    {s.incident_count > 0 ? <XCircle className="size-4 shrink-0 text-bad" aria-hidden /> : tone === "ok" ? <CheckCircle2 className="size-4 shrink-0 text-ok" aria-hidden /> : tone === "muted" ? null : <AlertTriangle className="size-4 shrink-0 text-warn" aria-hidden />}
                    {s.name}
                  </div>
                  <div className="truncate pl-6 font-mono text-[11px] text-text-3" title={s.service_id}>
                    {s.service_id}
                  </div>
                </td>
                <td className="py-4 pr-3" data-label="Uptime">
                  <UptimeBar uploadId={uploadId} serviceId={s.service_id} days={days} />
                </td>
                <td className="num py-4 pr-3 text-right" data-label="Availability">
                  <span className="font-medium">
                    {s.availability_pct === null ? (
                      <Tip content="No checks in this range">
                        <span className="cursor-default">—</span>
                      </Tip>
                    ) : (
                      fmtPct(s.availability_pct)
                    )}
                  </span>
                  <div className="mt-1">
                    <Badge tone={s.incident_count > 0 ? "bad" : tone === "bad" ? "warn" : tone}>
                      {s.availability_pct === null
                        ? "No data"
                        : s.availability_pct < 99.9
                          ? "Breach"
                          : "OK"}
                    </Badge>
                  </div>
                </td>
                <td className="py-4 pr-3" data-label="Error budget">
                  <BudgetBar value={s.budget_used_pct} />
                  <div className="mt-1 text-[11px] text-text-3">
                    {fmtDuration(s.error_budget_min)} budget
                  </div>
                </td>
                <td className="num py-4 pr-3 text-right" data-label="Downtime">
                  {fmtDuration(s.downtime_min)}
                </td>
                <td className="num py-4 pr-3 text-right" data-label="Incidents">
                  {fmtInt(s.incident_count)}
                </td>
                <td className="num py-3 text-right" data-label="p50 / p95">
                  <div>{fmtLatency(s.p50_ms)}</div>
                  <div className="text-text-2">{fmtLatency(s.p95_ms)}</div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-text-3">
        <span className="inline-flex items-center gap-1">
          <i className="size-1.5 rounded-full bg-ok" aria-hidden /> healthy (≥99.9%)
        </span>
        <span className="inline-flex items-center gap-1">
          <i className="size-1.5 rounded-full bg-warn" aria-hidden /> downtime, no incident
        </span>
        <span className="inline-flex items-center gap-1">
          <i className="size-1.5 rounded-full bg-bad" aria-hidden /> incident
        </span>
        <span className="inline-flex items-center gap-1">
          <i className="size-1.5 rounded-full bg-nodata" aria-hidden /> no data
        </span>
        <span>{weekly ? "one segment per week" : "one segment per day"}</span>
      </div>
    </div>
  );
}
