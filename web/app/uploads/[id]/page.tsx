import type { Metadata } from "next";
import { Suspense } from "react";
import { AlertTriangle, ArrowRight } from "lucide-react";
import Link from "next/link";
import { FiltersBar } from "@/components/filters-bar";
import { Header } from "@/components/header";
import { LogsSection } from "@/components/logs-section";
import { NavProvider } from "@/components/nav-provider";
import { LogsSkeleton, StatsSkeleton } from "@/components/skeletons";
import { StatsSection } from "@/components/stats-section";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UploadNotFound } from "@/components/upload-not-found";
import { getUpload, listUploadNames } from "@/lib/data";
import { fmtInt, utcDate } from "@/lib/format";
import { parseDashboardParams } from "@/lib/params";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const upload = await getUpload(id).catch(() => null);
  if (!upload) {
    return { title: "Upload not found", robots: { index: false } };
  }
  return { title: upload.filename };
}

export default async function DashboardPage({ params, searchParams }: Props) {
  const { id } = await params;
  const upload = await getUpload(id);
  if (!upload) return <UploadNotFound />;

  const sp = await searchParams;
  const report = upload.report;
  const names = Object.fromEntries(
    report.services.map((s) => [s.id, s.name]),
  ) as Record<string, string>;

  const { params: p, canonical } = parseDashboardParams(sp, {
    periodStart: upload.period_start,
    periodEnd: upload.period_end,
    services: report.services.map((s) => s.id),
    flags: Object.keys(report.flags),
  });

  const isDefault = canonical === "";

  const uploads: { id: string; filename: string }[] = [
    { id: upload.id, filename: upload.filename },
  ];
  try {
    const seen = new Set(uploads.map((u) => u.id));
    for (const u of await listUploadNames()) {
      if (!seen.has(u.id)) {
        uploads.push(u);
        seen.add(u.id);
      }
    }
  } catch {
    // Keep the current upload; the switcher still works.
  }

  const d = report.dispositions;
  const rejected = d.rejected ?? 0;
  const rejectPct =
    report.rows_total > 0 ? (100 * rejected) / report.rows_total : 0;
  const showRejectBanner =
    report.warnings.includes("high_reject_rate") && rejected > 0;

  return (
    <TooltipProvider>
      <NavProvider>
        <div className="min-h-dvh">
          <Header upload={upload} uploads={uploads} />
          <div className="mx-auto max-w-[1120px] px-4 pb-1 pt-7 sm:px-6 sm:pt-9">
            <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.035em] text-text-1 sm:text-[28px]">Overview</h1>
            <p className="mt-1.5 text-[13px] text-text-2">Service availability and incidents for this dataset</p>
          </div>
          <FiltersBar
            uploadId={upload.id}
            params={p}
            services={report.services}
            minDate={utcDate(upload.period_start)}
            maxDate={new Date(Date.parse(upload.period_end) - 1)
              .toISOString()
              .slice(0, 10)}
            isDefault={isDefault}
          />

          <main className="mx-auto max-w-[1120px] space-y-6 px-4 py-6 sm:px-6">
            {showRejectBanner ? (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--bad)_35%,transparent)] bg-[var(--bad-bg)] px-4 py-3"
              >
                <AlertTriangle className="size-4 shrink-0 text-bad" aria-hidden />
                <p className="min-w-0 flex-1 text-[13px] leading-5 text-bad">
                  {rejectPct >= 1 ? Math.round(rejectPct) : rejectPct.toFixed(1)}
                  % of rows were rejected — results may not be representative
                  ({fmtInt(rejected)} of {fmtInt(report.rows_total)}).
                </p>
                <Link
                  href={`/uploads/${upload.id}?view=all&disposition=rejected`}
                  className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-bad underline decoration-[color-mix(in_srgb,var(--bad)_50%,transparent)] underline-offset-2 hover:text-text-1"
                >
                  Show rejected rows
                  <ArrowRight className="size-3" aria-hidden />
                </Link>
              </div>
            ) : null}

            <Suspense key={`s-${p.fromISO}-${p.toISO}-${p.service ?? ""}`} fallback={<StatsSkeleton />}>
              <StatsSection upload={upload} params={p} />
            </Suspense>

            <Suspense key={`l-${canonical.replace(/(^|&)page=\d+/, "")}`} fallback={<LogsSkeleton />}>
              <LogsSection upload={upload} params={p} serviceNames={names} canonical={canonical} />
            </Suspense>

            <footer className="pb-6 pt-2 text-[12px] leading-5 text-text-3">
              Times are UTC. Availability counts up, degraded and down slots;
              missing slots reduce coverage, not availability. A down slot is
              15 minutes.
            </footer>
          </main>
        </div>
      </NavProvider>
    </TooltipProvider>
  );
}
