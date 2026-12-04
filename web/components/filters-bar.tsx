"use client";

import Link from "next/link";
import { useNav } from "./nav-provider";
import { SelectBox } from "./ui/select";
import type { DashboardParams } from "@/lib/params";
import type { ServiceSummary } from "@/lib/types";

export function FiltersBar({
  uploadId,
  params,
  services,
  minDate,
  maxDate,
  isDefault,
}: {
  uploadId: string;
  params: DashboardParams;
  services: ServiceSummary[];
  minDate: string;
  maxDate: string;
  isDefault: boolean;
}) {
  const { navigate, pending } = useNav();

  function go(over: Record<string, string | undefined>) {
    const mode = over.mode ?? params.mode;
    const from = over.from ?? params.from;
    const to = over.to ?? params.to;
    const service = over.service ?? params.service ?? "all";
    const outcome = over.outcome ?? params.outcome;
    const flag = over.flag ?? params.flag ?? "";
    const issues = over.issues ?? (params.issues ? "1" : "");
    const view = over.view ?? params.view;
    const sort = over.sort ?? params.sort;

    const q = new URLSearchParams();
    if (mode === "day") q.set("mode", "day");
    q.set("from", from);
    if (mode === "range") q.set("to", to);
    if (service !== "all") q.set("service", service);
    if (outcome !== "all") q.set("outcome", outcome);
    if (flag) q.set("flag", flag);
    if (issues) q.set("issues", "1");
    if (params.disposition) q.set("disposition", params.disposition);
    if (view !== "counted") q.set("view", view);
    if (sort !== "asc") q.set("sort", sort);
    navigate(`/uploads/${uploadId}?${q.toString()}`);
  }

  const dateClass =
    "h-11 sm:h-9 rounded-[var(--radius-sm)] border border-border-strong bg-surface-2 px-2.5 text-[13px] text-text-1 [color-scheme:dark]";

  return (
    <div className="relative z-30 border-b border-border bg-bg/95 backdrop-blur-xl sm:sticky sm:top-0">
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-end gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-text-2">Mode</span>
          <div
            role="group"
            aria-label="Date mode"
            className="flex h-12 sm:h-9 items-center rounded-[var(--radius-sm)] border border-border-strong bg-surface-2 p-0.5"
          >
            <button
              type="button"
              aria-pressed={params.mode === "day"}
              onClick={() => go({ mode: "day", to: params.from })}
              className={`h-11 sm:h-8 rounded-[5px] px-3 text-[13px] transition-colors ${
                params.mode === "day"
                  ? "bg-surface-3 text-text-1"
                  : "text-text-2 hover:text-text-1"
              }`}
            >
              Day
            </button>
            <button
              type="button"
              aria-pressed={params.mode === "range"}
              onClick={() => go({ mode: "range" })}
              className={`h-11 sm:h-8 rounded-[5px] px-3 text-[13px] transition-colors ${
                params.mode === "range"
                  ? "bg-surface-3 text-text-1"
                  : "text-text-2 hover:text-text-1"
              }`}
            >
              Range
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="from-date" className="text-[11px] text-text-2">
            From
          </label>
          <input
            id="from-date"
            type="date"
            value={params.from}
            min={minDate}
            max={maxDate}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              go(
                params.mode === "day"
                  ? { from: v, to: v }
                  : { from: v },
              );
            }}
            className={dateClass}
          />
        </div>

        {params.mode === "range" ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="to-date" className="text-[11px] text-text-2">
              To
            </label>
            <input
              id="to-date"
              type="date"
              value={params.to}
              min={minDate}
              max={maxDate}
              onChange={(e) => {
                const v = e.target.value;
                if (v) go({ to: v });
              }}
              className={dateClass}
            />
          </div>
        ) : null}

        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[11px] text-text-2">Service</span>
          <SelectBox
            label="Service"
            value={params.service ?? "all"}
            onValueChange={(v) => go({ service: v })}
            options={[
              { value: "all", label: "All services" },
              ...services.map((s) => ({ value: s.id, label: s.name })),
            ]}
            className="h-11 sm:h-9 max-w-[220px]"
          />
        </div>

        <div className="ml-auto flex items-center gap-3 pb-2">
          <span className="text-[11px] text-text-3">times in UTC</span>
          {!isDefault ? (
            <Link
              href={`/uploads/${uploadId}`}
              className="text-[12px] text-text-2 underline decoration-border-strong underline-offset-2 hover:text-text-1"
            >
              Reset
            </Link>
          ) : null}
          <span
            aria-live="polite"
            className={`text-[11px] text-text-3 transition-opacity duration-150 ${
              pending ? "opacity-100" : "opacity-0"
            }`}
          >
            Updating…
          </span>
        </div>
      </div>
    </div>
  );
}
