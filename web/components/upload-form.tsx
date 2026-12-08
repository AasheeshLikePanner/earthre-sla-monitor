"use client";

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  UploadCloud,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { Button, ButtonLink } from "./ui/button";
import { BatchUpload } from "./batch-upload";
import { Badge } from "./ui/badge";
import { flagLabel } from "@/lib/flags";
import {
  fmtBytes,
  fmtDate,
  fmtDateTime,
  fmtInt,
  fmtPct,
  plural,
} from "@/lib/format";
import type { UploadReport } from "@/lib/types";

const MAX_BYTES = 2 * 1024 * 1024;
const REQUIRED = [
  "service_id",
  "service_name",
  "timestamp",
  "status_code",
  "latency",
  "latency_unit",
  "agent",
  "region",
] as const;

export interface UploadListItem {
  id: string;
  filename: string;
  period_start: string;
  period_end: string;
  created_at: string;
  rows: number;
}

type Phase =
  | "idle"
  | "selected"
  | "uploading"
  | "processing"
  | "success"
  | "error";

interface Failure {
  code: string;
  message: string;
  details?: unknown;
}

interface Prechecked {
  file: File;
  rows: number | null;
}

function estimateRows(file: File, head: string): number | null {
  const lines = head.split(/\r\n|\n|\r/).length - 1;
  if (lines <= 0) return null;
  const bytes = new TextEncoder().encode(head).length;
  if (bytes <= 0) return null;
  return Math.max(0, Math.round((file.size / bytes) * lines));
}

async function precheck(file: File): Promise<
  { ok: true; rows: number | null } | { ok: false; message: string }
> {
  if (!/\.csv$/i.test(file.name)) {
    return { ok: false, message: "Choose a .csv file. Other formats are not supported." };
  }
  if (file.size === 0) {
    return { ok: false, message: "That file is empty (0 bytes)." };
  }
  if (file.size > MAX_BYTES) {
    return {
      ok: false,
      message: `That file is ${fmtBytes(file.size)}. The limit is 2 MiB.`,
    };
  }

  let head: string;
  try {
    head = await file.slice(0, 4096).text();
  } catch {
    return { ok: false, message: "The file could not be read. Try choosing it again." };
  }

  const firstLine = head.split(/\r\n|\n|\r/, 1)[0] ?? "";
  const header = firstLine.replace(/^\uFEFF/, "");
  if (header.includes(";") && !header.includes(",")) {
    return {
      ok: false,
      message:
        "This looks semicolon-delimited (European Excel). Save it as a comma-separated CSV and try again.",
    };
  }

  const columns = header
    .split(",")
    .map((c) => c.trim().replace(/^"|"$/g, "").toLowerCase());
  const missing = REQUIRED.filter((c) => !columns.includes(c));
  if (missing.length > 0) {
    return {
      ok: false,
      message: `The header is missing ${plural(missing.length, "column")}: ${missing.join(", ")}.`,
    };
  }
  if (columns.length > REQUIRED.length) {
    const unknown = columns.filter(
      (c) => !(REQUIRED as readonly string[]).includes(c),
    );
    // Extra columns are allowed and ignored by the pipeline; no error.
    if (unknown.length === 0 && columns.length > REQUIRED.length) {
      return { ok: false, message: "The header repeats a column name." };
    }
  }

  return { ok: true, rows: estimateRows(file, head) };
}

function detailText(details: unknown): string | null {
  if (details === undefined || details === null) return null;
  if (Array.isArray(details)) {
    return details.map((d) => String(d)).join(", ");
  }
  if (typeof details === "string") return details;
  if (typeof details === "object") {
    const values = Object.values(details as Record<string, unknown>);
    if (values.every((v) => typeof v === "string" || Array.isArray(v))) {
      return values
        .map((v) => (Array.isArray(v) ? v.join(", ") : String(v)))
        .join(" · ");
    }
  }
  return null;
}

