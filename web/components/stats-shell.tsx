"use client";

import * as Collapsible from "@radix-ui/react-collapsible";
import { ChevronDown } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";

const subscribe = () => () => {};
function storedOpen() {
  try {
    return window.localStorage.getItem("stats-collapsed") !== "1";
  } catch {
    return true;
  }
}

export function StatsShell({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  const savedOpen = useSyncExternalStore(subscribe, storedOpen, () => true);
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? savedOpen;

  function onOpenChange(next: boolean) {
    setChoice(next);
    try {
      window.localStorage.setItem("stats-collapsed", next ? "0" : "1");
    } catch {
      // The control still works when storage is unavailable.
    }
  }

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={onOpenChange}
      data-instant={choice === null ? "true" : undefined}
      className="min-w-0"
    >
      <Collapsible.Trigger asChild>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="stats-content"
          className="group flex min-h-11 w-full items-center gap-2 text-left"
        >
          <span className="text-[15px] font-semibold tracking-[-0.02em]">
            Summary
          </span>
          <ChevronDown aria-hidden className={`size-4 shrink-0 text-text-3 transition-transform duration-200 ease-[var(--ease-out)] ${open ? "rotate-180" : ""}`} />
          <span className={`ml-auto min-w-0 truncate text-[12px] text-text-3 ${open ? "hidden" : "inline"}`}>
            {summary}
          </span>
        </button>
      </Collapsible.Trigger>
      <Collapsible.Content id="stats-content" className="collapsible-content">
        <div data-dim className="space-y-8 pb-1 pt-2">{children}</div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
