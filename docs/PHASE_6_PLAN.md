# Phase 6 Plan: Checkout and Orders

_Written 2026-12-16 by the Project Architect (clarifications from the owner's optimized prompts applied the same day: §5.3, §7, §8, §9, Appendix A) from `docs/PHASE_6_ITINERARY_PROPOSAL.md` and the owner's consolidated feedback of the same day. **Status: approved by the owner 2026-12-16 (A-1…A-7 with conditions, D-093); implementation proceeds in the §9 workstream order.** Session prompts: `docs/PHASE_6_SESSION_PROMPTS.md`. An independent design review (general-purpose agent, read-only, 2026-12-16) found 2 High, 5 Medium, 3 Low and Info items; all are worked into §5, §7 and §11 below (list in Appendix B)._

## 1. Goal and exit criterion

**Goal:** a signed-in customer can place an order safely. Price, stock, delivery fee and totals are decided by the server; stock is reserved when the order is placed; nothing is oversold.

**Exit criterion (roadmap):** the **race-for-last-item test passes** on PostgreSQL with genuinely concurrent requests. When several customers try to buy the last unit at the same moment, **exactly one** order reserves it, stock never goes below 0, and the others get a clear "sold out" answer (§5.3).

Also required at exit:
- double-submitting the same order creates one order;
- a price change is shown to the customer before an order is placed (409);
- unpaid orders release their stock exactly once;
- every status change is recorded;
- Real-stack CI places an order under production settings;
- the Phase 6 integration review passes.

## 2. Decisions already made (do not re-open)

| Topic | Decision |
|---|---|
| Structure | Four stages and scope as in the itinerary (owner, 2026-12-16) |
| O-13 / Q-1 | Option B: keep 170 KB, measure **all first-view scripts with Brotli**; baseline reported before the final threshold is set (§7) |
| Q-2 | Live-SMS hardening (D-085, D-086, KI-034/SEC-4, SEC-2, ADV-3) is a separate PR before live SMS. **Not in Phase 6** |
| Q-3 | O-14 stays in Phase 7 |
| Q-4 | Owner starts Google Cloud project, billing and restricted development Maps keys now (Appendix A) |
| Q-5 | Architect proposes the reservation time (§5.2, decision A-1); owner confirms |
| Q-6 | Demo dispatch point, zones, slots and cut-offs during Phase 6 |
| Stock | Reserved at order placement (ADR-0003); one sellable number per product, changed only through `apps.inventory.services`, with an append-only history (Phase 4) |
| Delivery mode | Fast or slots is a **per-zone choice in admin** (D-062); 42 km straight-line radius from the dispatch point is the guide |
| Maps | Google Maps Platform behind `GeoService` (backend) and `AddressPicker` / `MapView` (frontend) only (ADR-0013) |
| Payment timing | Store settings `allow_pay_now` / `allow_pay_on_delivery`; each order keeps its own choice (FR-35, ADR-0012) |
| Checkout sign-in | Checkout requires sign-in (FR-25 merged into FR-40) |
| Product page | Phase 6 (D-084) |
| Not in Phase 6 | Payment collection or verification (Pochi, Daraja), rider screens, notifications, account deletion (Phase 7); O-4 and the deployment blockers KI-014/PERF-2/ADV-2, KI-013, KI-023, KI-027 (Phase 8); live-SMS hardening (own PR) |

## 3. Architectural questions resolved in this plan (A-1…A-7 approved by the owner 2026-12-16, D-093)

| # | Question | Proposed answer |
|---|---|---|
| **A-1** | How long does an unpaid order hold stock? (Q-5) | **Pay-now orders: 30 minutes**, adjustable in admin (`StoreSettings.payment_hold_minutes`, 10–120). **Pay-on-delivery orders: no time limit**; the hold lasts until the order is delivered or cancelled, and staff have a reliable cancellation action (§5.4) for no-shows. Reasons in §5.2 |
| **A-2** | How is a double release prevented? | One release service; the order row is locked; each reservation row is released by a conditional update (`released_at IS NULL`); and a database unique constraint allows only one release movement per reservation (§5.2) |
| **A-3** | What happens when a payment arrives around expiry? | The rule is set now and the payment code comes in Phase 7: whichever of "payment submitted" and "expiry" commits first under the order lock wins. Late payments are handled by a staff procedure in Phase 7 (§5.2) |
| **A-4** | Zone (D-062) versus pin (ADR-0013): which decides? | **The zone decides** the mode (fast or slots) and the fee. **The pin is checked:** its county (Geocoding) must match the zone's county; for a fast zone it must also lie within `fast_radius_km` of the dispatch point (straight line, worked out on our server, no API call). A mismatch asks the customer to choose the right area. The Routes API is used only for the fast-delivery ETA |
| **A-5** | Order status history | Append-only `OrderStatusEvent` table; every change goes through one service with an allowed-transitions table; records who, what, when and why (§5.4) |
| **A-6** | How does a client prove it saw the current price? | The client sends `expected_total_kes`; the server recalculates everything and returns **409 `price_changed`** with fresh totals if anything differs. No quote tokens (simpler; the server never trusts a stored quote) |
| **A-7** | How are orders identified publicly? | An unguessable reference such as `SF-7K3M9Q`, checked against the signed-in owner. No sequential IDs in URLs (prevents IDOR) |

## 4. Stage 0: first Phase 6 work

| # | Task | Workstream | Done when |
|---|---|---|---|
| G-1 | **Staff MFA** (D-081 / KI-007) | WS-1 | Admin password sign-in requires a second factor (TOTP plus one-time recovery codes) for every staff user; `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA` removed; tests for sign-in with and without the factor, a reused code, lock-out and recovery. **Package choice:** candidates are allauth's MFA (needs HTML views, which `HEADLESS_ONLY` disables) and `django-otp`'s admin integration. The PR compares them under the project's research rules and **asks the owner before installing anything** |
| G-2 | **O-13 measurement** | WS-2 | Budget check changed to Brotli over all first-view scripts (§7); first view brought within the threshold the owner confirms |
| G-3 | **KI-036**: flaky real-backend sign-in test | WS-2 | Cause found and fixed (not hidden by retries); real-backend spec passes 5 runs in a row locally and on CI |
| G-4 | Plan approval | Owner | This document approved |

Live-SMS hardening is **not** part of G-1 (Q-2).

## 5. Backend design (Stages 1–2)

### 5.1 Stage 1: foundations (in this order)

1. **RB-1 + RB-2, before any checkout code.** A moved guest kit with a sold-out part must not later take the customer's own stock: apply the SB-1 check per kit part, or give moved lines `created_at = now`, whichever the backend shows is correct with tests. RB-2 adds the moved-line stock + 1 test.
2. **Contract v0.4.0 draft** (§6), published for review before any checkout endpoint is finished.
3. **Models:**
   - `Address`: owner, label, the customer's address text, landmark/instructions, confirmed latitude/longitude, optional Google place ID, zone (its county is the zone's county).
   - `Order`: reference, customer, status, payment timing, `reserved_until`, address snapshot, zone, delivery mode, slot, fee and totals in integer KES, idempotency key and request hash.
   - `OrderLine`: snapshot of name, unit price, quantity and line total; a kit line records its parts.
   - `OrderReservation`: one row per product (`PROTECT`), holding the total reserved quantity, `released_at` and `consumed_at`.
   - `OrderStatusEvent` (§5.4).
   - `DeliverySlot`: zone, date, start, end, cut-off time, capacity.
   - `StoreSettings.payment_hold_minutes`.
   - `StockMovement` gains a nullable `reservation` link, and the reason `order_expired` is added (this needs a migration that changes the `inventory_movement_reason_valid` CHECK).
