import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { createStaleWhileRevalidateHandler } = require("../../src/config/stale-while-revalidate-cache-handler.cjs") as {
  createStaleWhileRevalidateHandler: (maxBytes?: number, now?: () => number) => {
    get: (key: string, softTags: string[]) => Promise<{ revalidate: number; expire: number; value: ReadableStream<Uint8Array> } | undefined>;
    set: (key: string, entry: Promise<unknown>) => Promise<void>;
  };
};

const encoder = new TextEncoder();

function entry(timestamp: number, revalidate: number, expire: number) {
  return {
    value: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("cached"));
        controller.close();
      },
    }),
    tags: [],
    stale: 30,
    timestamp,
    expire,
    revalidate,
  };
}

async function text(stream: ReadableStream<Uint8Array>) {
  return new Response(stream).text();
}

/** Stale-while-revalidate wrapper around Next.js's built-in handler (PERF-1, D-073). */
describe("stale-while-revalidate cache handler", () => {
  // The built-in handler reads the real clock, so entries are stored "already aged".
  const realNow = () => performance.timeOrigin + performance.now();

  it("fresh: served as is with its real revalidate time", async () => {
    const handler = createStaleWhileRevalidateHandler();
    await handler.set("k", Promise.resolve(entry(realNow() - 10_000, 30, 300)));
    const got = await handler.get("k", []);
    expect(got?.revalidate).toBe(30);
    expect(got).not.toHaveProperty("sokofreshRevalidate");
    expect(await text(got!.value)).toBe("cached");
  });

  it("past revalidate, within expire: still served, marked for a background refresh (-1)", async () => {
    const handler = createStaleWhileRevalidateHandler();
    await handler.set("k", Promise.resolve(entry(realNow() - 35_000, 30, 300)));
    const first = await handler.get("k", []);
    expect(first?.revalidate).toBe(-1);
    expect(await text(first!.value)).toBe("cached");
    expect(await text((await handler.get("k", []))!.value)).toBe("cached"); // a new stream on every hit
  });

  it("past expire: gone (the built-in handler would have dropped it already at revalidate)", async () => {
    const handler = createStaleWhileRevalidateHandler();
    await handler.set("k", Promise.resolve(entry(realNow() - 301_000, 30, 300)));
    expect(await handler.get("k", [])).toBeUndefined();
  });

  it("keeps failures short-lived: a 1 s entry is gone after 1 s (catalogue failures, F-9)", async () => {
    const handler = createStaleWhileRevalidateHandler();
    await handler.set("fail", Promise.resolve(entry(realNow() - 1_500, 1, 1)));
    expect(await handler.get("fail", [])).toBeUndefined();
  });

  it("does not store dynamic (expire 0) entries, like the built-in handler", async () => {
    const handler = createStaleWhileRevalidateHandler(1024 * 1024, () => 0);
    await handler.set("dyn", Promise.resolve(entry(0, 0, 0)));
    expect(await handler.get("dyn", [])).toBeUndefined();
  });
});
