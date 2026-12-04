import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { fmtDuration, fmtPct, plural } from "@/lib/format";
import type { StatsTotals } from "@/lib/types";

export function StatusHero({
  totals,
  worstName,
}: {
  totals: StatsTotals;
  worstName: string | null;
}) {
  const { services_breaching: bad, services_scored: n } = totals;
  const all = bad === 0;
  const severe = n > 0 && bad === n;
  const Icon = all ? CheckCircle2 : severe ? XCircle : AlertTriangle;
  const tint = all
    ? "border-ok/40 bg-ok/10 text-ok"
    : severe
      ? "border-bad/40 bg-bad/10 text-bad"
      : "border-warn/40 bg-warn/10 text-warn";
  const title = all
    ? "All services are meeting their SLA"
    : `${bad} of ${n} services are below the 99.9% SLA`;
  const parts = [
    totals.worst_availability !== null && worstName
      ? `Lowest: ${worstName} at ${fmtPct(totals.worst_availability)}`
      : null,
    plural(totals.incident_count, "incident"),
    `${fmtDuration(totals.downtime_min)} total downtime`,
  ].filter(Boolean);
  return (
    <div className={`overflow-hidden rounded-[14px] border ${tint.split(" ").slice(0, 2).join(" ")}`}>
      <div className={`flex items-center gap-3 px-5 py-4 ${tint.split(" ")[1]} ${tint.split(" ")[2]}`}>
        <Icon className="size-5 shrink-0" aria-hidden />
        <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-text-1">{title}</h2>
      </div>
      <p className="border-t border-border bg-surface-1 px-5 py-3 text-[13px] text-text-2">
        {parts.join(" · ")}
      </p>
    </div>
  );
}
