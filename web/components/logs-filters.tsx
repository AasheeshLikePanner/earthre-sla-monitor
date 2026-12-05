"use client";

import { useNav } from "./nav-provider";
import { CheckboxBox } from "./checkbox-box";
import { SelectBox } from "./select-box";
import { fmtInt } from "@/lib/format";
import type { DashboardParams } from "@/lib/params";

export function LogsFilters({
  uploadId,
  params,
  count,
}: {
  uploadId: string;
  params: DashboardParams;
  count: number;
}) {
  const { navigate, pending } = useNav();

  function go(over: Record<string, string | undefined>) {
    const q = new URLSearchParams();
    if (params.mode === "day") q.set("mode", "day");
    q.set("from", params.from);
    if (params.mode === "range") q.set("to", params.to);
    if (params.service) q.set("service", params.service);
    const outcome = over.outcome ?? params.outcome;
    let view = over.view ?? params.view;
    if (!("view" in over)) {
      // "Invalid status" rows are excluded, so they need the all-rows view.
      if (outcome === "invalid") view = "all";
      else if (params.outcome === "invalid" && view === "all") view = "counted";
    }
    const flag = over.flag ?? params.flag ?? "";
    const issues = over.issues ?? (params.issues ? "1" : "");
    const disposition = over.disposition ?? params.disposition ?? "";
    if (outcome !== "all") q.set("outcome", outcome);
    if (view !== "counted") q.set("view", view);
    if (flag) q.set("flag", flag);
    if (issues) q.set("issues", "1");
    if (disposition) q.set("disposition", disposition);
    if (params.sort !== "asc") q.set("sort", params.sort);
    navigate(`/uploads/${uploadId}?${q.toString()}`, { scroll: false });
  }

  return (
    <div className="flex flex-nowrap items-center gap-x-4 overflow-x-auto whitespace-nowrap border-b border-border px-4 py-3 [scrollbar-width:none] [&>*]:shrink-0">
      <div className="flex items-center gap-2">
        <span className="text-[12px] text-text-2">View</span>
        <div
          role="group"
          aria-label="Rows to show"
          className="flex h-12 sm:h-8 items-center rounded-[var(--radius-sm)] border border-border-strong bg-surface-2 p-0.5"
        >
          <button
            type="button"
            aria-pressed={params.view === "counted"}
            onClick={() => go({ view: "counted", disposition: "", outcome: params.outcome === "invalid" ? "all" : params.outcome })}
            className={`h-11 sm:h-7 rounded-[5px] px-2.5 text-[12px] ${
              params.view === "counted"
                ? "bg-surface-3 text-text-1"
                : "text-text-2 hover:text-text-1"
            }`}
          >
            Counted
          </button>
          <button
            type="button"
            aria-pressed={params.view === "all"}
            onClick={() => go({ view: "all" })}
            className={`h-11 sm:h-7 rounded-[5px] px-2.5 text-[12px] ${
              params.view === "all"
                ? "bg-surface-3 text-text-1"
                : "text-text-2 hover:text-text-1"
            }`}
          >
            All rows
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="text-[12px] text-text-2">Outcome</span>
        <SelectBox
          label="Outcome"
          value={params.outcome}
          onValueChange={(v) => go({ outcome: v })}
          options={[
            { value: "all", label: "All outcomes" },
            { value: "up", label: "OK" },
            { value: "down", label: "Error" },
            { value: "slow", label: "Slow" },
            { value: "invalid", label: "Invalid status" },
          ]}
          className="h-11 sm:h-8"
        />
      </div>

      <CheckboxBox
        id="issues-only"
        checked={params.issues}
        onCheckedChange={(v) => go({ issues: v ? "1" : "" })}
        label="Only rows with issues"
      />

      {params.flag ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 text-[12px] text-text-2">
          flag: {params.flag}
          <button
            type="button"
            onClick={() => go({ flag: "" })}
            className="ml-1 text-text-3 hover:text-text-1"
            aria-label="Clear flag filter"
          >
            ×
          </button>
        </span>
      ) : null}

      {params.disposition ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 text-[12px] text-text-2">
          {params.disposition} rows
          <button type="button" onClick={() => go({ disposition: "" })} aria-label="Clear disposition filter" className="ml-1 text-text-3 hover:text-text-1">×</button>
        </span>
      ) : null}

      <span
        aria-live="polite"
        className="num ml-auto text-[12px] text-text-2"
      >
        {pending ? "Updating…" : `${fmtInt(count)} rows`}
      </span>
    </div>
  );
}
