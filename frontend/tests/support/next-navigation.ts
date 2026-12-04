import { vi } from "vitest";

/**
 * A controllable stand-in for next/navigation in jsdom tests (the real hooks
 * need the Next.js router). Tests set the current address with
 * `setNavigation()` and read pushed addresses from `navigation.push`.
 */
export const navigation = {
  pathname: "/",
  search: "",
  push: vi.fn<(href: string) => void>(),
  replace: vi.fn<(href: string) => void>(),
};

export function setNavigation(pathname: string, search = ""): void {
  navigation.pathname = pathname;
  navigation.search = search;
}

export function resetNavigation(): void {
  setNavigation("/");
  navigation.push.mockReset();
  navigation.replace.mockReset();
}

export const nextNavigationMock = {
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({
    push: navigation.push,
    replace: navigation.replace,
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  redirect: vi.fn(),
  notFound: vi.fn(),
};
