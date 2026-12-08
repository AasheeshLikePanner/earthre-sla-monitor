/* eslint-disable @typescript-eslint/no-explicit-any */
import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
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

/**
 * PostgREST/Supabase can fail transiently (schema-cache reload after a
 * migration, pooler hiccup, free-tier wake-up). Retry those a couple of times
 * and log the real cause; request errors (PGRST1xx, SQLSTATE 22/42) are not retried.
 */
async function retry<T extends { error: { code?: string; message: string } | null }>(
  label: string,
  fn: () => PromiseLike<T>,
): Promise<T> {
  let res = await fn();
  for (let attempt = 1; attempt <= 2 && res.error; attempt++) {
    const code = res.error.code ?? "";
    if (code.startsWith("PGRST1") || code.startsWith("22") || code.startsWith("42")) break;
    console.error(`[db] ${label} failed (${code || "no code"}): ${res.error.message}; retry ${attempt}`);
    await new Promise((r) => setTimeout(r, attempt === 1 ? 250 : 800));
    res = await fn();
  }
  if (res.error) console.error(`[db] ${label} gave up (${res.error.code ?? "no code"}): ${res.error.message}`);
  return res;
}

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

// Uploads never change once ingested (identity = sha256 of the bytes), so
// per-id reads are cached for an hour and de-duplicated within a request.
const fetchUpload = unstable_cache(
  async (id: string): Promise<Upload | null> => {
    const { data, error } = await retry("upload", () =>
      db().from("uploads").select("*").eq("id", id).maybeSingle(),
    );
    if (error) throw new Error(error.message);
    const upload = (data as Upload | null) ?? null;
    // Defensive: an older ingest stored the report as a JSON *string*.
    if (upload && typeof upload.report === "string") upload.report = JSON.parse(upload.report);
    return upload;
  },
  ["upload"],
  { revalidate: 3600 },
);

export const getUpload = cache(async (id: string): Promise<Upload | null> => {
  if (!UUID.test(id)) return null;
  return fetchUpload(id);
});

/** Just names for the upload switcher: tiny payload, short TTL so new uploads appear. */
export const listUploadNames = unstable_cache(
  async (): Promise<{ id: string; filename: string }[]> => {
    const { data, error } = await retry("upload-names", () =>
      db().from("uploads").select("id,filename").order("created_at", { ascending: false }).limit(20),
    );
    if (error) throw new Error(error.message);
    return (data ?? []) as { id: string; filename: string }[];
  },
  ["upload-names"],
  { revalidate: 15, tags: ["uploads"] },
);

const fetchStats = unstable_cache(
  async (uploadId: string, fromISO: string, toISO: string): Promise<DashboardStats> => {
    const { data, error } = await retry("dashboard_stats", () =>
      db().rpc("dashboard_stats", { p_upload: uploadId, p_from: fromISO, p_to: toISO }),
    );
    if (error) throw new Error(error.message);
    return data as DashboardStats;
  },
  ["stats"],
  { revalidate: 3600 },
);

export async function getStats(
  upload: Upload,
  params: DashboardParams,
): Promise<DashboardStats> {
  const stats = await fetchStats(upload.id, params.fromISO, params.toISO);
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

export function getLogs(upload: Upload, params: DashboardParams): Promise<LogsResult> {
  return unstable_cache(() => queryLogs(upload, params), ["logs", upload.id, JSON.stringify(params)], {
    revalidate: 3600,
  })();
}

async function queryLogs(
  upload: Upload,
  params: DashboardParams,
): Promise<LogsResult> {
  const page0 = Math.max(1, params.page);
  const run = (page: number) =>
    applyFilters(
      db()
        .from("check_records")
        .select("*", { count: "exact" })
        .eq("upload_id", upload.id),
      upload,
      params,
    )
      .order("slot_ts", { ascending: params.sort === "asc", nullsFirst: false })
      .order("service_id", { ascending: true })
      .order("line", { ascending: true })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  // One round trip: rows and exact count together. Only an out-of-range page
  // (PGRST103) needs a second request, clamped to the last page.
  let page = page0;
  let res: any = await retry("logs", () => run(page));
  if (res.error && res.error.code === "PGRST103") {
    const head = await applyFilters(
      db()
        .from("check_records")
        .select("id", { count: "exact", head: true })
        .eq("upload_id", upload.id),
      upload,
      params,
    );
    if (head.error) throw new Error(head.error.message);
    page = Math.max(1, Math.ceil((head.count ?? 0) / PAGE_SIZE));
    res = await retry("logs", () => run(page));
  }
  if (res.error) throw new Error(res.error.message);

  const count = res.count ?? 0;
  return {
    rows: (res.data ?? []) as LogRow[],
    count,
    page,
    pageCount: Math.max(1, Math.ceil(count / PAGE_SIZE)),
  };
}
