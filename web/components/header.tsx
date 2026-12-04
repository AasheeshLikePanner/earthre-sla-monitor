import Link from "next/link";
import { Activity } from "lucide-react";
import { UploadDialog } from "./upload-dialog";
import { UploadSwitcher } from "./upload-switcher";
import { fmtDate } from "@/lib/format";
import type { Upload } from "@/lib/types";

export function Header({
  upload,
  uploads,
}: {
  upload: Upload;
  uploads: { id: string; filename: string }[];
}) {
  const lastDay = new Date(Date.parse(upload.period_end) - 1).toISOString();
  return (
    <header className="border-b border-white/[0.06] bg-[#161616]/90">
      <div className="mx-auto flex min-h-16 max-w-[1120px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-6 sm:py-0">
        <Link
          href="/"
          className="order-1 flex shrink-0 items-center gap-2.5 text-[15px] font-semibold tracking-[-0.03em]"
        >
          <span className="grid size-8 place-items-center rounded-lg border border-border-strong bg-surface-2 text-text-1"><Activity className="size-4" aria-hidden /></span>
          SLA Monitor
        </Link>

        <div className="order-2 mx-1 hidden h-5 w-px bg-border sm:block" />

        <div className="order-3 flex min-w-0 basis-full items-center gap-2 sm:order-2 sm:basis-auto">
          <UploadSwitcher uploads={uploads} currentId={upload.id} />
          <span className="hidden truncate text-[12px] text-text-2 lg:inline">
            {fmtDate(upload.period_start)} – {fmtDate(lastDay)}
          </span>
        </div>

        <div className="order-2 ml-auto flex shrink-0 items-center gap-2 sm:order-3">
          <UploadDialog />
        </div>
      </div>
    </header>
  );
}
