"use client";

import { useRouter } from "next/navigation";
import { SelectBox } from "./select-box";

export function UploadSwitcher({
  uploads,
  currentId,
}: {
  uploads: { id: string; filename: string }[];
  currentId: string;
}) {
  const router = useRouter();
  return (
    <SelectBox
      label="Switch upload"
      value={currentId}
      onValueChange={(id) => router.push(`/uploads/${id}`)}
      options={uploads.map((u) => ({ value: u.id, label: u.filename }))}
      className="h-11 w-full min-w-0 sm:h-8 sm:max-w-[240px]"
    />
  );
}
