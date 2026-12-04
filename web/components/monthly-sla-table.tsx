import { Badge } from "./ui/badge";
import { fmtMonth, fmtPct } from "@/lib/format";
import type { MonthlyRow } from "@/lib/types";

export function MonthlySlaTable({
  monthly,
  serviceNames,
}: {
  monthly: MonthlyRow[];
  serviceNames: Record<string, string>;
}) {
  return (
    <section className="min-w-0 self-start rounded-[var(--radius-md)] border border-border bg-surface-1 p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[14px] font-semibold">
          Monthly SLA{" "}
          <span className="font-normal text-text-3">
            (billing view · whole upload)
          </span>
        </h2>
        <span className="text-[11px] text-text-3">
          credit tiers modelled on AWS EC2
        </span>
      </div>
      {monthly.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-text-3">
          No monthly rows.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <caption className="sr-only">
              Monthly availability, coverage and credit tier for the whole
              upload. Partial months are provisional.
            </caption>
            <thead>
              <tr className="border-b border-border text-left text-[11px] text-text-2">
                <th scope="col" className="py-2 pr-3 font-medium">Service</th>
                <th scope="col" className="py-2 pr-3 font-medium">Month</th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">Availability</th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">Coverage</th>
                <th scope="col" className="py-2 pr-3 font-medium">Breach</th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">Credit</th>
                <th scope="col" className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {monthly.map((m) => (
                <tr
                  key={`${m.service_id}-${m.month}`}
                  className="border-b border-border last:border-0"
                >
                  <td className="whitespace-nowrap py-2.5 pr-3">
                    {serviceNames[m.service_id] ?? m.service_id}
                  </td>
                  <td className="num whitespace-nowrap py-2.5 pr-3 text-text-2">
                    {fmtMonth(m.month)}
                  </td>
                  <td className="num py-2.5 pr-3 text-right font-medium">
                    {fmtPct(m.availability_pct)}
                  </td>
                  <td className="num py-2.5 pr-3 text-right text-text-2">
                    {fmtPct(m.coverage_pct, 1)}
                  </td>
                  <td className="py-2.5 pr-3">
                    {m.availability_pct === null ? (
                      <Badge tone="muted">No data</Badge>
                    ) : m.breach ? (
                      <Badge tone="bad">Breach</Badge>
                    ) : (
                      <Badge tone="ok">Met</Badge>
                    )}
                  </td>
                  <td className="num py-2.5 pr-3 text-right">
                    {m.availability_pct === null ? "—" : `${m.credit_pct}%`}
                  </td>
                  <td className="py-2.5">
                    {m.provisional ? (
                      <Badge
                        tone="warn"
                        className="relative whitespace-nowrap"
                        title={`Provisional · ${m.coverage_pct.toFixed(1)}% of month observed`}
                      >
                        Provisional ·{" "}
                        <span className="num">{m.coverage_pct.toFixed(1)}%</span>
                        <span className="sr-only"> of month observed</span>
                      </Badge>
                    ) : (
                      <Badge tone="muted">Final</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
