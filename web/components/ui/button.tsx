import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost";
type Size = "sm" | "md";

const variants: Record<Variant, string> = {
  primary:
    "bg-text-1 text-[#161616] hover:bg-white active:scale-[0.97] disabled:hover:bg-text-1",
  secondary:
    "bg-surface-2 border border-border-strong text-text-1 hover:bg-surface-3 active:scale-[0.97]",
  ghost:
    "text-text-2 hover:bg-surface-2 hover:text-text-1 active:scale-[0.97]",
};

const sizes: Record<Size, string> = {
  sm: "h-11 sm:h-8 px-3 text-[13px]",
  md: "h-11 sm:h-9 px-4 text-sm",
};

const base =
  "inline-flex items-center justify-center gap-2 rounded-[var(--radius-sm)] font-medium transition-transform duration-150 ease-[var(--ease-out)] disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: Size }) {
  return (
    <button
      className={cn(base, variants[variant], sizes[size], className)}
      {...props}
    />
  );
}

export function ButtonLink({
  variant = "secondary",
  size = "md",
  className,
  children,
  ...props
}: ComponentProps<typeof Link> & {
  variant?: Variant;
  size?: Size;
  children: ReactNode;
}) {
  return (
    <Link
      className={cn(base, variants[variant], sizes[size], className)}
      {...props}
    >
      {children}
    </Link>
  );
}
