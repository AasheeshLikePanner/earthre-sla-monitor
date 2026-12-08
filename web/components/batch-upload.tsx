"use client";

import { AlertTriangle, ArrowRight, CheckCircle2, CircleDashed, Copy, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { fmtBytes, fmtInt, plural } from "@/lib/format";

type Status = "checking" | "invalid" | "queued" | "sending" | "saved" | "duplicate" | "failed";

interface Item {
  file: File;
  status: Status;
  message?: string;
  uploadId?: string;
  counted?: number;
}

type Precheck = (file: File) => Promise<{ ok: true } | { ok: false; message: string }>;

// Free-tier Edge workers have a small memory/CPU budget per request, and several
// large files at once can exceed it (HTTP 546). Files therefore go one at a time,
// with one retry for transient failures.
interface IngestBody {
  upload_id?: string;
  duplicate?: boolean;
  report?: { dispositions?: { counted?: number } };
  error?: { message?: string };
}

const RETRYABLE = new Set([0, 502, 503, 504, 546]);

async function send(file: File, base: string): Promise<{ status: number; body: IngestBody | null }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}?filename=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: file,
      signal: ctrl.signal,
    });
    let body: IngestBody | null = null;
    try {
      body = (await res.json()) as IngestBody;
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

export function BatchUpload({
  files,
  precheck,
  onReset,
  onCancel,
}: {
  files: File[];
  precheck: Precheck;
  onReset: () => void;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>(() => files.map((file) => ({ file, status: "checking" })));
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const started = useRef(false);

  const patch = (i: number, p: Partial<Item>) =>
    setItems((prev) => prev.map((it, j) => (j === i ? { ...it, ...p } : it)));

  useEffect(() => {
    let alive = true;
    files.forEach(async (file, i) => {
      const r = await precheck(file);
      if (!alive) return;
      patch(i, r.ok ? { status: "queued" } : { status: "invalid", message: r.message });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  const ready = items.filter((it) => it.status === "queued").length;
  const checking = items.some((it) => it.status === "checking");

  async function run() {
    if (started.current) return; // double-click guard
    started.current = true;
    setRunning(true);
    const base = process.env.NEXT_PUBLIC_INGEST_URL ?? "";
    for (let i = 0; i < items.length; i++) {
      if (items[i].status !== "queued") continue;
      patch(i, { status: "sending" });
      let r = await send(items[i].file, base);
      if (RETRYABLE.has(r.status)) {
        await new Promise((res) => setTimeout(res, 1500));
        r = await send(items[i].file, base);
      }
      if (r.status >= 200 && r.status < 300 && r.body?.upload_id) {
        patch(i, {
          status: r.body.duplicate ? "duplicate" : "saved",
          uploadId: r.body.upload_id,
          counted: r.body.report?.dispositions?.counted,
        });
      } else {
        patch(i, {
          status: "failed",
          message:
            r.body?.error?.message ??
            (r.status === 0 ? "Network error or timeout." : `Server returned HTTP ${r.status}.`),
        });
      }
    }
    setRunning(false);
    setDone(true);
    router.refresh();
  }

  const saved = items.filter((it) => it.status === "saved").length;
  const dupes = items.filter((it) => it.status === "duplicate").length;
  const failed = items.filter((it) => it.status === "failed" || it.status === "invalid").length;

  return (
    <div className="min-w-0 space-y-4 px-6 pb-6">
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {items.map((it, i) => (
          <li key={`${it.file.name}-${i}`} className="flex items-center gap-3 px-3.5 py-3">
            <StatusIcon status={it.status} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-text-1" title={it.file.name}>
                {it.file.name}
              </p>
              <p className={`mt-0.5 truncate text-[12px] ${it.status === "failed" || it.status === "invalid" ? "text-bad" : "text-text-3"}`}>
                {label(it)}
              </p>
            </div>
            {it.uploadId ? (
              <Link
                href={`/uploads/${it.uploadId}`}
                className="inline-flex shrink-0 items-center gap-1 text-[12px] text-text-1 underline decoration-border-strong underline-offset-4 hover:decoration-text-1"
              >
                Open <ArrowRight className="size-3" aria-hidden />
              </Link>
            ) : null}
          </li>
        ))}
      </ul>

      <p aria-live="polite" className="text-[12px] text-text-3">
        {done
          ? `${plural(saved, "file")} saved · ${dupes} already uploaded · ${failed} failed`
          : running
            ? "Uploading one file at a time…"
            : checking
              ? "Checking files…"
              : `${plural(ready, "file")} ready to upload`}
      </p>

      <div className="flex items-center justify-end gap-3 pt-1">
        {done ? (
          <Button variant="ghost" onClick={onReset}>
            Upload more
          </Button>
        ) : (
          <Button variant="ghost" onClick={onCancel ?? onReset} disabled={running}>
            Cancel
          </Button>
        )}
        {!done ? (
          <Button variant="primary" onClick={run} disabled={running || checking || ready === 0} className="min-w-[120px]">
            {running ? "Uploading…" : `Upload ${plural(ready, "file")}`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function label(it: Item): string {
  switch (it.status) {
    case "checking":
      return `${fmtBytes(it.file.size)} · checking…`;
    case "invalid":
      return it.message ?? "Not a valid CSV";
    case "queued":
      return `${fmtBytes(it.file.size)} · waiting`;
    case "sending":
      return "Uploading and processing…";
    case "saved":
      return `Saved · ${fmtInt(it.counted ?? 0)} rows counted`;
    case "duplicate":
      return "Already uploaded · opens the existing dashboard";
    case "failed":
      return it.message ?? "Upload failed";
  }
}

function StatusIcon({ status }: { status: Status }) {
  const cls = "size-4 shrink-0";
  if (status === "saved") return <CheckCircle2 className={`${cls} text-ok`} aria-hidden />;
  if (status === "duplicate") return <Copy className={`${cls} text-text-2`} aria-hidden />;
  if (status === "failed" || status === "invalid") return <AlertTriangle className={`${cls} text-bad`} aria-hidden />;
  if (status === "sending" || status === "checking") return <Loader2 className={`${cls} animate-spin text-text-2`} aria-hidden />;
  return <CircleDashed className={`${cls} text-text-3`} aria-hidden />;
}