4. **`GeoService`:**
   - `geocode(lat, lng)` returns the county and a formatted address; `eta(origin, destination)` returns minutes. Behind an interface with `GoogleGeoService` and `FakeGeoService`.
   - Google hosts are added to the outbound-HTTP allow list.
   - The server key is read from the environment. **Production refuses `FakeGeoService`**, and CI uses only the fake.
   - Google results are kept only for as long as Google's terms allow; the customer-confirmed pin and place ID are kept (ADR-0013). The Geocoding county is a **temporary check**: the `Address` stores our own zone's county once the check passes, not Google's answer.
5. **Addresses API:** owner-only access (every query is scoped to the signed-in customer). Validation follows A-4.
6. **Delivery quote and slots:**
   - The quote gives mode, fee, free-delivery threshold, and either an ETA range for fast delivery or the available slots.
   - A slot shows only "available" or "full", never the exact remaining capacity.
   - Slots are managed in admin, with cut-offs. Demo slots are seeded for development only (Q-6).

### 5.2 Stock reservation: hold time, release and payment timing

**Why 30 minutes for pay-now (A-1):**
- Paying a Pochi number from a phone takes the customer a few minutes.
- In Phase 7 the hold timer stops as soon as the customer submits the M-Pesa code, so staff verification time does not count against it.
- Stock is perishable and limited each day, and fast delivery is same-day. A long hold on an abandoned checkout blocks other shoppers from items that are really still on the shelf.
- 30 minutes is about ten times the normal payment time.
- It is a setting, so the owner can change it without a code change.

