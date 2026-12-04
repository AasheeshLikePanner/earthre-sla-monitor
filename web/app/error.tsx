"use client";

import { RotateCw } from "lucide-react";
import { useEffect } from "react";
import { Button, ButtonLink } from "@/components/ui/button";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-[560px] flex-col justify-center px-4 py-16 sm:px-6">
      <div className="rounded-[var(--radius-md)] border border-border bg-surface-1 p-6">
        <h1 className="text-[20px] font-semibold tracking-[-0.02em]">
          Database is waking up or unavailable
        </h1>
        <p className="mt-2 text-[13px] leading-5 text-text-2">
          Free-tier projects pause after inactivity. Retry in a few seconds. If
          this keeps happening, check that the database and API are running.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={reset}>
            <RotateCw className="size-3.5" aria-hidden />
            Retry
          </Button>
          <ButtonLink href="/upload" variant="secondary">
            Go to upload
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
