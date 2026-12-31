/**
 * The server's time, for the pay screen (KI-054; Coordinator 2026-12-31: "follow
 * the server, not the phone"). A phone whose clock is wrong must not hide the
 * payment details or say the time to pay has ended. Each order answer's `Date`
 * header gives the difference between the phone and the server; the pay screen
 * counts time with it. Second precision is enough for "minutes left".
 */
let offsetMs = 0;

/** Records the difference from a response's `Date` header; a missing or unreadable header changes nothing. */
export function noteServerDate(header: string | null, receivedAt: number = Date.now()): void {
  const server = header ? Date.parse(header) : NaN;
  if (Number.isFinite(server)) offsetMs = server - receivedAt;
}

/** Now, by the server's clock (the phone's clock if no answer has been seen yet). */
export function serverNow(): number {
  return Date.now() + offsetMs;
}
