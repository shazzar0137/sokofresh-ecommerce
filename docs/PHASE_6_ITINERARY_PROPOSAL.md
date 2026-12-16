# Phase 6 Itinerary: Checkout and Orders

_Written 2026-12-16 by the Project Architect. **Phase 6 started 2026-12-16 (owner).** Every item still open from Phase 5 that Phase 6 depends on is listed here as Phase 6 work. The itinerary is waiting for the owner's answers to Q-1…Q-6 (§4); after that the Architect writes `docs/PHASE_6_PLAN.md` and the session prompts._

Roadmap goal (`docs/IMPLEMENTATION_ROADMAP.md`): **place orders safely.** Exit criterion: **the race-for-last-item test passes.**

## 1. Stage 0: first Phase 6 work (done before checkout features)

| # | Phase 6 task | Who does it | Why it comes first |
|---|---|---|---|
| G-1 | **Staff MFA** (D-081 / KI-007) as its own small backend PR. Admin password login gets a second factor (approach researched in that PR: allauth MFA with TOTP needs its HTML views, which `HEADLESS_ONLY` disables, so the PR must compare options and ask before adding a package). Remove `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA` once it works | Backend session, then Architect review | Staff will handle real orders in admin |
| G-2 | **O-13 decision**: JavaScript budget (owner) | Owner | The product page and checkout add code; the budget is at 169.8 / 170 KB |
| G-3 | **KI-036**: fix the flaky real-backend sign-in test (header count after sign-in) | Frontend session | Red CI on `main` hides real failures |
| G-4 | Owner answers Q-1…Q-6; the Architect writes `docs/PHASE_6_PLAN.md` and the session prompts | Owner + Architect | Project rule |

**Deliberately not in G-1:** D-085, D-086, KI-034, SEC-2 and ADV-3 go into a separate "live-SMS hardening" PR, scheduled before live SMS. The owner timed these on 2026-12-16. Keeping the MFA PR small makes it faster to review.

### O-13 options (owner chooses one)

Evidence (review §9):
- The CI check reads 169.8 KB: gzip level 9 of the initial scripts on `/` and `/shop`.
- `next start` actually sends 174.9 KB.
- About 195 KiB loads on first view once the chunks that load without interaction are counted.
- Brotli at the edge would send about 147 KiB for the initial set.

| Option | What it means | Trade-off |
|---|---|---|
| A. Keep 170 KB, same measurement | Phase 6 must split or remove code to fit | Most work. The check still under-counts what visitors actually download |
| **B. Keep 170 KB, measure honestly (recommended)** | Count every script that loads on first view without interaction, compressed as the edge will send it (brotli; planned, PERF-6). Apply it to `/`, `/shop` and the new product page. Checkout gets its own budget, excluding the Google Maps script (loaded only on the address step) | Matches real visitors. Needs one measurement before the number is confirmed. The Architect measures it in Stage 0 and reports the number to the owner; it is not set silently |
| C. Raise the limit (for example 185 KB gzip) | Same measurement, more room | Simplest. Slower first load on low-end phones |

## 2. Phase 6 work, in dependency order

### Stage 1: backend foundations

1. **RB-1 + RB-2 first.** Fix the moved-kit stock overlap and add the stock + 1 test before any checkout code relies on counted quantities.
2. **Orders app:**
   - `Order` with a status history;
   - `OrderLine` with a snapshot of name, unit price and quantity;
   - delivery fee and totals in integer KES;
   - the payment-timing choice recorded. As FR-35 requires, new orders use the current admin setting and existing orders keep theirs.
3. **Saved addresses (FR-41).** Address with a confirmed map pin. Customer-owned, so each customer only sees their own (no cross-customer access, IDOR).
4. **`GeoService` (ADR-0013):**
   - Geocoding and Routes behind one interface;
   - added to the outbound-HTTP allow list;
   - a test double in tests, with no real Google calls in CI.