**Pay-on-delivery** orders are commitments that staff act on, so they hold stock until delivered or cancelled. Staff cancel no-shows, and the cancellation releases the stock.

**Lifecycle:**
1. **Reserve.** One transaction during order placement, after lazy expiry (step 3) and after the idempotency check (§5.3):
   - lock the `StockLevel` rows in product-ID order. Two transactions may wait for each other, but because every path locks in the same order they can never deadlock. A missing `StockLevel` row counts as 0; placement never creates one;
   - re-check availability **from the locked rows only**, never from values loaded before the lock; kits are counted by their parts;
   - if any requested quantity is more than what is available, the whole order is refused with 409 `out_of_stock`. **A line is never shrunk silently** (the basket view may show a lower counted quantity; placement does not accept one);
   - subtract the quantity and write `order_reserved` movements;
   - create the `OrderReservation` rows;
   - lock the chosen slot row and check its capacity against active orders. Overdue `awaiting_payment` orders (`reserved_until` passed) are **not** counted, even before they are expired. Cut-offs are checked in Africa/Nairobi time;
   - for pay-now, set `reserved_until = now + payment_hold_minutes`.

   If any check fails, nothing is written.
2. **Release.** One service, `release_reservations(order, reason, actor)`:
   - called **only** by `transition()` when an order moves to `cancelled` or `expired`, so the status change and the stock change are one transaction (no separate transition check of its own);
   - for each reservation, run `UPDATE … SET released_at = now WHERE id = … AND released_at IS NULL`. Stock is added back (with an `order_expired` or `order_cancelled` movement) **only if that update changed a row**;
   - a partial unique constraint allows at most one release movement per reservation, so even a code bug cannot release twice.

   Slot capacity needs no release step, because capacity counts only active orders.

   **Delivered orders** keep their stock (it was sold): moving to `delivered` sets `consumed_at` on each reservation, and `delivered → cancelled` is refused. "Units held by open orders" means reservations with neither `released_at` nor `consumed_at`.
3. **Expiry runs two ways:**
   - **Command.** `expire_unpaid_orders` expires overdue pay-now orders. In development it is run by hand; it gets scheduled in Phase 8 next to the other housekeeping commands.
   - **Lazy.** Before its own transaction starts, order placement expires overdue holds on the same products, **one short transaction per overdue order**, taking each order with `select_for_update(skip_locked=True)` (an order someone else is already handling is skipped). Correct stock therefore never depends on a scheduler running, and lazy expiry never holds stock locks while it waits for an order lock (this was a deadlock risk in the first draft).
