// Supabase Edge Function `ingest` — HTTP + DB only. All cleaning lives in the
// pure pipeline module.
//
//   POST /functions/v1/ingest?filename=<urlencoded>
//   body = raw CSV bytes
//
// Writes the upload and all children in ONE transaction, so an `uploads` row
// exists only if every child exists.

import postgres from "npm:postgres@3.4.5";
import { runPipeline, type ErrorCode } from "../_shared/pipeline.ts";
import { MAX_UPLOAD_BYTES } from "../_shared/config.ts";
import { readUploadBody } from "../_shared/request_body.ts";

const DB_URL = Deno.env.get("SUPABASE_DB_URL");
const ALLOWED_ORIGIN = Deno.env.get("ALLOWED_ORIGIN") ?? "*";

// Create the pool once per isolate.
const sql = DB_URL
  ? postgres(DB_URL, { prepare: false, max: 1 })
  : null;

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};

const STATUS: Record<ErrorCode, number> = {
  file_too_large: 413,
  too_many_rows: 413,
  not_utf8: 415,
  file_empty: 422,
  csv_malformed: 422,
  missing_columns: 422,
  duplicate_columns: 422,
  wrong_delimiter: 422,
  no_valid_rows: 422,
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function sanitizeFilename(raw: string | null): string {
  if (!raw) return "upload.csv";
  let name = raw.replace(/\\/g, "/").split("/").pop() ?? "upload.csv";
  name = name.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!name) return "upload.csv";
  return name.slice(0, 255);
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const started = performance.now();
  const url = new URL(req.url);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (req.method !== "POST") {
    return json(
      { error: { code: "method_not_allowed", message: "Use POST." } },
      405,
    );
  }

  const filename = sanitizeFilename(url.searchParams.get("filename"));

  try {
    const bytes = await readUploadBody(req.body, MAX_UPLOAD_BYTES, 16 * 1024 * 1024);
    if (bytes === null) {
      return json(
        {
          error: {
            code: "file_too_large",
            message: `File is larger than the ${MAX_UPLOAD_BYTES / 1024 / 1024} MiB limit.`,
          },
        },
        413,
      );
    }

    if (!sql) {
      return json(
        {
          error: {
            code: "db_unavailable",
            message: "Database is not configured. Try again in a minute.",
          },
        },
        503,
      );
    }

    const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));

    // Idempotency fast path.
    const existing = await sql`
      select id from public.uploads where sha256 = ${sha256} limit 1
    `;
    if (existing.length > 0) {
      console.log(JSON.stringify({
        filename,
        size: bytes.length,
        sha256: sha256.slice(0, 12),
        duplicate: true,
        status: 200,
      }));
      return json(
        { upload_id: existing[0].id, duplicate: true },
        200,
      );
    }

    const result = runPipeline(bytes, new Date());
    if ("error" in result) {
      const { code, message, details } = result.error;
      return json({ error: { code, message, details } }, STATUS[code] ?? 422);
    }

    const { report, records, slots, incidents } = result;
    const uploadId = crypto.randomUUID();
    const dbStarted = performance.now();

    const checkRows = records.map((r) => ({
      upload_id: uploadId,
      line: r.line,
      disposition: r.disposition,
      duplicate_of: r.duplicate_of,
      flags: r.flags,
      service_id: r.service_id,
      service_name: r.service_name,
      agent: r.agent,
      region: r.region,
      slot_ts: r.slot_ts,
      status_code: r.status_code,
      outcome: r.outcome,
      latency_ms: r.latency_ms,
      raw_timestamp: r.raw_timestamp,
      raw_status: r.raw_status,
      raw_latency: r.raw_latency,
      raw_unit: r.raw_unit,
    }));

    // Missing slots are implicit: they have no observations, so they are not
    // stored. dashboard_stats derives them from the expected grid instead.
    const slotRows = slots
      .filter((s) => s.outcome !== "missing")
      .map((s) => ({
      upload_id: uploadId,
      service_id: s.service_id,
      slot_ts: s.slot_ts,
      outcome: s.outcome,
      latency_ms: s.latency_ms,
      observations: s.observations,
      conflict: s.conflict,
    }));

    const incidentRows = incidents.map((i) => ({
      upload_id: uploadId,
      service_id: i.service_id,
      start_ts: i.start_ts,
      end_ts: i.end_ts,
      duration_min: i.duration_min,
      down_slots: i.down_slots,
      degraded_slots: i.degraded_slots,
      peak_latency_ms: i.peak_latency_ms,
    }));

    try {
      await sql.begin(async (tx) => {
        await tx`
          insert into public.uploads
            (id, filename, sha256, size_bytes, period_start, period_end, report)
          values
            (${uploadId}, ${filename}, ${sha256}, ${bytes.length},
             ${report.period_start}, ${report.period_end}, ${JSON.stringify(report)}::jsonb)
        `;

        for (const part of chunk(checkRows, 2000)) {
          await tx`
            insert into public.check_records ${tx(part,
              "upload_id", "line", "disposition", "duplicate_of", "flags",
              "service_id", "service_name", "agent", "region", "slot_ts",
              "status_code", "outcome", "latency_ms",
              "raw_timestamp", "raw_status", "raw_latency", "raw_unit")}
          `;
        }

        for (const part of chunk(slotRows, 2000)) {
          await tx`
            insert into public.slot_results ${tx(part,
              "upload_id", "service_id", "slot_ts", "outcome", "latency_ms",
              "observations", "conflict")}
          `;
        }

        if (incidentRows.length > 0) {
          await tx`
            insert into public.incidents ${tx(incidentRows,
              "upload_id", "service_id", "start_ts", "end_ts", "duration_min",
              "down_slots", "degraded_slots", "peak_latency_ms")}
          `;
        }
      });
    } catch (err) {
      // Concurrent identical upload: the unique sha256 wins the race.
      if ((err as { code?: string }).code === "23505") {
        const again = await sql`
          select id from public.uploads where sha256 = ${sha256} limit 1
        `;
        if (again.length > 0) {
          return json({ upload_id: again[0].id, duplicate: true }, 200);
        }
      }
      throw err;
    }

    const msDb = Math.round(performance.now() - dbStarted);
    console.log(JSON.stringify({
      filename,
      size: bytes.length,
      sha256: sha256.slice(0, 12),
      rows: report.rows_total,
      counted: report.dispositions.counted ?? 0,
      ms_parse: report.duration_ms,
      ms_db: msDb,
      ms_total: Math.round(performance.now() - started),
      status: 201,
    }));

    return json({ upload_id: uploadId, duplicate: false, report }, 201);
  } catch (err) {
    const code = (err as { code?: string }).code;
    const isDbDown =
      code === "ECONNREFUSED" ||
      code === "ETIMEDOUT" ||
      code === "ENOTFOUND" ||
      code === "57P01" ||
      code === "53300" ||
      code === "08006" ||
      code === "08001";
    console.error(JSON.stringify({
      event: "ingest_error",
      filename,
      code,
      message: (err as Error).message,
      stack: (err as Error).stack,
    }));
    if (isDbDown) {
      return json(
        {
          error: {
            code: "db_unavailable",
            message: "Database is waking up or unavailable. Try again in a minute.",
          },
        },
        503,
      );
    }
    return json(
      {
        error: {
          code: "internal",
          message: "Something went wrong while processing the file.",
        },
      },
      500,
    );
  }
});