5. **`/delivery/quote`:**
   - fast delivery within 42 km of the dispatch point; slots elsewhere;
   - per-zone fees and fast/slot setting (D-062);
   - an address outside coverage is refused.
6. **Slots:** times, cut-offs and capacity per zone, managed in admin.

### Stage 2: placing an order (the core risk)

7. **Place-order endpoint:**
   - sign-in required (FR-25 was merged into FR-40);
   - idempotency key, so a double tap creates one order;
   - the price is checked again, and a change returns **409** with the new totals;
   - stock is reserved at placement inside one transaction with row locks (ADR-0003);
   - the basket is cleared only on success.
8. **Tests:**
   - **race for the last item** (parallel requests; exactly one wins);
   - same idempotency key gives one order;
   - price change gives 409;
   - sold out between basket and checkout;
   - another customer's address is refused;
   - zone closed after the quote.
9. **Order read endpoints** for the customer (list, detail, status). **Orders in Django admin** with an audit log (no payments yet).
10. Contract **v0.4.0**, coordinated through `shared/documentation/CONTRACTS.md` before the frontend builds on it.

### Stage 3: frontend

11. **Product detail page** (D-084).
12. **Checkout steps:**
    - address with the Google Maps picker and a confirmed pin (Maps loaded only on this step);
    - delivery option (fast or slot);
    - payment-timing choice, as offered by admin;
    - review;
    - place order.
13. **Confirmation and tracking pages** (order status). The "Checkout opens soon" notice is replaced.
14. Header follow-ups when the header is next changed: Shop and Meal kits links (UX-7); Account panel alignment (KI-035b).

### Stage 4: integration and gate

15. Real-stack CI places an order under production settings. The mobile widths 360–1440 px are checked.
16. The quality gate as in every phase: independent reviews, fixes, a fresh CI run, and the Phase 6 integration review.

## 3. Deliberately NOT in Phase 6

| Item | Where it belongs |
|---|---|
| Collecting or verifying payment (Pochi, staff verification queue, Daraja sandbox), rider screens, notifications | Phase 7 |
| Account deletion request (D-082) | Phase 7 |
| O-14 (quantities in the not-merged notice) | Before go-live. **Option:** do it alongside RB-1 if the owner wants, because it is small and touches the same code. Default: Phase 7 |
| Live-SMS hardening (D-085, D-086, KI-034/SEC-4, SEC-2, ADV-3) | Its own PR before live SMS |
| O-4 production SMS budget | Phase 8 |
| Deployment blockers (KI-014/PERF-2/ADV-2, KI-013, KI-023, KI-027; KI-007 is done in G-1) | Phase 8 |

## 4. Owner inputs needed

| # | Question | Needed by | Recommendation |
|---|---|---|---|
| Q-1 | O-13 budget: A, B or C | Phase 6 Stage 0 (G-2) | **B** |
| Q-2 | Confirm that live-SMS hardening is a separate PR before live SMS, not part of the MFA PR | Phase 6 Stage 0, as G-1 starts | **Yes, separate** |
| Q-3 | O-14 now (with RB-1) or Phase 7 | Phase 6 planning | **Phase 7** (keeps Phase 6 focused) |
| Q-4 | Google Cloud project + billing + a restricted **development** Maps key (owner action, long lead) | Before Stage 3 item 12. Stages 1–2 do not need it | Start now |
| Q-5 | How long a reserved order holds stock when payment is not confirmed (pay-now orders wait for manual Pochi checks in Phase 7) | Phase 6 plan (the reservation is built in Phase 6) | Architect will propose a default with reasons in the plan; owner confirms |
| Q-6 | Demo values for dispatch point, slot times and cut-offs are fine for development; real values before go-live | Before go-live | Use demo values in Phase 6 |

**Go-live dependency to keep in mind:** checkout requires sign-in, and account creation is off in production until live SMS (D-077). So **go-live needs the live-SMS hardening PR and O-4**, even though Phase 6 does not.
