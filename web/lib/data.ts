/* eslint-disable @typescript-eslint/no-explicit-any */
import "server-only";
import { db } from "./supabase";
import type { DashboardParams } from "./params";
import type {
  DashboardStats,
  LogRow,
  LogsResult,
  Upload,
} from "./types";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PAGE_SIZE = 50;

export async function listUploads(limit = 20): Promise<Upload[]> {
  const { data, error } = await db()
    .from("uploads")
    .select("id,filename,sha256,size_bytes,period_start,period_end,created_at,report")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as Upload[];
}

export async function getNewestUploadId(): Promise<string | null> {
  const { data, error } = await db()
    .from("uploads")
    .select("id")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ?? null;
}

export async function getUpload(id: string): Promise<Upload | null> {
  if (!UUID.test(id)) return null;
  const { data, error } = await db()
    .from("uploads")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Upload | null) ?? null;
}

export async function getStats(
  upload: Upload,
  params: DashboardParams,
): Promise<DashboardStats> {
  const { data, error } = await db().rpc("dashboard_stats", {
    p_upload: upload.id,
    p_from: params.fromISO,
    p_to: params.toISO,
  });
  if (error) throw new Error(error.message);
  const stats = data as DashboardStats;
  if (!params.service) return stats;
  const services = stats.services.filter((s) => s.service_id === params.service);
  const service = services[0];
  return {
    ...stats,
    services,
    days: stats.days.filter((d) => d.service_id === params.service),
    incidents: stats.incidents.filter((i) => i.service_id === params.service),
    totals: {
      ...stats.totals,
      services_breaching: service?.availability_pct != null && service.availability_pct < 99.9 ? 1 : 0,
      services_scored: service?.availability_pct != null ? 1 : 0,
      worst_availability: service?.availability_pct ?? null,
      worst_service: service?.availability_pct != null ? service.service_id : null,
      downtime_min: service?.downtime_min ?? 0,
      incident_count: service?.incident_count ?? 0,
    },
  };
}

function pgQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function applyFilters(q: any, upload: Upload, params: DashboardParams): any {
  // View: counted-only, or everything. In "all", rejected rows (no slot_ts)
  // are always visible, regardless of the date filter.
  if (params.view === "counted") {
    q = q.eq("disposition", "counted");
  } else {
    q = q.or(
      `and(slot_ts.gte.${params.fromISO},slot_ts.lt.${params.toISO}),slot_ts.is.null`,
    );
  }

  if (params.view === "counted") {
    q = q
      .gte("slot_ts", params.fromISO)
      .lt("slot_ts", params.toISO);
  }

  if (params.service) q = q.eq("service_id", params.service);

  switch (params.outcome) {
    case "up":
    case "down":
      q = q.eq("outcome", params.outcome);
      break;
    case "invalid":
      q = q.eq("disposition", "excluded");
      break;
    case "slow": {
      const clauses = upload.report.services
        .filter((s) => s.baseline_ms !== null)
        .map(
          (s) =>
            `and(service_id.eq.${pgQuote(s.id)},latency_ms.gt.${(
              3 * s.baseline_ms!
            ).toFixed(4)})`,
        );
      // No baseline => no row can be "slow". Match nothing.
      q = clauses.length > 0 ? q.or(clauses.join(",")) : q.eq("id", -1);
      break;
    }
    default:
      break;
  }

  if (params.flag) q = q.contains("flags", [params.flag]);
  if (params.disposition) q = q.eq("disposition", params.disposition);
  if (params.issues) {
    q = q.or("disposition.neq.counted,flags.neq.{}");
  }
  return q;
}

export async function getLogs(
  upload: Upload,
  params: DashboardParams,
): Promise<LogsResult> {
  // Count first so `page` can be clamped to the last page.
  const countQuery = applyFilters(
    db()
      .from("check_records")
      .select("id", { count: "exact", head: true })
      .eq("upload_id", upload.id),
    upload,
    params,
  );
  const counted = await countQuery;
  if (counted.error) throw new Error(counted.error.message);
  const count = counted.count ?? 0;

  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(Math.max(1, params.page), pageCount);
  const start = (page - 1) * PAGE_SIZE;

  // ponytail: exact count, switch to estimated beyond ~1M rows.
  const dataQuery = applyFilters(
    db()
      .from("check_records")
      .select("*")
      .eq("upload_id", upload.id),
    upload,
    params,
  )
    .order("slot_ts", {
      ascending: params.sort === "asc",
      nullsFirst: false,
    })
    .order("service_id", { ascending: true })
    .order("line", { ascending: true })
    .range(start, start + PAGE_SIZE - 1);

  const { data, error } = await dataQuery;
  if (error) throw new Error(error.message);

  return {
    rows: (data ?? []) as LogRow[],
    count,
    page,
    pageCount,
  };
}
