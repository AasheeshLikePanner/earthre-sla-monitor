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
  const months = [...new Set(monthly.map((m) => m.month))].sort();
  const services = [...new Set(monthly.map((m) => m.service_id))].sort();
  const cell = new Map(monthly.map((m) => [`${m.service_id}|${m.month}`, m]));

  return (
    <section className="min-w-0 rounded-[var(--radius-md)] border border-border bg-surface-1 p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.02em]">
          Monthly SLA{" "}
          <span className="font-normal text-text-3">(billing view · whole upload)</span>
        </h2>
        <span className="text-[12px] text-text-3">credit tiers modelled on AWS EC2</span>
      </div>
      {monthly.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-text-3">No monthly rows.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <caption className="sr-only">
              Monthly availability and credit tier per service for the whole upload. Partial
              months are provisional.
            </caption>
            <thead>
              <tr className="border-b border-border text-left text-[12px] text-text-2">
                <th scope="col" className="py-2 pr-3 font-medium">Service</th>
                {months.map((m) => (
                  <th key={m} scope="col" className="py-2 pr-3 font-medium">{fmtMonth(m)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {services.map((id) => (
                <tr key={id} className="border-b border-border last:border-0">
                  <th scope="row" className="whitespace-nowrap py-3 pr-3 text-left font-medium">
                    {serviceNames[id] ?? id}
                  </th>
                  {months.map((mo) => {
                    const m = cell.get(`${id}|${mo}`);
                    if (!m || m.availability_pct === null) {
                      return <td key={mo} className="py-3 pr-3 text-text-3">—</td>;
                    }
                    return (
                      <td key={mo} className="py-3 pr-3 align-top">
                        <div className="num font-medium">{fmtPct(m.availability_pct)}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {m.breach ? (
                            <Badge tone="bad">{m.credit_pct}% credit</Badge>
                          ) : (
                            <Badge tone="ok">Met</Badge>
                          )}
                          {m.provisional ? (
                            <Badge
                              tone="warn"
                              title={`Provisional · ${m.coverage_pct.toFixed(1)}% of month observed`}
                            >
                              <span className="num">{Math.round(m.coverage_pct)}%</span>
                              <span className="sr-only"> of month observed, provisional</span>
                              <span aria-hidden> seen</span>
                            </Badge>
                          ) : null}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
