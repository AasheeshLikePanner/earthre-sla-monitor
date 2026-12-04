import type { Metadata } from "next";
import Link from "next/link";
import { Activity } from "lucide-react";
import { UploadForm, type UploadListItem } from "@/components/upload-form";
import { listUploads } from "@/lib/data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Upload",
};

export default async function UploadPage() {
  let uploads: UploadListItem[] = [];
  let dbDown = false;

  try {
    const rows = await listUploads(12);
    uploads = rows.map((u) => ({
      id: u.id,
      filename: u.filename,
      period_start: u.period_start,
      period_end: u.period_end,
      created_at: u.created_at,
      rows: u.report.rows_total,
    }));
  } catch {
    dbDown = true;
  }

  return (
    <main className="mx-auto w-full max-w-[560px] px-4 py-10 sm:px-6 sm:py-16">
      <Link
        href="/"
      className="inline-flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.03em]"
      >
        <span className="grid size-8 place-items-center rounded-lg border border-border-strong bg-surface-2 text-text-1"><Activity className="size-4" aria-hidden /></span>
        SLA Monitor
      </Link>

      <p className="mt-10 text-[12px] font-medium text-text-3">Get started</p>
      <h1 className="mt-2 text-[30px] font-semibold tracking-[-0.045em]">
        Upload monitoring data
      </h1>
      <p className="mt-2 text-[14px] leading-6 text-text-2">
        Add a CSV to explore availability, incidents, and the quality of your data.
      </p>

      {dbDown ? (
        <p
          role="alert"
          className="mt-4 rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--warn)_30%,transparent)] bg-[var(--warn-bg)] px-3 py-2 text-[12px] leading-5 text-warn"
        >
          The database is unreachable, so previous uploads cannot be listed.
          Uploading will start working again once it wakes up.
        </p>
      ) : null}

      <div className="mt-6">
        <UploadForm initialUploads={uploads} />
      </div>
    </main>
  );
}
