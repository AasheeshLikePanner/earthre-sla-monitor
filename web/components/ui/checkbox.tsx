"use client";

import * as Checkbox from "@radix-ui/react-checkbox";
import { Check } from "lucide-react";

export function CheckboxBox({
  checked,
  onCheckedChange,
  label,
  id,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  id?: string;
}) {
  return (
    <label
      htmlFor={id}
      className="inline-flex min-h-11 sm:min-h-0 cursor-pointer items-center gap-2 text-[13px] text-text-2"
    >
      <Checkbox.Root
        id={id}
        checked={checked}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-border-strong bg-surface-2 data-[state=checked]:border-text-1 data-[state=checked]:bg-text-1"
      >
        <Checkbox.Indicator>
          <Check className="size-3 text-[#161616]" strokeWidth={3} aria-hidden />
        </Checkbox.Indicator>
      </Checkbox.Root>
      {label}
    </label>
  );
}