4. **Payment around expiry (A-3).** The rules are fixed now; the payment code is Phase 7.
   - A payment submission is accepted only while the order is `awaiting_payment` **and** the time is before `reserved_until`, checked under the order lock. "The time" means the clock read **after** the lock is acquired (PostgreSQL `clock_timestamp()` or Python time), not `now()`, which is fixed when the transaction starts. Both paths use the same rule.
   - The expiry job takes the same lock and checks both conditions again. Whichever commits first wins, and the other sees the new status and stops.
   - A **late payment** (code submitted after expiry) never silently revives an order. In Phase 7, staff either re-reserve, atomically and only if stock is available, or follow the refund procedure. Phase 6 records this as a Phase 7 requirement.
5. **Staff stock counts and holds:**
   - Staff enter the **physical count on the shelf**. The stock form subtracts units held by open orders and saves the result as the sellable number, showing "physical = sellable + held". This prevents held units being counted twice when an order is later released.
   - A later release adds units back. This is intended: those units were held, not sold.
   - The staff guide explains this with an example.

**Tests:**
- expiry at the exact boundary (time-machine);
- double expiry (the command run twice, and the command running in parallel with lazy expiry): stock comes back once;
- cancel at the same time as expiry: one release;
- `released_at` is never cleared;
- the database constraint (partial, on the release reasons only) rejects a second release movement written directly;
- delivering an order sets `consumed_at`; delivered orders cannot be cancelled;
- an overdue unpaid order does not use a slot place;
- a payment-submission stub at the same time as expiry (the Phase 7 hook point): exactly one wins.

### 5.3 Stage 2: placing an order, and the race test

**`POST /api/v1/orders`:**
- Sign-in, CSRF and the existing per-user limit are required.
- The `Idempotency-Key` header (UUID) is required, and unique per customer.
  - **Order of steps** (one lock order for every path: basket → order → stock rows by product ID → slot):
    1. lazy expiry (§5.2, its own short transactions);
    2. start the transaction and lock the **customer's basket row** (`select_for_update`). This queues two requests from the same customer;
    3. look up `(customer, key)`. If found, return that order (same request hash) or 422 (different hash) **without touching stock**;
    4. only then recalculate and lock stock and slot.
  - The same key with the same request returns the original order with **200** (the first success is **201**). Defined in v0.4.0.
  - The same key with a different request returns 422 `idempotency_key_reused`.
  - The same key is reused **only for an identical retry**. When the customer accepts changed totals (a new `expected_total_kes`) or changes anything else, that is a new request with a **new key**. Defined in v0.4.0.
  - The unique constraint `(customer, idempotency_key)` is a backstop: an `IntegrityError` becomes "return the existing order" or 422, never a 500.
  - Without step 2, a parallel duplicate would wait on stock and wrongly get 409 `out_of_stock` or 400 `basket_empty` (review finding).
- Everything is recalculated: prices, quantities from the locked stock rows (with RB-1 fixed), fee and slot. The response is 409 `price_changed` (with fresh totals), `out_of_stock` (with lines), `slot_full` or `zone_unavailable`; 422 `address_outside_zone`; or 400 `basket_empty`.
- **If several problems apply, one answer:** `out_of_stock` first (the basket must change anyway), then `slot_full`, then `price_changed`. Every 409 includes fresh totals.
- **No Google call runs inside the placement transaction.** The address was checked when it was saved; the fast ETA is shown from the quote and recalculated after placement if needed.
- The basket is cleared only when the order is placed successfully.

**Race-for-last-item test (exit criterion):**
- PostgreSQL. A transactional test: `pytest.mark.django_db(transaction=True)`, not one wrapped transaction. Each thread calls `connections.close_all()` when it finishes. Test clients use `enforce_csrf_checks=True`.
- A product with stock 1. At least 10 customers, each with a basket holding it.
- One thread per customer, each with **its own database connection**, all released together by a barrier. Each calls the real place-order view through the full request stack.
- **Proving the threads really meet at the lock:** a test-only hook (off outside tests, no effect on production behaviour) holds the lock holder on an event until the other requests are queued behind it, so the synchronisation is deterministic rather than a sleep.
- **Negative control (deterministic):** with the stock lock removed and the test-only hook pausing every request just after it has read stock, all requests see stock 1, so the control observes more than one winner **on every run**. It proves the test catches an unsafe version; it never depends on timing luck. `pg_locks` is supporting evidence only, never a timing assertion.
- **Asserts:**
  - exactly one 201 and the rest 409 `out_of_stock`;
  - stock is 0;
  - exactly one `order_reserved` movement;
  - no order without its reservation;
  - the stock history adds up: each movement's `quantity_after` equals the previous one plus its change. (A no-negative-stock check is not enough on its own, because the database CHECK already enforces it.)
