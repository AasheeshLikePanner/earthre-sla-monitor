export function StatsSkeleton() {
  return (
    <div
      aria-hidden
      className="rounded-[var(--radius-md)] border border-border bg-surface-1"
    >
      <div className="flex h-[44px] items-center gap-3 border-b border-border px-4">
        <div className="size-4 rounded bg-surface-3" />
        <div className="h-3 w-16 rounded bg-surface-2" />
        <div className="ml-auto h-3 w-44 rounded bg-surface-2" />
      </div>
      <div className="space-y-6 p-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-[72px] rounded-[var(--radius-md)] border border-border bg-surface-2/50"
            />
          ))}
        </div>
        <div>
          <div className="mb-2 h-3 w-28 rounded bg-surface-2" />
          <div className="divide-y divide-border overflow-hidden rounded-[var(--radius-sm)] border border-border">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-[44px] bg-surface-2/30" />
            ))}
          </div>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="h-[190px] rounded-[var(--radius-md)] border border-border bg-surface-2/30" />
          <div className="h-[190px] rounded-[var(--radius-md)] border border-border bg-surface-2/30" />
        </div>
      </div>
    </div>
  );
}

export function LogsSkeleton() {
  return (
    <div
      aria-hidden
      className="overflow-hidden rounded-[var(--radius-md)] border border-border bg-surface-1"
    >
      <div className="flex h-[48px] items-center justify-between border-b border-border px-4">
        <div className="h-3 w-10 rounded bg-surface-2" />
        <div className="h-3 w-48 rounded bg-surface-2" />
      </div>
      <div className="h-[73px] border-b border-border sm:h-[61px]" />
      <div className="logs-body divide-y divide-border overflow-hidden">
        {Array.from({ length: 16 }).map((_, i) => (
          <div key={i} className="h-[44px] bg-surface-2/20" />
        ))}
      </div>
      <div className="h-[69px] border-t border-border sm:h-[57px]" />
    </div>
  );
}
