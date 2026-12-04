/**
 * Stands in for `msw/browser` when Next.js compiles for the server.
 *
 * MSW's browser module declares no Node.js version (`"node": null` in its
 * package exports), so the development server could not even compile the
 * mocking gate for server rendering, and `npm run dev` failed with "Can't
 * resolve 'msw/browser'". The gate only imports it in the browser (inside
 * useEffect), so on the server this file is never executed.
 * Wired in next.config.ts (turbopack.resolveAlias, `browser` condition).
 */
export function setupWorker(): never {
  throw new Error("msw/browser is only available in the browser.");
}