- **Variations:**
  - the last unit of a product shared by a kit and a loose item;
  - the last slot place;
  - the same customer double-submitting in parallel with one key.
- Repeated 20 times in one CI run; the actual run count is reported.
- A second check goes through HTTP: Real-stack CI fires parallel orders at `next start` → Django (production settings) and verifies one winner.

### 5.4 Order status history (A-5)

**Statuses:**
- Phase 6: `awaiting_payment` (pay-now), `confirmed` (pay-on-delivery placed), `preparing`, `out_for_delivery`, `delivered`, `cancelled`, `expired`.
- Phase 7 adds payment states without changing this design.

**Rules:**
- **Allowed transitions are a single table in code**, for example `awaiting_payment → expired | cancelled`. Phase 7 adds `awaiting_payment → awaiting_verification`.
- **The only writer is `orders.services.transition()`.** It locks the order, checks the table, updates `Order.status` with a conditional update (`WHERE status = from`), writes the event, and, for `cancelled` / `expired` / `delivered`, releases or consumes the reservations (§5.2), all in one transaction.
- **Each `OrderStatusEvent` records:**
  - order, `from_status` (empty for creation), `to_status`;
  - `changed_at` (set by the database);
  - `actor_kind` (`customer` / `staff` / `system`), and `actor` (the user, or empty for system);
  - `source` (`api` / `admin` / `command`);
  - `reason` code: required for cancellation, expiry and any staff move against the normal flow;
  - optional `note`.
- **Append-only:** a database trigger refuses edits and deletes, as on stock history.
- **In admin, staff change status only through actions** that call the service. The status field is read-only, and actions are permission-checked.
- **Customers see their own status history** (time and plain-language status; staff notes are never shown).

**Tests:**
- every allowed and forbidden transition;
- two staff acting at once (one wins, one gets a clear error);
- the history is complete and in order;
- the trigger blocks edits.

### 5.5 Customer order reads and admin
- `GET /api/v1/orders` and `GET /api/v1/orders/{reference}` return only the owner's orders; any other reference returns 404.
- Orders in Django admin: list, filters, lines, address with an "Open in Google Maps" link (no API cost), status history, actions, audit log. No payment actions yet.

## 6. Contract v0.4.0 (before frontend checkout)

**Process:**
1. Backend writes the v0.4.0 schemas and examples into the generated OpenAPI and `shared/documentation/CONTRACTS.md`, early in Stage 1 (stubs may return 501).
2. The Architect reviews; the frontend reviews for usability.
3. Once agreed, it is recorded in the CONTRACTS.md log.
4. **The frontend builds checkout only against the agreed v0.4.0**, with generated types and mocks validated against the contract.
5. After that, any change needs a version bump, a log entry and both sides' agreement. The backend never changes it silently.

**Scope:**
- addresses (list, create, update, delete);
- `POST /delivery/quote`;
- `GET /delivery/slots`;
- `POST /orders` (`Idempotency-Key`; 201, 409 and 422 problem types per §5.3, each with machine-readable `code` and fresh totals where relevant);
- `GET /orders`, `GET /orders/{reference}` (with status history);
- store settings expose the payment timings offered and `payment_hold_minutes`;
- problem responses follow RFC 9457, as now.

## 7. JavaScript budget (O-13, Option B)

