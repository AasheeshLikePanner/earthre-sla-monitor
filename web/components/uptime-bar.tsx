"use client";

import { useNav } from "./nav-provider";
import { Tip } from "./ui/tooltip";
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
  if (b.availability >= 99.9) return "ok";
  if (b.availability >= 99) return "warn";
  return "bad";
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
    return <span className="text-[11px] text-text-3">No data in range</span>;
  }

  const weekly = buckets[0]?.weekly ?? false;
  const bucketText = (b: Bucket) => b.availability === null
    ? `${b.label}: no scored checks`
    : `${b.label}: ${fmtPct(b.availability, 1)} available, ${fmtDuration(b.downtime)} down, ${plural(b.incidents, "incident")}`;
  const bucketUrl = (b: Bucket) => b.weekly
    ? `/uploads/${uploadId}?mode=range&from=${b.first}&to=${b.last}&service=${encodeURIComponent(serviceId)}#logs`
    : `/uploads/${uploadId}?mode=day&from=${b.first}&service=${encodeURIComponent(serviceId)}#logs`;

  return (
    <div className="min-w-0">
      <div
        className="up-desktop h-7 items-stretch gap-[2px]"
        role="group"
        aria-label={`Uptime by ${weekly ? "week" : "day"}`}
      >
        {buckets.map((b) => {
          const tone = toneOf(b);
          const text = bucketText(b);
          return (
            <Tip key={b.first} content={text}>
              <button
                type="button"
                onClick={() => navigate(bucketUrl(b))}
                aria-label={text}
                className={`min-w-[2px] flex-1 rounded-[2px] ${toneClass[tone]} transition-[filter] duration-150 hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus`}
              />
            </Tip>
          );
        })}
      </div>
      <div className="up-mobile">
        <div className="flex h-5 gap-[2px]" aria-hidden="true">
          {buckets.map((b) => (
            <span key={b.first} className={`min-w-[2px] flex-1 rounded-[2px] ${toneClass[toneOf(b)]}`} />
          ))}
        </div>
        <select
          aria-label={`View ${serviceId} logs by ${weekly ? "week" : "day"}`}
          defaultValue=""
          onChange={(event) => {
            const bucket = buckets.find((b) => b.first === event.target.value);
            if (bucket) navigate(bucketUrl(bucket));
            event.currentTarget.value = "";
          }}
          className="mt-2 h-11 w-full rounded-[var(--radius-sm)] border border-border-strong bg-surface-2 px-3 text-text-1"
        >
          <option value="">View logs by {weekly ? "week" : "day"}…</option>
          {buckets.map((b) => <option key={b.first} value={b.first}>{bucketText(b)}</option>)}
        </select>
      </div>
      {weekly ? (
        <div className="mt-1 text-[10px] text-text-3">
          one segment per week
        </div>
      ) : null}
    </div>
  );
}
