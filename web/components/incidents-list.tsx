import { ArrowRight } from "lucide-react";
import { ButtonLink } from "./ui/button";
import { fmtDateTime, fmtDuration, fmtLatency, plural, utcDate } from "@/lib/format";
import type { IncidentStat } from "@/lib/types";

export function IncidentsList({
  incidents,
  serviceNames,
  uploadId,
}: {
  incidents: IncidentStat[];
  serviceNames: Record<string, string>;
  uploadId: string;
}) {
  return (
    <section
      id="incidents"
      className="min-w-0 self-start rounded-[var(--radius-md)] border border-border bg-surface-1 p-5"
    >
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-[14px] font-semibold">Incidents in range</h2>
        <span className="text-[11px] text-text-3">
          {plural(incidents.length, "incident")}
        </span>
      </div>
      {incidents.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-text-3">
          No incidents in this range.
        </p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {incidents.map((i) => {
            const endDay = utcDate(
              new Date(Date.parse(i.end_ts) - 1).toISOString(),
            );
            const href = `/uploads/${uploadId}?mode=range&from=${utcDate(
              i.start_ts,
            )}&to=${endDay}&service=${encodeURIComponent(i.service_id)}#logs`;
            return (
              <li
                key={i.id}
                className="rounded-[var(--radius-sm)] border border-border bg-surface-2/60 p-3"
              >
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-medium">
                    {serviceNames[i.service_id] ?? i.service_id}
                  </span>
                  <span className="num text-[12px] text-text-2">
                    {fmtDateTime(i.start_ts)} → {fmtDateTime(i.end_ts)}
                  </span>
                  <span className="ml-auto text-[12px] text-text-2">
                    {fmtDuration(i.duration_min)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-text-3">
                  <span>{plural(i.down_slots, "down slot")}</span>
                  <span>{plural(i.degraded_slots, "slow slot")}</span>
                  <span>peak {fmtLatency(i.peak_latency_ms)}</span>
                  <ButtonLink
                    href={href}
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-7 px-2 text-[11px]"
                  >
                    View logs
                    <ArrowRight className="size-3" aria-hidden />
                  </ButtonLink>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