**Definition of "first-view scripts":** every same-origin script the browser downloads for a page **without any interaction**, from navigation until the network has been idle for 3 seconds, at 360 px; Next.js prefetches are excluded (none were seen). Chunks deferred until the browser is idle **still count**. Only chunks that load on interaction (a click, focus or typing) do not.

**Baseline measured 2026-12-16** on `main` (frontend identical to `bfc4e5c`), against production-settings Django with demo data, headless Chrome; the same result in repeated runs:

| Route | Files | Raw | gzip-9 | **Brotli-11** | Brotli-5 |
|---|---|---|---|---|---|
| `/`, `/shop`, `/meal-kits` | 18 | 634.5 KB | 198.8 KB | **172.7 KB** | 188.9 KB |
| `/basket` | 18 | 647.2 KB | 202.6 KB | 176.0 KB | 192.6 KB |
| `/sign-in` (Turnstile itself not counted) | 19 | 773.3 KB | 241.0 KB | 209.6 KB | 229.3 KB |

**How the 172.7 KB on `/`, `/shop` and `/meal-kits` splits (Brotli-11):**
- 12 files load before the page's load event: **150.3 KB**;
- 6 more load after it, with no interaction (the live header, basket and account parts): **22.4 KB**;
- prefetches: none.

The current CI check reads 169.8 KB because it counts only the initial scripts (gzip). Measured the agreed way, the storefront is **2.7 KB over 170 KB** today.

**Proposed final threshold (owner confirms):**
- **170 KB, Brotli quality 11, all first-view scripts**, on `/`, `/shop`, `/meal-kits` and the new product page. This is the owner's **hard ceiling**: CI fails above it.
- **Why quality 11:** Next.js scripts are unchanging files that can be compressed once at the highest level. Phase 8 must confirm that the host serves them that way. If the host compresses on the fly at a lower level, the real size is about 189 KB; this is recorded as a Phase 8 deployment check.
- **Stage 0 task (G-2):**
  - change `check-production-build.mjs` to this measurement in CI;
  - bring the storefront to **at most 165 KB**. This is a **working target**, not an owner limit; it leaves headroom for Phase 6 header and product-page work. Deferring to "idle" does not count as a saving (see the definition), so the work is either loading parts **only on interaction** (for example the drawer contents, account panel and message area, while the header count stays visible) or removing code. Large known parts: TanStack Query ≈ 7 KB and tailwind-merge ≈ 9 KB (KI-018).

  If 170 KB cannot be met without harming the experience, the frontend reports to the owner with numbers. **The limit is never raised silently.**
- **`/basket`, `/sign-in` and the checkout routes:** their own budgets, set from measurements in Stage 3. The Google Maps script loads only on the address step and is excluded (it is cross-origin).

## 8. Frontend design (Stage 3)

1. **Product detail page** (D-084). Uses the existing `products/{slug}` endpoint, so it can start right after Stage 0 without v0.4.0. Stock wording follows D-079. Kept within the budget in §7.
2. **Checkout, only after v0.4.0 is agreed:**
   - **Address step.** Saved addresses; a new address uses `AddressPicker`: Places Autocomplete restricted to Kenya, with session tokens, and a map with a draggable pin that the customer confirms. Maps is loaded only on this step.
   - **Delivery step.** Fast ETA, or slot choice.
   - **Payment timing.** Only the options admin allows; with pay-now, a clear "you have 30 minutes to pay once payment opens" message.

     Phase 6 has no payment screen. Pay-now orders show "Payment opens soon" and will expire. This is expected in development and documented.
   - **Review step**, then **Place order** with an idempotency key kept per attempt. Retrying the identical attempt reuses the key; accepting changed totals or changing the order starts a new attempt with a new key.
   - **Error handling:**
     - 409 `price_changed` shows the new totals and asks the customer to confirm;
     - `out_of_stock` names the lines;
     - `slot_full` asks for another slot;
     - the confirmation is never shown before the server answers.
