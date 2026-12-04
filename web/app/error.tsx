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
          Couldn’t load the data
        </h1>
        <p className="mt-2 text-[13px] leading-5 text-text-2">
          The database didn’t answer in time. This is usually a brief hiccup on
          the free tier. Retry in a moment; if it keeps happening, the project
          may be paused in Supabase.
        </p>
        {error.digest ? (
          <p className="mt-3 font-mono text-[12px] text-text-3">Error ref: {error.digest}</p>
        ) : null}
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
