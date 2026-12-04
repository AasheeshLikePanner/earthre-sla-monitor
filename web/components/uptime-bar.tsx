"use client";

import { useNav } from "./nav-provider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fmtDay, fmtDuration, fmtPct, plural } from "@/lib/format";
import type { DayStat } from "@/lib/types";

interface Bucket {
  first: string;
  last: string;
  label: string;
  availability: number | null;
  downtime: number;
  incidents: number;
  present: number;
  weekly: boolean;
}

const toneClass: Record<string, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  bad: "bg-bad",
  nodata: "bg-nodata",
};

function toneOf(b: Bucket): keyof typeof toneClass {
  if (b.present === 0 || b.availability === null) return "nodata";
  // red is reserved for an actual incident; lost slots without one are amber
  if (b.incidents > 0) return "bad";
  if (b.availability < 99.9) return "warn";
  return "ok";
}

function toBuckets(days: DayStat[]): Bucket[] {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  if (sorted.length === 0) return [];

  const weekly = sorted.length > 45;
  const size = weekly ? 7 : 1;
  const out: Bucket[] = [];

  for (let i = 0; i < sorted.length; i += size) {
    const chunk = sorted.slice(i, i + size);
    const up = chunk.reduce((a, d) => a + d.up, 0);
    const degraded = chunk.reduce((a, d) => a + d.degraded, 0);
    const down = chunk.reduce((a, d) => a + d.down, 0);
    const present = chunk.reduce((a, d) => a + d.present, 0);
    const scored = up + degraded + down;
    const first = chunk[0].day;
    const last = chunk[chunk.length - 1].day;
    out.push({
      first,
      last,
      label: weekly
        ? first === last
          ? fmtDay(`${first}T00:00:00Z`)
          : `${fmtDay(`${first}T00:00:00Z`)}–${fmtDay(`${last}T00:00:00Z`)}`
        : fmtDay(`${first}T00:00:00Z`),
      availability: scored > 0 ? (100 * (up + degraded)) / scored : null,
      downtime: down * 15,
      incidents: chunk.reduce((a, d) => a + d.incident_count, 0),
      present,
      weekly,
    });
  }
  return out;
}

export function UptimeBar({
  uploadId,
  serviceId,
  days,
}: {
  uploadId: string;
  serviceId: string;
  days: DayStat[];
}) {
  const { navigate } = useNav();
  const buckets = toBuckets(days);
  if (buckets.length === 0) {
    return <span className="text-[12px] text-text-3">No data in range</span>;
  }

  const weekly = buckets[0]?.weekly ?? false;
  const bucketText = (b: Bucket) => b.availability === null
    ? `${b.label}: no scored checks`
    : `${b.label}: ${fmtPct(b.availability, 1)} available, ${fmtDuration(b.downtime)} down, ${plural(b.incidents, "incident")}`;
  const bucketUrl = (b: Bucket) => b.weekly
    ? `/uploads/${uploadId}?mode=range&from=${b.first}&to=${b.last}&service=${encodeURIComponent(serviceId)}`
    : `/uploads/${uploadId}?mode=day&from=${b.first}&service=${encodeURIComponent(serviceId)}`;

  return (
    <div className="min-w-0">
      <div
        className={`flex h-7 items-stretch gap-[2px] ${buckets.length === 1 ? "max-w-[88px]" : ""}`}
        role="group"
        aria-label={`Uptime by ${weekly ? "week" : "day"}`}
      >
        {buckets.map((b) => (
          <Tooltip key={b.first}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => navigate(bucketUrl(b), { scroll: false })}
                aria-label={bucketText(b)}
                className={`min-w-[2px] flex-1 rounded-[2px] ${toneClass[toneOf(b)]} hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus`}
              />
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={8} className="w-max max-w-none rounded-md px-3 py-1.5 text-[12px] leading-4">
              <div className="flex items-center gap-2.5 whitespace-nowrap">
                <span className="font-medium text-text-1">{b.label}</span>
                {b.availability === null ? (
                  <span className="text-text-2">no scored checks</span>
                ) : (
                  <>
                    <span className="text-text-3">·</span>
                    <span className="num text-text-1">{fmtPct(b.availability, 1)}</span>
                    <span className="text-text-3">·</span>
                    <span className="text-text-2">{fmtDuration(b.downtime)} down</span>
                    <span className="text-text-3">·</span>
                    <span className={b.incidents > 0 ? "text-bad" : "text-text-2"}>{plural(b.incidents, "incident")}</span>
                  </>
                )}
              </div>
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      {weekly ? (
        <div className="mt-1 text-[12px] text-text-3">
          one segment per week
        </div>
      ) : null}
    </div>
  );
}
