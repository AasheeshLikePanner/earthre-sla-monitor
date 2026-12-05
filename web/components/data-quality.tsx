import Link from "next/link";
import { Badge } from "./ui/badge";
import { flagExplanation, flagLabel } from "@/lib/flags";
import { fmtInt, plural } from "@/lib/format";
import type { UploadReport } from "@/lib/types";

const WARNING_TEXT: Record<string, string> = {
  high_reject_rate:
    "More than half of the rows were rejected. Results may not be representative.",
  service_name_conflict:
    "One service_id had multiple service_name values; the most frequent name is shown.",
  no_scored_slots:
    "At least one service had no scored slots; its availability is shown as —.",
};

export function DataQuality({
  report,
  uploadId,
}: {
  report: UploadReport;
  uploadId: string;
}) {
  const flags = Object.entries(report.flags).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const d = report.dispositions;

  const dispositions = [
    {
      key: "counted",
      label: "Counted",
      count: d.counted ?? 0,
      href: `/uploads/${uploadId}?view=counted#logs`,
      tone: "ok" as const,
    },
    {
      key: "duplicate",
      label: "Duplicates",
      count: d.duplicate ?? 0,
      href: `/uploads/${uploadId}?view=all&disposition=duplicate#logs`,
      tone: "muted" as const,
    },
    {
      key: "excluded",
      label: "Excluded",
      count: d.excluded ?? 0,
      href: `/uploads/${uploadId}?view=all&outcome=invalid#logs`,
      tone: "warn" as const,
    },
    {
      key: "rejected",
      label: "Rejected",
      count: d.rejected ?? 0,
      href: `/uploads/${uploadId}?view=all&disposition=rejected#logs`,
      tone: "bad" as const,
    },
  ];

  const missing = Object.entries(report.missing_slots ?? {}).filter(
    ([, n]) => n > 0,
  );

  return (
    <section className="rounded-[var(--radius-md)] border border-border bg-surface-1 p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.02em]">
          Data quality{" "}
          <span className="font-normal text-text-3">(whole upload)</span>
        </h2>
        <span className="num text-[12px] text-text-3">
          {fmtInt(report.rows_total)} data rows · {fmtInt(report.blank_lines)} blank
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {dispositions.map((x) => (
          <Link
            key={x.key}
            href={x.href}
            className="hoverable rounded-[var(--radius-sm)] border border-border bg-surface-2/50 p-2.5 transition-colors"
          >
            <div className="text-[12px] text-text-2">{x.label}</div>
            <div className="num mt-0.5 text-[16px] font-semibold">
              {fmtInt(x.count)}
            </div>
            <div className="mt-1 text-[12px] text-text-3">Show rows →</div>
          </Link>
        ))}
      </div>

      {report.warnings.length > 0 ? (
        <ul className="mt-3 space-y-1">
          {report.warnings.map((w) => (
            <li
              key={w}
              className="rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--warn)_30%,transparent)] bg-[var(--warn-bg)] px-2.5 py-1.5 text-[12px] text-warn"
            >
              {WARNING_TEXT[w] ?? w}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4">
        <h3 className="mb-2 text-[12px] font-medium text-text-2">
          Rows changed by the pipeline
        </h3>
        {flags.length === 0 ? (
          <p className="text-[12px] text-text-3">No flags — the file was clean.</p>
        ) : (
          <ul className="divide-y divide-border rounded-[var(--radius-sm)] border border-border">
            {flags.map(([flag, count]) => (
              <li
                key={flag}
                className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2"
              >
                <Badge tone="neutral" className="mt-0.5">
                  {flagLabel(flag)}
                </Badge>
                <span className="num w-12 shrink-0 text-right text-[12px] text-text-2">
                  {fmtInt(count)}
                </span>
                <span className="min-w-0 flex-1 text-[12px] text-text-3">
                  {flagExplanation(flag)}
                </span>
                <Link
                  href={`/uploads/${uploadId}?view=all&flag=${encodeURIComponent(flag)}#logs`}
                  className="shrink-0 text-[12px] text-text-2 underline decoration-border-strong underline-offset-2 hover:text-text-1"
                >
                  Show rows
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {missing.length > 0 ? (
        <div className="mt-3 text-[12px] text-text-3">
          Missing slots (coverage gaps, not downtime):{" "}
          {missing.map(([svc, n]) => `${svc} ${fmtInt(n)}`).join(" · ")}
        </div>
      ) : null}

      {report.extra_columns.length > 0 ? (
        <div className="mt-2 text-[12px] text-text-3">
          Extra columns ignored: {report.extra_columns.join(", ")}
        </div>
      ) : null}

      <p className="mt-3 text-[12px] text-text-3">
        {plural(report.rows_total, "row")} read · {plural(report.blank_lines, "blank line")} skipped.
      </p>
    </section>
  );
}
