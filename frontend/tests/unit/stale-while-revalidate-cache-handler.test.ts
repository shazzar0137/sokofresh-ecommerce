import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { createStaleWhileRevalidateHandler } = require("../../src/config/stale-while-revalidate-cache-handler.js") as {
  createStaleWhileRevalidateHandler: (maxBytes?: number, now?: () => number) => {
    get: (key: string, softTags: string[]) => Promise<{ revalidate: number; expire: number; value: ReadableStream<Uint8Array> } | undefined>;
    set: (key: string, entry: Promise<unknown>) => Promise<void>;
  };
};

const encoder = new TextEncoder();

function entry(timestamp: number, revalidate: number, expire: number, body = "cached") {
  return {
    value: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(body));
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

  function failure(timestamp: number) {
    const failed = entry(timestamp, 1, 1);
    failed.value = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("error"));
        controller.close();
      },
    });
    return failed;
  }

  it("a failed refresh keeps the last good entry while it is within its expire (integration review R-12, PERF-3)", async () => {
    let clock = realNow();
    const handler = createStaleWhileRevalidateHandler(undefined, () => clock);
    await handler.set("k", Promise.resolve(entry(realNow() - 35_000, 30, 300))); // good, due for a refresh
    expect((await handler.get("k", []))?.revalidate).toBe(-1);
    await handler.set("k", Promise.resolve(failure(realNow()))); // the background refresh failed
    const kept = await handler.get("k", []);
    expect(await text(kept!.value)).toBe("cached");
    expect(kept?.revalidate).toBe(30); // not due again straight away…
    clock += 1_100;
    expect((await handler.get("k", []))?.revalidate).toBe(-1); // …but a second later
    await handler.set("k", Promise.resolve(entry(realNow(), 30, 300, "refreshed"))); // the next refresh works
    const fresh = await handler.get("k", []);
    expect(fresh?.revalidate).toBe(30);
    expect(await text(fresh!.value)).toBe("refreshed"); // the new answer replaced the kept one
  });

  it("a failure is stored when there is no good entry to keep (so it stays short-lived)", async () => {
    const handler = createStaleWhileRevalidateHandler();
    await handler.set("k", Promise.resolve(failure(realNow())));
    expect(await text((await handler.get("k", []))!.value)).toBe("error");
  });
});
