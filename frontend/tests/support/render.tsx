import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, type RenderOptions } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";

/** Renders with a fresh TanStack Query client (no retries, no shared cache between tests). */
export function renderWithQuery(ui: ReactElement, options?: RenderOptions) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, ...render(ui, { wrapper: Wrapper, ...options }) };
}

/** Gives the page a CSRF cookie, as Django's `csrftoken` cookie would (jsdom ignores mocked Set-Cookie headers). */
export function setCsrfCookie(): void {
  document.cookie = "csrftoken=test-csrf-token; path=/";
}
