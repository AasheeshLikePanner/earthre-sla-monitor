"use client";

import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const parse = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const label = (iso: string) =>
  parse(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function DatePicker({
  id,
  value,
  min,
  max,
  onChange,
}: {
  id: string;
  value: string;
  min: string;
  max: string;
  onChange: (iso: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          className="inline-flex h-11 min-w-[148px] items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-border-strong bg-surface-2 px-3 text-[13px] text-text-1 transition-colors hover:bg-surface-3 sm:h-9"
        >
          <span className="num">{label(value)}</span>
          <CalendarIcon className="size-4 text-text-3" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto border-border-strong bg-popover p-0">
        <Calendar
          mode="single"
          selected={parse(value)}
          defaultMonth={parse(value)}
          onSelect={(d) => {
            if (!d) return;
            onChange(toIso(d));
            setOpen(false);
          }}
          disabled={{ before: parse(min), after: parse(max) }}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}
