import { getLogs } from "@/lib/data";
import { fmtDate } from "@/lib/format";
import type { DashboardParams } from "@/lib/params";
import type { Upload } from "@/lib/types";
import { LogsFilters } from "./logs-filters";
import { LogsTable } from "./logs-table";
import { Pagination } from "./pagination";
import { UrlNormalizer } from "./url-normalizer";

export async function LogsSection({
  upload,
  params,
  serviceNames,
  canonical,
}: {
  upload: Upload;
  params: DashboardParams;
  serviceNames: Record<string, string>;
  canonical: string;
}) {
  const logs = await getLogs(upload, params);
  const normalized = new URLSearchParams(canonical);
  if (logs.page > 1) normalized.set("page", String(logs.page));
  else normalized.delete("page");

  const svcName = params.service
    ? serviceNames[params.service] ?? params.service
    : "any service";
  const emptyMessage =
    params.mode === "day"
      ? `No checks for ${svcName} on ${fmtDate(`${params.from}T00:00:00Z`)}.`
      : `No checks for ${svcName} from ${fmtDate(
          `${params.from}T00:00:00Z`,
        )} to ${fmtDate(`${params.to}T00:00:00Z`)}.`;

  return (
    <section
      id="logs"
      className="scroll-mt-28 overflow-hidden rounded-[var(--radius-md)] border border-border bg-surface-1 sm:scroll-mt-28"
    >
      <UrlNormalizer canonical={normalized.toString()} />
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.02em]">Logs</h2>
        <span className="text-[12px] text-text-3">
          one row per CSV line · click to expand
        </span>
      </div>

      <LogsFilters uploadId={upload.id} params={params} count={logs.count} />
      <p aria-live="polite" className="sr-only">
        Showing {logs.rows.length} of {logs.count} checks.
      </p>

      <LogsTable
        rows={logs.rows}
        uploadId={upload.id}
        emptyMessage={emptyMessage}
        sort={params.sort}
      />

      <Pagination
        uploadId={upload.id}
        params={params}
        page={logs.page}
        pageCount={logs.pageCount}
        count={logs.count}
      />
    </section>
  );
}
