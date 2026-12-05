"use client";

import { useNav } from "./nav-provider";
import { cn } from "@/lib/cn";
import { fmtInt } from "@/lib/format";
import type { DashboardParams } from "@/lib/params";

export function Pagination({
  uploadId,
  params,
  page,
  pageCount,
  count,
}: {
  uploadId: string;
  params: DashboardParams;
  page: number;
  pageCount: number;
  count: number;
}) {
  function href(p: number): string {
    const q = new URLSearchParams();
    if (params.mode === "day") q.set("mode", "day");
    q.set("from", params.from);
    if (params.mode === "range") q.set("to", params.to);
    if (params.service) q.set("service", params.service);
    if (params.outcome !== "all") q.set("outcome", params.outcome);
    if (params.flag) q.set("flag", params.flag);
    if (params.issues) q.set("issues", "1");
    if (params.disposition) q.set("disposition", params.disposition);
    if (params.view !== "counted") q.set("view", params.view);
    if (params.sort !== "asc") q.set("sort", params.sort);
    if (p > 1) q.set("page", String(p));
    return `/uploads/${uploadId}?${q.toString()}`;
  }

  const start = count === 0 ? 0 : (page - 1) * 50 + 1;
  const end = Math.min(page * 50, count);

  const { navigate } = useNav();
  const go = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // keep open-in-new-tab
    e.preventDefault();
    navigate(url, { scroll: false });
  };

  const linkClass =
    "inline-flex h-11 sm:h-8 items-center rounded-[var(--radius-sm)] border border-border-strong bg-surface-2 px-3 text-[12px] text-text-1 transition-colors hover:bg-surface-3";
  const disabledClass =
    "inline-flex h-11 sm:h-8 items-center rounded-[var(--radius-sm)] border border-border px-3 text-[12px] text-text-3 opacity-50";

  return (
    <div className="flex flex-nowrap items-center justify-between gap-3 border-t border-border px-4 py-3">
      <span aria-live="polite" className="num min-w-0 truncate text-[12px] text-text-2">
        {count === 0
          ? "No rows"
          : `Showing ${fmtInt(start)}–${fmtInt(end)} of ${fmtInt(count)}`}
      </span>
      <div className="flex shrink-0 items-center gap-2">
        {page > 1 ? (
          <a href={href(page - 1)} onClick={(e) => go(e, href(page - 1))} className={linkClass}>
            ‹ Prev
          </a>
        ) : (
          <span className={disabledClass} aria-disabled="true">
            ‹ Prev
          </span>
        )}
        <span className="num px-1 text-[12px] text-text-2">
          Page {page} of {pageCount}
        </span>
        {page < pageCount ? (
          <a href={href(page + 1)} onClick={(e) => go(e, href(page + 1))} className={cn(linkClass)}>
            Next ›
          </a>
        ) : (
          <span className={disabledClass} aria-disabled="true">
            Next ›
          </span>
        )}
      </div>
    </div>
  );
}
