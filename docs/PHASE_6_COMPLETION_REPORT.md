# Phase 6 Completion Report: Checkout and Orders

_Project Architect (WS-5), 2026-12-23. Reviewed `main` = `fba4d1e`. Evidence and findings: `docs/reviews/PHASE_6_INTEGRATION_REVIEW.md` §2._

## Result

**The Phase 6 exit requirements pass. No genuine blocker was found in stock, orders, prices or customer data.** The review found no Critical or High problem. It did find Medium and Low ones, which are fixed in **PR #20**. Phase 6 can be closed once the owner has merged PR #20. The outstanding items below stay open after that.

## 1. Passed requirements

| Exit requirement (plan §1) | Evidence |
|---|---|
| Last item: exactly one order, stock never below 0, the others told "sold out" | Real PostgreSQL. 10 customers through the real storefront server, all requests in flight together: 3 of 3 runs correct. Also 20 runs in the backend suite, and one in Real-stack CI |
| Submitting twice makes one order | 6 identical requests at once: one order. A later retry returns the same order. Double press in the browser: one order |
| Price change shown before ordering (409) | Over HTTP and in the browser: new total shown, nothing ordered until accepted, then placed at the new price |
| Unpaid orders release stock exactly once | Expiry, cancel and quotes at the same moment: stock returned once. No double release or overselling in any run |
| Every status change recorded | History checked through placing, packing, delivery, cancel and expiry. The database refuses edits to it |
| Real-stack CI places an order under production settings | Green on `main` and on PR #20 |
| Checkout and tracking through the actual frontend | New address, slots, both payment choices, sold out, lost answer and tracking to Delivered, all in Chrome against the real backend |
| Integration review | Done: five independent reviewers with separate questions, then one re-review of the fixes |

**Test totals with PR #20:** backend 1445 passed, frontend 929 passed, real-backend browser suite 12 passed.

## 2. Outstanding items (not blockers for closing Phase 6)

| Item | Who | When |
|---|---|---|
| **Merge PR #20** | Owner | Now; it completes the review |
| **Google Maps with a real key: not verified.** All map tests use a stand-in | Owner confirms | Stays open until confirmed |
| **JavaScript size:** `/checkout` is 3.7 kB over 170 with a saved address and about 19 over with a new one; `/sign-in` is 33 over. 170 is reachable. Three temporary exceptions are proposed, none is in force | Owner decides | Reduction before Phase 7 adds payment |
| "Pay now" is offered although payment is not built; such orders expire after 30 minutes. Keep it on, or switch it off in admin until Phase 7 (KI-038) | Owner decides | Before real customers use the shop |
| Pillow CVE (KI-047) | Maintenance | Review by 2027-01-15 |
| Small leftovers from this review (KI-049) | Frontend | With the size work |
| Live-SMS hardening | Own PR | Before live SMS |
| Payment, rider screens, account deletion | | Phase 7 |

## 3. Genuine blockers

- **For closing Phase 6:** none, once PR #20 is merged.
- **For going live:** SokoFresh is not deployable yet. The Phase 8 items remain: scheduling `expire_unpaid_orders`, admin static files (KI-013), media storage (KI-023), the edge limits (KI-027), the connection check (KI-050), and the real-key map check above.

## 4. What this review does not prove

- Real Google, SMS and Turnstile services were not called.
- No load test was run (Phase 8).
- Some browser scenarios were run once for this review and are not permanent tests (review §2.3).
- The re-review of the fixes was done by reading. Its findings were then fixed and tested, but not reviewed a third time.