3. **Confirmation and order tracking pages** (status history in plain words). "Checkout opens soon" is replaced.
4. **When the header is changed:** Shop and Meal kits links (UX-7); Account panel alignment (KI-035b).
5. **Tests:**
   - Vitest with mocks validated against v0.4.0;
   - Playwright for every step at 360, 768 and 1280 px plus 200% text, with axe;
   - the real-backend spec places an order under production settings with `FakeGeoService`;
   - **no real Google calls in CI** (`AddressPicker` has a test double).

## 9. Workstreams for owner approval

| WS | Session and branch (base `main`) | Content | Can start | Merges |
|---|---|---|---|---|
| **WS-1** | Backend, `feature/phase-6-staff-mfa` | G-1 staff MFA | On approval | Own PR to `main` |
| **WS-2** | Frontend, `feature/phase-6-frontend-stage-0` | G-2 budget measurement and reduction; G-3 KI-036 | On approval | Own PR to `main` |
| **WS-3** | Backend, `feature/phase-6-backend` | Stage 1–2: RB-1/RB-2 **first**, contract v0.4.0, models, `GeoService`, addresses, quote, slots, reservation and release, place-order, race tests, status history, order reads, admin | On approval (independent of WS-1) | PR to `main` after its quality gate |
| **WS-4** | Frontend, `feature/phase-6-frontend` | Stage 3: product page first; checkout **after v0.4.0 is agreed**; confirmation and tracking | After WS-2 merges (budget measurement in place) | Merges `main` after WS-3 lands, reruns real-backend tests, then PR to `main` |
| **WS-5** | Architect | Contract v0.4.0 review; Stage 4 integration review `docs/reviews/PHASE_6_INTEGRATION_REVIEW.md` | Contract review when drafted; Stage 4 after WS-3 and WS-4 | — |

**Implementation sessions run one at a time** in the owner's shared working copy (suggested order WS-1 → WS-2 → WS-3 → WS-4). Read-only reviewers may run in parallel. Separate clones or worktrees would allow parallel sessions, but only if the owner agrees.

**Every PR's base is `main`** (lesson from PR #9). Merges are by the owner only, with a merge commit. No rebase or force-push.

## 10. Coordination rules
- The backend owns prices, stock, fees, totals, statuses and limits. The frontend displays what the server returns and never computes a payable total itself.
- Contract changes go through CONTRACTS.md (§6). The frontend never assumes an endpoint exists before it is in the agreed contract.
- No real Google calls, real SMS or real customer data in CI or the repository. Maps keys live only in local `.env` files and later in host secrets.
- Each session updates PROJECT_STATE and its own completion report at the end, and states what is verified versus planned.

## 11. Risks to watch

| Risk | Control |
|---|---|
| Overselling under load | Locked stock rows in a fixed order; race test as exit criterion; database CHECK keeps stock at 0 or more |
| Double release of stock | Conditional update plus unique constraint (§5.2) |
| Deadlocks | One lock order on every path: basket → order → stock rows by product ID → slot. Lazy expiry runs in its own transactions before placement, with `skip_locked`. Documented and tested |
| Maps cost or key abuse | Restricted keys, daily quotas and a budget alert (Appendix A); Routes only at quote time, never per keystroke |
| Location privacy (Kenya DPA) | Pin stored for delivery only, owner-scoped access, removed with the account in Phase 7 |
| Budget overrun | §7; Maps excluded from first view |
| Phase 7 creep | Payments, riders and notifications are refused in review |

## 12. Architect verification at the end (Stage 4)
- Real-stack E2E under production settings: sign in → basket → address (fake geo) → quote → place order → order history.
- Concurrent HTTP orders for the last item: exactly one winner.
- Reservation expiry, cancellation and double-release attempts checked against the database.
- Status history complete for every order.
- Contract fidelity (generated types equal the contract).
- Budget numbers.
- Independent specialist reviews (security, backend/concurrency, frontend, accessibility, performance), fixes, and fresh CI on the exact heads.
- Report: `docs/reviews/PHASE_6_INTEGRATION_REVIEW.md`.

## Appendix A: Google Cloud setup for the owner (Q-4)

