import { afterEach, describe, expect, it, vi } from "vitest";

import { noteServerDate, serverNow } from "@/features/payments/server-clock";

/** KI-054 / Coordinator 2026-12-31: a phone with a wrong clock follows the server's time. */
describe("server clock", () => {
  afterEach(() => {
    noteServerDate("Thu, 01 Jan 1970 00:00:00 GMT", 0); // offset back to 0
    vi.useRealTimers();
  });

  it("a phone clock one hour fast reads the server's time from the Date header", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-31T11:00:00Z")); // the phone: one hour fast
    noteServerDate("Thu, 31 Dec 2026 10:00:00 GMT");
    expect(new Date(serverNow()).toISOString()).toBe("2026-12-31T10:00:00.000Z");
    vi.advanceTimersByTime(60_000);
    expect(new Date(serverNow()).toISOString()).toBe("2026-12-31T10:01:00.000Z");
  });

  it("a missing or unreadable header keeps the last known difference", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-31T11:00:00Z"));
    noteServerDate("Thu, 31 Dec 2026 10:00:00 GMT");
    noteServerDate(null);
    noteServerDate("not a date");
    expect(new Date(serverNow()).toISOString()).toBe("2026-12-31T10:00:00.000Z");
  });
});
