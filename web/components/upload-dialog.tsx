"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { UploadForm } from "./upload-form";

export function UploadDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-text-1 px-3.5 text-[12px] font-semibold text-[#161616] transition-transform duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.97] sm:min-h-10"
        >
          <Plus className="size-4" aria-hidden />
          <span className="hidden min-[370px]:inline">Upload CSV</span>
          <span className="min-[370px]:hidden">Upload</span>
        </button>
      </DialogTrigger>
      <DialogContent
        className="min-w-0 gap-0 overflow-hidden rounded-2xl [&>*]:min-w-0 border-white/10 bg-[#1a1a1a] p-0 sm:max-w-[460px]"
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest("a")) setOpen(false);
        }}
      >
        <DialogHeader className="px-6 pb-4 pt-6 text-left">
          <DialogTitle className="text-[17px] font-semibold tracking-[-0.02em]">
            Upload a CSV
          </DialogTitle>
          <DialogDescription className="text-[13px] text-text-2">
            Each file becomes its own dashboard.
          </DialogDescription>
        </DialogHeader>
        <UploadForm initialUploads={[]} compact onCancel={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
