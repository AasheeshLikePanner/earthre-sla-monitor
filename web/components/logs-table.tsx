"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useNav } from "./nav-provider";
import { Badge } from "./ui/badge";
import { Tip } from "./tip";
import { flagExplanation, flagLabel } from "@/lib/flags";
import {
  fmtLatency,
  fmtLocal,
  fmtLogTime,
} from "@/lib/format";
import type { LogRow } from "@/lib/types";

function StatusCell({ row }: { row: LogRow }) {
  if (row.status_code !== null) {
    const tone =
      row.status_code >= 500
        ? "bad"
        : row.status_code >= 400
          ? "warn"
          : "neutral";
    return <Badge tone={tone}>{row.status_code}</Badge>;
  }
  if (row.raw_status.trim() === "") {
    return (
      <span title="No response (timeout or empty status)" className="text-text-3">
        —
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="line-through decoration-text-3 text-text-3">
        {row.raw_status}
      </span>
      <Badge tone="muted">invalid</Badge>
    </span>
  );
}

function latencyReason(row: LogRow): string {
  if (row.flags.includes("latency_negative")) {
    return `negative value ${row.raw_latency} dropped`;
  }
  if (row.flags.includes("latency_unit_unknown")) {
    return `unknown unit "${row.raw_unit}"`;
  }
  if (row.flags.includes("latency_unparseable")) {
    return `not a number: "${row.raw_latency}"`;
  }
  if (row.flags.includes("latency_missing")) return "missing latency";
  return "no latency";
}

function notesFor(row: LogRow): string[] {
  const notes: string[] = [];
  if (row.disposition === "duplicate" && row.duplicate_of) {
    notes.push(`Duplicate of line ${row.duplicate_of}`);
  }
  for (const f of row.flags) notes.push(flagLabel(f));
  return notes;
}

export function LogsTable({
  rows,
  uploadId,
  emptyMessage,
  sort,
}: {
  rows: LogRow[];
  uploadId: string;
  emptyMessage: string;
  sort: "asc" | "desc";
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const { pending } = useNav();
  const scroller = useRef<HTMLDivElement>(null);
  // a new page of rows starts at its first row (the page itself stays put)
  const firstId = rows[0]?.id;
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [firstId]);

  if (rows.length === 0) {
    return (
      <div className="logs-body flex flex-col items-center justify-center px-4 text-center">
        <p className="text-[13px] text-text-2">{emptyMessage}</p>
        <Link
          href={`/uploads/${uploadId}`}
          className="mt-3 inline-block text-[13px] text-text-1 underline decoration-border-strong underline-offset-2"
        >
          Clear filters
        </Link>
      </div>
    );
  }

  return (
    <div
      ref={scroller}
      className={`logs-body overflow-auto overscroll-contain transition-opacity duration-150 delay-150 ${
        pending ? "opacity-60" : "opacity-100"
      }`}
    >
      <table className="logs-table text-[13px]">
        <caption className="sr-only">
          Check records for this upload. Select a row to see raw values and the
          full flag list.
        </caption>
        <colgroup>
          <col style={{ width: "190px" }} />
          <col style={{ width: "190px" }} />
          <col style={{ width: "100px" }} />
          <col style={{ width: "110px" }} />
          <col style={{ width: "120px" }} />
          <col style={{ width: "110px" }} />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th
              scope="col"
              aria-sort={sort === "asc" ? "ascending" : "descending"}
            >
              Time (UTC)
            </th>
            <th scope="col">Service</th>
            <th scope="col">Status</th>
            <th scope="col" className="text-right">Latency</th>
            <th scope="col">Agent</th>
            <th scope="col">Region</th>
            <th scope="col">Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const open = openId === row.id;
            const notes = notesFor(row);
            const dim = row.disposition !== "counted";
            return (
              <FragmentRow
                key={row.id}
                row={row}
                open={open}
                notes={notes}
                dim={dim}
                onToggle={() => setOpenId(open ? null : row.id)}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FragmentRow({
  row,
  open,
  notes,
  dim,
  onToggle,
}: {
  row: LogRow;
  open: boolean;
  notes: string[];
  dim: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className={`row-btn ${open ? "expanded" : ""} ${dim ? "opacity-60" : ""}`}
      >
        <td className="align-top">
          <div className="num flex items-center gap-1.5 font-mono text-[12px]">
            {row.slot_ts ? (
              <Tip content={`${fmtLocal(row.slot_ts)} (your local time)`}>
                <span className="cursor-default">
                  {fmtLogTime(row.slot_ts)}
                </span>
              </Tip>
            ) : (
              <span>—</span>
            )}
            <ChevronDown
              aria-hidden
              className={`size-3 text-text-3 transition-transform duration-150 ${
                open ? "rotate-180" : ""
              }`}
            />
          </div>
          {dim ? (
            <div className="mt-0.5 text-[12px] text-text-3">{row.disposition}</div>
          ) : null}
        </td>
        <td className="min-w-0">
          <div className="truncate" title={row.service_name ?? ""}>
            {row.service_name ?? "—"}
          </div>
          <div
            className="truncate font-mono text-[12px] text-text-3"
            title={row.service_id ?? ""}
          >
            {row.service_id ?? "—"}
          </div>
        </td>
        <td>
          <StatusCell row={row} />
        </td>
        <td className="num text-right">
          {row.latency_ms !== null ? (
            <span className="inline-flex items-center justify-end gap-1.5">
              <span>{fmtLatency(row.latency_ms)}</span>
              {row.flags.includes("latency_seconds_converted") ? (
                <span
                  className="rounded-[3px] border border-border px-1 text-[12px] leading-4 text-text-3"
                  title="Seconds converted to milliseconds"
                >
                  s→ms
                </span>
              ) : null}
            </span>
          ) : (
            <Tip content={latencyReason(row)}>
              <span className="cursor-default text-text-3">—</span>
            </Tip>
          )}
        </td>
        <td className="min-w-0">
          <div className="truncate" title={row.agent ?? ""}>
            {row.agent ?? "—"}
          </div>
        </td>
        <td className="min-w-0">
          <div className="truncate" title={row.region ?? ""}>
            {row.region ?? "—"}
          </div>
        </td>
        <td>
          <div className="flex flex-wrap items-center gap-1">
            {notes.slice(0, 2).map((n, i) => (
              <Badge key={`${n}-${i}`} tone="muted" className="max-w-full truncate">
                {n}
              </Badge>
            ))}
            {notes.length > 2 ? (
              <Badge tone="muted">+{notes.length - 2}</Badge>
            ) : null}
          </div>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={7} className="bg-surface-2/50">
            <div className="grid gap-x-6 gap-y-2 py-2 sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="Line" value={String(row.line)} mono />
              <Detail label="Disposition" value={row.disposition} />
              <Detail
                label="Duplicate of"
                value={row.duplicate_of ? String(row.duplicate_of) : "—"}
                mono
              />
              <Detail label="Raw timestamp" value={row.raw_timestamp} mono />
              <Detail label="Raw status" value={row.raw_status || "(empty)"} mono />
              <Detail label="Raw latency" value={row.raw_latency || "(empty)"} mono />
              <Detail label="Raw unit" value={row.raw_unit || "(empty)"} mono />
              <Detail
                label="Slot (UTC)"
                value={row.slot_ts ? `${fmtLogTime(row.slot_ts)} UTC` : "—"}
                mono
              />
              <Detail label="Service id" value={row.service_id ?? "—"} mono />
              <Detail label="Service name" value={row.service_name ?? "—"} />
              <Detail label="Agent" value={row.agent ?? "—"} />
              <Detail label="Region" value={row.region ?? "—"} />
            </div>
            {row.flags.length > 0 ? (
              <div className="mt-2 border-t border-border pt-2">
                <div className="text-[12px] text-text-2">Flags</div>
                <ul className="mt-1 space-y-1">
                  {row.flags.map((f) => (
                    <li key={f} className="text-[12px] text-text-2">
                      <span className="text-text-1">{flagLabel(f)}</span>{" "}
                      <span className="text-text-3">— {flagExplanation(f)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="mt-2 text-[12px] text-text-3">
              Time shown as{" "}
              {row.slot_ts ? `${fmtLogTime(row.slot_ts)} UTC` : "—"}; local time
              only appears in the hover tooltip.
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function Detail({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] text-text-3">{label}</div>
      <div
        className={`break-words text-[12px] text-text-1 ${mono ? "font-mono" : ""}`}
      >
        {value}
      </div>
    </div>
  );
}
