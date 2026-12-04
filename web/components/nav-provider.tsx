"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useTransition,
  type ReactNode,
} from "react";

interface NavState {
  pending: boolean;
  navigate: (url: string, opts?: { scroll?: boolean }) => void;
}

const NavContext = createContext<NavState>({
  pending: false,
  navigate: () => {},
});

export function NavProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const navigate = useCallback(
    (url: string, opts?: { scroll?: boolean }) => {
      startTransition(() => router.push(url, { scroll: opts?.scroll ?? true }));
    },
    [router],
  );
  return (
    <NavContext.Provider value={{ pending, navigate }}>
      <div data-pending={pending ? "true" : "false"} className="nav-root">
        {children}
      </div>
    </NavContext.Provider>
  );
}

export function useNav(): NavState {
  return useContext(NavContext);
}
