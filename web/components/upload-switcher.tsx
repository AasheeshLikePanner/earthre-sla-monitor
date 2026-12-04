"use client";

import { useRouter } from "next/navigation";

export function UploadSwitcher({
  uploads,
  currentId,
}: {
  uploads: { id: string; filename: string }[];
  currentId: string;
}) {
  const router = useRouter();
  return (
    <label className="flex min-w-0 flex-1 items-center gap-2">
      <span className="sr-only">Switch upload</span>
      <select
        value={currentId}
        onChange={(e) => router.push(`/uploads/${e.target.value}`)}
        className="h-11 w-full min-w-0 truncate rounded-[var(--radius-sm)] border border-border-strong bg-surface-2 px-2.5 text-[13px] text-text-1 sm:h-8 sm:max-w-[220px]"
      >
        {uploads.map((u) => (
          <option key={u.id} value={u.id}>
            {u.filename}
          </option>
        ))}
      </select>
    </label>
  );
}