export function UploadForm({
  initialUploads,
  compact = false,
  onCancel,
}: {
  initialUploads: UploadListItem[];
  compact?: boolean;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const dragDepth = useRef(0);
  // E-99: a hard guard so a double click can never send two requests
  const inFlight = useRef(false);

  const [phase, setPhase] = useState<Phase>("idle");
  const [dragging, setDragging] = useState(false);
  const [selected, setSelected] = useState<Prechecked | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [result, setResult] = useState<{
    uploadId: string;
    duplicate: boolean;
    report?: UploadReport;
    uploadedAt?: string;
  } | null>(null);
  const [announce, setAnnounce] = useState("");
  // several files chosen at once: handled by BatchUpload (one at a time)
  const [batch, setBatch] = useState<File[] | null>(null);

  useEffect(() => {
    return () => xhrRef.current?.abort();
  }, []);

  const reset = useCallback(() => {
    xhrRef.current?.abort();
    xhrRef.current = null;
    setPhase("idle");
    setSelected(null);
    setInlineError(null);
    setFailure(null);
    setResult(null);
    setProgress(0);
    setAnnounce("");
    if (inputRef.current) inputRef.current.value = "";
  }, []);

  const choose = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setInlineError(null);
      setFailure(null);
      setResult(null);
      setPhase("idle");
      const checked = await precheck(file);
      if (!checked.ok) {
        setSelected(null);
        setInlineError(checked.message);
        setPhase("idle");
        return;
      }
      setSelected({ file, rows: checked.rows });
      setPhase("selected");
    },
    [],
  );

  const takeFiles = useCallback(
    (list: FileList | null | undefined) => {
      const files = list ? Array.from(list) : [];
      if (files.length > 1) {
        setInlineError(null);
        setSelected(null);
        setPhase("idle");
        setBatch(files.slice(0, 10));
        return;
      }
      void choose(files[0]);
    },
    [choose],
  );

  const openPicker = useCallback(() => {
    if (phase === "uploading" || phase === "processing") return;
    inputRef.current?.click();
  }, [phase]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openPicker();
      }
    },
    [openPicker],
  );

  const onDragEnter = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!e.dataTransfer.types.includes("Files")) return;
    dragDepth.current += 1;
    setDragging(true);
  }, []);

  const onDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  }, []);

  const onDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }, []);

  const onDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      takeFiles(e.dataTransfer.files);
    },
    [takeFiles],
  );

  const upload = useCallback(() => {
    const file = selected?.file;
    if (!file || inFlight.current) return;
    const base = process.env.NEXT_PUBLIC_INGEST_URL;
    if (!base) {
      setFailure({
        code: "not_configured",
        message:
          "The upload endpoint is not configured. Set NEXT_PUBLIC_INGEST_URL and restart the app.",
      });
      setPhase("error");
      return;
    }

    setPhase("uploading");
    setProgress(0);
    setFailure(null);
    setResult(null);

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    inFlight.current = true;
    xhr.addEventListener("loadend", () => {
      inFlight.current = false;
    });
    xhr.open(
      "POST",
      `${base.replace(/\/$/, "")}?filename=${encodeURIComponent(file.name)}`,
    );
    xhr.timeout = 90_000;
    xhr.setRequestHeader("Content-Type", "text/csv");

    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const pct = Math.round((e.loaded / e.total) * 100);
      setProgress(pct);
      if (pct >= 100) setPhase("processing");
    };

    xhr.upload.onload = () => setPhase("processing");

    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      const payload = body as
        | {
            upload_id?: string;
            duplicate?: boolean;
            report?: UploadReport;
            error?: { code?: string; message?: string; details?: unknown };
          }
        | null;

      if (xhr.status >= 200 && xhr.status < 300 && payload?.upload_id) {
        const duplicate = payload.duplicate === true;
        setResult({
          uploadId: payload.upload_id,
          duplicate,
          report: payload.report,
        });
        setPhase("success");
        setAnnounce(
          duplicate
            ? "This file was already uploaded."
            : `Upload complete: ${fmtInt(
                payload.report?.dispositions.counted ?? 0,
              )} rows counted.`,
        );
        if (duplicate) {
          fetch(`/api/uploads/${payload.upload_id}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((u: { created_at?: string } | null) => {
              if (u?.created_at) {
                setResult((prev) =>
                  prev ? { ...prev, uploadedAt: u.created_at } : prev,
                );
              }
            })
            .catch(() => {});
        }
        router.refresh();
        return;
      }

      const err = payload?.error;
      setFailure({
        code: err?.code ?? "upload_failed",
        message:
          err?.message ??
          (xhr.status === 0
            ? "The upload did not reach the server. Check your connection and retry."
            : `The server returned HTTP ${xhr.status}. Please retry.`),
        details: err?.details,
      });
      setPhase("error");
      setAnnounce("Upload failed.");
    };

    xhr.onerror = () => {
      setFailure({
        code: "network_error",
        message:
          "Network error — the file did not reach the server. Check your connection and retry.",
      });
      setPhase("error");
    };

    xhr.ontimeout = () => {
      setFailure({
        code: "timeout",
        message:
          "The upload timed out after 90 seconds. Check your connection and retry.",
      });
      setPhase("error");
    };

    xhr.onabort = () => {
      // Reset already moved the UI to idle; nothing to report.
    };

    xhr.send(file);
  }, [selected, router]);

  const busy = phase === "uploading" || phase === "processing";

  return (
    <div className="space-y-8">
      <div className={compact ? "" : "rounded-[var(--radius-md)] border border-border bg-surface-1 p-4 sm:p-6"}>
        <div aria-live="polite" className="sr-only">
          {announce}
        </div>

        {batch ? (
          <BatchUpload
            files={batch}
            precheck={async (f) => {
              const r = await precheck(f);
              return r.ok ? { ok: true } : { ok: false, message: r.message };
            }}
            onReset={() => {
              setBatch(null);
              if (inputRef.current) inputRef.current.value = "";
            }}
            onCancel={onCancel}
          />
        ) : phase === "success" && result ? (
          <div className={compact ? "p-5 sm:p-6" : ""}><SuccessCard result={result} onReset={reset} /></div>
        ) : phase === "error" && failure ? (
          <div className={compact ? "p-5 sm:p-6" : ""}><ErrorCard
            failure={failure}
            canRetry={Boolean(selected)}
            onRetry={upload}
            onReset={reset}
          /></div>
        ) : (
          <div className={compact ? "space-y-4 px-6 pb-6" : "space-y-4"}>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              multiple
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              disabled={busy}
              onChange={(e) => takeFiles(e.target.files)}
            />

            {!selected ? <div
              role="button"
              tabIndex={busy ? -1 : 0}
              aria-label="Upload CSVs: drop one or more files, or press Enter to browse"
              aria-disabled={busy}
              onClick={openPicker}
              onKeyDown={onKeyDown}
              onDragEnter={onDragEnter}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              className={`group flex min-h-[180px] flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-colors duration-150 ${
                dragging
                  ? "border-focus bg-focus/10"
                  : "border-white/25 hover:border-white/45 hover:bg-white/[0.03]"
              } ${busy ? "cursor-default opacity-70" : "cursor-pointer"}`}
            >
              <UploadCloud className={`mb-3 size-6 ${dragging ? "text-focus" : "text-text-2"}`} aria-hidden />
              <p className="text-[14px] font-medium text-text-1">
                {dragging ? "Release to upload" : "Drop CSV files here"}
              </p>
              <p className="mt-1 text-[12px] text-text-3">
                or <span className="text-text-1 underline decoration-white/30 underline-offset-4 group-hover:decoration-white/70">browse</span> · up to 2 MiB
              </p>
            </div> : (
              <div className="flex min-w-0 items-center gap-3 rounded-xl border border-border-strong bg-surface-2/50 p-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-text-2"><FileText className="size-[18px]" aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-text-1" title={selected.file.name}>{selected.file.name}</p>
                  <p className="mt-0.5 text-[12px] text-text-3">{fmtBytes(selected.file.size)}{selected.rows !== null ? ` · ~${fmtInt(selected.rows)} rows` : ""}</p>
                </div>
                {!busy && <button type="button" onClick={reset} aria-label="Remove selected file" className="grid size-11 sm:size-9 shrink-0 place-items-center rounded-lg text-text-3 transition-colors hover:bg-surface-3 hover:text-text-1"><X className="size-4" aria-hidden /></button>}
              </div>
            )}

            {inlineError ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--bad)_30%,transparent)] bg-[var(--bad-bg)] px-3 py-2 text-[12px] leading-5 text-bad"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {inlineError}
              </p>
            ) : null}

            {busy ? (
              <div>
                <div className="mb-2 flex items-center justify-between gap-3 text-[12px] text-text-2">
                  <span className="inline-flex items-center gap-2">
                    {phase === "uploading" ? (
                      <>
                        Uploading {progress}%
                      </>
                    ) : (
                      <>
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                        Cleaning &amp; scoring…
                      </>
                    )}
                  </span>
                  <span className="num">{selected?.file.name}</span>
                </div>
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={phase === "processing" ? 100 : progress}
                  aria-label="Upload progress"
                  className="h-1 w-full overflow-hidden rounded-full bg-surface-3"
                >
                  <div
                    className="h-full origin-left bg-text-1 transition-transform duration-150 ease-linear"
                    style={{
                      transform: `scaleX(${
                        (phase === "processing" ? 100 : progress) / 100
                      })`,
                    }}
                  />
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-3 pt-1">
              <span />
              <div className="ml-auto flex items-center gap-2">
                {compact && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
                <Button variant="primary" onClick={upload} disabled={!selected || busy} className="min-w-[104px]">Upload file</Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {!compact && <section aria-labelledby="previous-uploads">
        <h2
          id="previous-uploads"
          className="mb-2 text-[13px] font-medium text-text-2"
        >
          Previous uploads
        </h2>
        {initialUploads.length === 0 ? (
          <p className="rounded-[var(--radius-md)] border border-border bg-surface-1 px-4 py-6 text-center text-[13px] text-text-3">
            Upload a monitoring CSV to get started.
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-[var(--radius-md)] border border-border bg-surface-1">
            {initialUploads.map((u) => {
              const lastDay = new Date(Date.parse(u.period_end) - 1);
              return (
                <li key={u.id}>
                  <Link
                    href={`/uploads/${u.id}`}
                    className="hoverable flex min-h-11 items-center gap-3 px-4 py-3 transition-colors"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium" title={u.filename}>{u.filename}</span>
                      <span className="num mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-text-2">
                        <span>{fmtDate(u.period_start)} – {fmtDate(lastDay.toISOString())}</span>
                        <span>{fmtInt(u.rows)} rows</span>
                        <span className="text-text-3">Uploaded {fmtDateTime(u.created_at)} UTC</span>
                      </span>
                    </span>
                    <ArrowRight className="size-3.5 shrink-0 text-text-3" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>}
    </div>
  );
}

function SuccessCard({
  result,
  onReset,
}: {
  result: {
    uploadId: string;
    duplicate: boolean;
    report?: UploadReport;
    uploadedAt?: string;
  };
  onReset: () => void;
}) {
  if (result.duplicate) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
          <div>
            <h2 className="text-[15px] font-semibold">Already uploaded</h2>
            <p className="mt-1 text-[13px] leading-5 text-text-2">
              This exact file was already uploaded
              {result.uploadedAt ? ` on ${fmtDate(result.uploadedAt)}` : ""}. No
              new rows were added.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ButtonLink
            href={`/uploads/${result.uploadId}`}
            variant="primary"
          >
            Open existing dashboard
            <ArrowRight className="size-3.5" aria-hidden />
          </ButtonLink>
          <Button variant="ghost" onClick={onReset}>
            Upload another file
          </Button>
        </div>
      </div>
    );
  }

  const r = result.report;
  const d = r?.dispositions ?? {};
  const counted = d.counted ?? 0;
  const duplicate = d.duplicate ?? 0;
  const excluded = d.excluded ?? 0;
  const rejected = d.rejected ?? 0;
  const flags = Object.entries(r?.flags ?? {}).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const parts = [
    `${fmtInt(counted)} counted`,
    duplicate > 0 ? `${fmtInt(duplicate)} duplicates removed` : null,
    excluded > 0 ? `${fmtInt(excluded)} invalid status` : null,
    rejected > 0 ? `${fmtInt(rejected)} rejected` : null,
  ].filter(Boolean);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">
            Ingested {fmtInt(r?.rows_total ?? counted)} rows
          </h2>
          <p className="mt-1 text-[13px] leading-5 text-text-2">
            {parts.join(" · ")}
          </p>
          {r ? (
            <p className="num mt-1 text-[12px] text-text-3">
              {fmtPct(
                r.rows_total > 0 ? (100 * counted) / r.rows_total : 0,
                1,
              )}{" "}
              usable · {plural(r.blank_lines, "blank line")} skipped ·{" "}
              {fmtInt(r.duration_ms)} ms pipeline
            </p>
          ) : null}
        </div>
      </div>

      {flags.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {flags.map(([flag, count]) => (
            <li key={flag}>
              <Badge tone="muted" title={flag}>
                {flagLabel(flag)} <span className="num">{fmtInt(count)}</span>
              </Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] text-text-3">
          No flags — the file was clean.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <ButtonLink href={`/uploads/${result.uploadId}`} variant="primary">
          Open dashboard
          <ArrowRight className="size-3.5" aria-hidden />
        </ButtonLink>
        <Button variant="ghost" onClick={onReset}>
          Upload another file
        </Button>
      </div>
    </div>
  );
}

function ErrorCard({
  failure,
  canRetry,
  onRetry,
  onReset,
}: {
  failure: Failure;
  canRetry: boolean;
  onRetry: () => void;
  onReset: () => void;
}) {
  const details = detailText(failure.details);
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-bad" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">Upload failed</h2>
          <p role="alert" className="mt-1 text-[13px] leading-5 text-text-2">
            {failure.message}
          </p>
          {details ? (
            <p className="mt-2 break-words rounded-[var(--radius-sm)] border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-[12px] text-text-2">
              {details}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canRetry ? (
          <Button variant="primary" onClick={onRetry}>
            <FileText className="size-3.5" aria-hidden />
            Retry
          </Button>
        ) : null}
        <Button variant="secondary" onClick={onReset}>
          Choose another file
        </Button>
      </div>
      <p className="text-[12px] text-text-3">
        Nothing was saved. The server either rejected the file or could not
        reach the database.
      </p>
    </div>
  );
}
