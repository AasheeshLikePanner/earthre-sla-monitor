"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Rewrites a shared/invalid URL to its canonical form after mount. Invalid
 * params are already normalized on the server, so this only cleans the address
 * bar: native replaceState (synced by the App Router) avoids a second fetch.
 */
export function UrlNormalizer({ canonical }: { canonical: string }) {
  const pathname = usePathname();

  useEffect(() => {
    const current = window.location.search.replace(/^\?/, "");
    if (current === canonical) return;
    const next = `${canonical ? `${pathname}?${canonical}` : pathname}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", next);
  }, [canonical, pathname]);

  return null;
}
