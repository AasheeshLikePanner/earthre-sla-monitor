"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Rewrites a shared/invalid URL to its canonical form after mount. Invalid
 * params are normalized on the server; this only cleans the address bar.
 */
export function UrlNormalizer({ canonical }: { canonical: string }) {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const current = window.location.search.replace(/^\?/, "");
    if (current === canonical) return;
    const next = `${canonical ? `${pathname}?${canonical}` : pathname}${window.location.hash}`;
    router.replace(next, { scroll: false });
  }, [canonical, pathname, router]);

  return null;
}
