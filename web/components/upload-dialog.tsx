"use client";

import { FileUp, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { UploadForm } from "./upload-form";

export function UploadDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  function show() {
    setOpen(true);
    dialogRef.current?.showModal();
  }

  return (
    <>
      <button type="button" onClick={show} className="inline-flex min-h-11 sm:min-h-10 items-center gap-1.5 rounded-lg bg-text-1 px-3.5 text-[12px] font-semibold text-[#161616] transition-transform duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.97]">
        <Plus className="size-4" aria-hidden />
        <span className="hidden min-[370px]:inline">Upload CSV</span>
        <span className="min-[370px]:hidden">Upload</span>
      </button>
      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest("a")) dialogRef.current?.close();
        }}
        aria-labelledby="upload-dialog-title"
        aria-describedby="upload-dialog-description"
        className="upload-dialog fixed inset-0 m-auto max-h-[min(90dvh,760px)] w-[calc(100%-32px)] max-w-[560px] overflow-y-auto rounded-2xl border border-border-strong bg-[#1b1b1b] p-0 text-text-1 shadow-[0_24px_80px_rgba(0,0,0,.6)] backdrop:bg-black/75 backdrop:backdrop-blur-sm"
      >
        <div className="flex items-start gap-3.5 border-b border-border px-5 py-5 sm:px-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border-strong bg-surface-2 text-text-1"><FileUp className="size-[18px]" aria-hidden /></span>
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 id="upload-dialog-title" className="text-[18px] font-semibold tracking-[-0.03em]">Upload a CSV</h2>
            <p id="upload-dialog-description" className="mt-1 text-[13px] leading-5 text-text-2">Add health checks as a new dataset. Each file becomes its own dashboard.</p>
          </div>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Close upload dialog" className="-mr-1 grid size-11 sm:size-9 shrink-0 place-items-center rounded-lg text-text-3 transition-colors hover:bg-surface-3 hover:text-text-1 active:scale-95"><X className="size-4" aria-hidden /></button>
        </div>
        {open && <UploadForm initialUploads={[]} compact onCancel={() => dialogRef.current?.close()} />}
      </dialog>
    </>
  );
}