Google's screens change from time to time. If a name differs slightly, look for the closest match. **Never paste a key into a chat, a file in the repository, or a screenshot you share.**

1. **Create the project.**
   1. Go to **console.cloud.google.com** and sign in with the Google account the business will own.
   2. Click the project picker at the top → **New project**.
   3. Name it `sokofresh-dev` and click **Create**.
2. **Billing.**
   1. Open **Menu (☰) → Billing → Link a billing account**.
   2. Create one if asked (card details are entered by you on Google's page).
   3. Then **Budgets & alerts → Create budget**: amount US$10 per month, email alerts at 50%, 90% and 100%. This budget **only sends alerts; it does not stop spending**. The daily quotas in step 6 limit exposure, but you still need to watch the alert emails.
3. **Enable the APIs.** In **Menu → APIs & Services → Library**, search for each of these and click **Enable**:
   - **Maps JavaScript API**
   - **Places API (New)**
   - **Geocoding API**
   - **Routes API**
4. **Browser key** (used by the storefront).
   1. Open **Google Maps Platform → Keys & Credentials → Create credentials → API key**.
   2. Name it `sokofresh-dev-browser`.
   3. Under **Application restrictions**, choose **Websites** and add `http://localhost:3000/*` and `http://127.0.0.1:3000/*`.
   4. Under **API restrictions**, choose **Restrict key** and tick only Maps JavaScript API and Places API (New).
   5. Click **Save**.
5. **Server key** (used by Django).
   1. Create another API key and name it `sokofresh-dev-server`.
   2. Under **Application restrictions**, choose **None** for now: your home IP address changes, so an IP restriction would break development. Production uses an IP-restricted key in Phase 8.
   3. Under **API restrictions**, tick only Geocoding API and Routes API.
   4. Click **Save**.
6. **Quotas.** In **APIs & Services → Enabled APIs**, open each API → **Quotas** and set a low daily limit for development, for example 500 requests per day.
7. **Store the keys locally only:**
   - the browser key in `frontend/.env.local` as `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=…`;
   - the server key in `backend/.env` as `DJANGO_GOOGLE_MAPS_SERVER_KEY=…`.

   Both files are already ignored by git. Tell the Architect only "keys are set". Do not send the values.

## Appendix B: Independent design review findings and where they are handled

| # | Severity | Finding | Handled in |
|---|---|---|---|
| 1 | High | Lazy expiry inside the placement transaction reversed the lock order (stock → order) and could deadlock | §5.2 step 3 (own short transactions, `skip_locked`); §5.3 order of steps; §11 |
| 2 | High | Parallel same-key requests would get `out_of_stock` or `basket_empty` instead of the original order | §5.3 (basket row lock, then key lookup, then stock; 200 replay; IntegrityError backstop) |
| 3 | Medium | Basket counts use stock loaded before the lock and shrink short lines silently | §5.2 step 1 (locked rows only; refuse, never shrink); §5.3 precedence |
| 4 | Medium | Delivered orders' reservations never closed; release service repeated the transition check | §5.2 (`consumed_at`; release only from `transition()`); §5.4; no `delivered → cancelled` |
| 5 | Medium | Race test details (connections, transaction mode, CSRF, proof of contention, negative control, weak assert) | §5.3 race test |
| 6 | Medium | Overdue unpaid orders still used slot places; cut-off time zone | §5.2 step 1 |
| 7 | Medium | Budget method counted idle-deferred chunks, so the proposed fix would not lower it | §7 (definition; split measured: 150.3 + 22.4 KB; interaction-only loading or code removal) |
| 8 | Low | "now" fixed at transaction start | §5.2 step 4 (clock read after the lock) |
| 9 | Low | Google calls inside the placement transaction; storing Google's county | §5.3; §5.1 item 4 and `Address` |
| 10 | Low | `daily_set` could double-count held units | §5.2 step 5 (staff enter physical count) |
| 11 | Info | CHECK migration for `order_expired`; partial unique constraint; no create-if-missing in placement; `PROTECT` | §5.1 item 3; §5.2 |
