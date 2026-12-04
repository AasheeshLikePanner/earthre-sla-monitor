import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

type Tone = "neutral" | "ok" | "warn" | "bad" | "muted";

const tones: Record<Tone, string> = {
  neutral: "bg-surface-2 text-text-1 border-border-strong",
  ok: "bg-[var(--ok-bg)] text-ok border-[color-mix(in_srgb,var(--ok)_30%,transparent)]",
  warn: "bg-[var(--warn-bg)] text-warn border-[color-mix(in_srgb,var(--warn)_30%,transparent)]",
  bad: "bg-[var(--bad-bg)] text-bad border-[color-mix(in_srgb,var(--bad)_30%,transparent)]",
  muted: "bg-surface-2 text-text-2 border-border",
};

export function Badge({
  tone = "neutral",
  className,
  children,
  title,
}: {
  tone?: Tone;
  className?: string;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
