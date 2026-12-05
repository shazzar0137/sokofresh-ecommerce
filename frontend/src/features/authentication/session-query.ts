"use client";

import { useQuery } from "@tanstack/react-query";

/**
 * The sign-in state, read with TanStack Query (cache key ["session"]).
 * The query loads the allauth client only when it runs, so pages that never
 * ask about the session do not carry that code (JS budget, KI-018).
 */
export const SESSION_QUERY_KEY = ["session"] as const;

export function useSession({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: async () => (await import("./allauth")).getSession(),
    enabled,
    staleTime: 60_000,
  });
}
