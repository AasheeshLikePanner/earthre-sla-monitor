import { getStats } from "@/lib/data";
import { fmtInt, plural } from "@/lib/format";
import type { DashboardParams } from "@/lib/params";
import type { Upload } from "@/lib/types";
import { DataQuality } from "./data-quality";
import { IncidentsList } from "./incidents-list";
import { StatusHero } from "./status-hero";
import { KpiStrip } from "./kpi-strip";
import { MonthlySlaTable } from "./monthly-sla-table";
import { ServiceTable } from "./service-table";
import { StatsShell } from "./stats-shell";

export async function StatsSection({
  upload,
  params,
}: {
  upload: Upload;
  params: DashboardParams;
}) {
  const stats = await getStats(upload, params);
  const names = Object.fromEntries(
    upload.report.services.map((s) => [s.id, s.name]),
  );

  const summary = `${stats.totals.services_breaching}/${stats.totals.services_scored} services breaching · ${plural(
    stats.totals.incident_count,
    "incident",
  )} · ${fmtInt(stats.totals.rows_fixed)} rows fixed`;

  return (
    <StatsShell summary={summary}>
      <StatusHero totals={stats.totals} worstName={stats.totals.worst_service ? names[stats.totals.worst_service] ?? stats.totals.worst_service : null} />
      <KpiStrip totals={stats.totals} serviceNames={names} />
      <ServiceTable stats={stats} uploadId={upload.id} />
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <IncidentsList
          incidents={stats.incidents}
          serviceNames={names}
          uploadId={upload.id}
        />
        <MonthlySlaTable monthly={upload.report.monthly} serviceNames={names} />
      </div>
      <DataQuality report={upload.report} uploadId={upload.id} />
    </StatsShell>
  );
}
