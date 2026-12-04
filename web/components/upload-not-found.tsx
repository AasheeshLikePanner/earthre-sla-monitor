import { FileQuestion } from "lucide-react";
import { ButtonLink } from "./ui/button";

export function UploadNotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[560px] flex-col justify-center px-4 py-16 sm:px-6">
      <div className="rounded-[var(--radius-md)] border border-border bg-surface-1 p-6">
        <FileQuestion className="size-5 text-text-2" aria-hidden />
        <h1 className="mt-3 text-[20px] font-semibold tracking-[-0.02em]">
          Upload not found
        </h1>
        <p className="mt-2 text-[13px] leading-5 text-text-2">
          This upload does not exist, or the link is malformed. Upload a CSV or
          open one of the existing uploads.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <ButtonLink href="/upload" variant="primary">
            Go to upload
          </ButtonLink>
          <ButtonLink href="/" variant="secondary">
            Newest dashboard
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
