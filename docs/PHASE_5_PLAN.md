# Phase 5 Plan: Accounts and Basket

_Status: **Approved to start 2026-12-05** (owner: "ready for phase 5"). Written by the Project Architect as the shared brief for the Backend and Frontend sessions. The Architect checks the result at the end (§9). Roadmap row: `docs/IMPLEMENTATION_ROADMAP.md`, Phase 5._

## 1. Goal and exit criteria

**Goal:** customers can sign in with their phone number and a one-time SMS code, and keep a basket on the server that survives page changes, visits and sign-in.

**Exit criteria (roadmap):** the basket survives sign-in, and the rate limits are tested. In detail:
1. A guest can add products and meal kits, change quantities and remove items. The basket survives a reload and a return visit.
2. Signing in with phone + code works. The first sign-in creates the account (ADR-0011).
3. After sign-in, the guest basket and any saved account basket are **combined** (D-064).
4. Prices, stock, delivery fee and free-delivery progress all come from the backend. Changed or unavailable items are shown clearly.
5. Code requests are protected by Turnstile, per-number and per-IP limits, and a daily SMS budget. Every limit has a test showing it holds, including under parallel requests.
6. Contract, generated types, tests, CI, reviews and PROJECT_STATE are all up to date (the project quality gate).

**Not in Phase 5:** checkout, addresses and the map picker, orders, payments (Phase 6–7). The "Checkout" button shows a notice instead.

## 2. Decisions already made (do not re-open)

| Topic | Decision | Source |
|---|---|---|
| Sign-in | Phone + one-time code only. The first sign-in creates the account. No passwords for customers | ADR-0011 item 5, FR-40 |
| SMS provider | Africa's Talking, called with `httpx` (no Africa's Talking SDK: one HTTP client) and tested with `respx` | ADR-0011 items 8 and 11 |
| Bot check | Cloudflare Turnstile on code requests. Development and CI use Cloudflare's published test keys | ADR-0011 item 8 |
| Basket storage | Server basket in PostgreSQL (`apps/basket`). The frontend reads and writes it through TanStack Query. No Zustand, and no basket kept only in `localStorage` | ADR-0011 item 1 |
| Merge on sign-in | **Combine both baskets.** For the same item, quantities are added, capped at available stock | **D-064** (owner, 2026-12-05) |
| SMS sandbox testing | Automated tests use a simulated SMS service. The backend provides a one-command check that the owner runs on their own PC with their own sandbox key. No key goes to Claude, the repository or GitHub | **D-065** (owner, 2026-12-05) |
| Login code messages | Sent directly, not through the task worker | ADR-0011 item 8 |
| Prices and stock | Backend-authoritative. The frontend never calculates totals that are charged | Architecture rules |

## 3. Scope still to be confirmed by the owner

These two items are **proposed for Phase 5**. The sessions should start with §4–§5 and add these only after the owner confirms them.

| Item | Why now | Size |
|---|---|---|
| **P5-MFA** Staff MFA with authenticator-app codes for Django admin (allauth MFA, TOTP plus recovery codes). It is required for staff and then removes `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA` | KI-007 and D-031. Blocks any deployment | Backend only, medium |
| **P5-DEL** Customer account-deletion request (FR-43 "Must"), using the D-055 phone-clearing design already in the database | It belongs with accounts. D-055 storage is built and tested | Both, small to medium |

Saved addresses (FR-41) stay in Phase 6 with the Google Maps picker.

## 4. Backend itinerary (Backend session, branch `feature/phase-5-backend`)

Work **contract first**. Publish the basket and sign-in endpoints in `shared/contracts/openapi.yaml` early (B-1), so the Frontend can build against MSW mocks while the backend is finished.

| # | Task | Key rules |
|---|---|---|
| B-1 | **Contract first:** design the basket endpoints and document the sign-in flow used by the frontend. Publish them in the contract and in `CONTRACTS.md`, with examples and every error response (closes API-6 for these endpoints) | Version bump (0.3.0). Frontend reviews the contract before B-4 is final |
| B-2 | **Open sign-up:** `ACCOUNT_SIGNUP_OPEN = True` for customers. The first successful code creates the account. Staff code sign-in stays refused (D-043) | The same response whether or not the number exists (no account enumeration). Kenyan-number validation unchanged |
| B-3 | **Africa's Talking SMS backend** (`apps/notifications/sms.py`): sandbox and live endpoints, timeouts, retries only where safe, errors mapped to a clear "SMS couldn't be sent" | Never log the code or the full phone number. Settings from env. `respx` tests for success, failure, timeout and bad credentials. **Management command** `send_test_sms <phone>` for the owner's sandbox check (D-065), with step-by-step instructions in the backend README |
| B-4 | **Basket models and API** (`apps/basket`): one basket per signed-in user. Guest baskets are tied to the Django session cookie (same site, `HttpOnly`, CSRF on writes) | Lines are products **or** meal kits plus a quantity. Prices are **not** stored as authoritative. Every read returns current unit prices, line totals, availability, warnings (`price_changed`, `limited_stock`, `unavailable`), subtotal, kit savings, and, for the chosen zone, delivery fee and "KES X more for free delivery" |
| B-5 | **Basket limits** | Quantity 1–99 and never above available stock. A kit is checked for **every** item in it (FR-11). At most 50 lines. Inactive, hidden or invalid-price products are refused, and existing lines are flagged rather than silently dropped |
| B-6 | **Delivery zone on the basket**: the basket stores the customer's chosen zone (slug), so the backend calculates the fee and free-delivery progress | Inactive zone → ignored with a warning (Architect, Stage A 2026-12-07: kept in the database, not applied; formerly "cleared with a warning"). Uses zone threshold or the store default, the same rule as `/delivery/zones` |
| B-7 | **Merge on sign-in** (D-064): combine the guest and account baskets, add quantities and cap at stock; the zone of the newest basket wins. The guest basket is deleted afterwards | Runs once per sign-in (idempotent). A test simulates sign-in with both baskets full. Also covers sign-out: the account basket stays saved and the guest starts empty |
| B-8 | **Turnstile** on code requests: server-side check through Cloudflare's siteverify (`httpx`). Failing, missing or timed-out checks are refused | Test keys in dev/CI. `prod.py` refuses to start without real keys. `respx` tests |
| B-9 | **SMS protection** (KI-012): a global **daily SMS budget** (atomic counter) plus the existing per-number and per-IP limits. When the budget is used up, the response is a friendly "try again later" and staff see a log warning | The budget can be set in env. Test the exact boundary |
| B-10 | **Reliable rate limits** (KI-024): move anonymous, signed-in, sign-in and new basket-write limits to the atomic PostgreSQL counter. Add a `basket` scope | Parallel-request tests for each scope (the Phase 4 pattern) |
| B-11 | **Housekeeping**: purge guest baskets idle for 30 days (management command, run by cron later). Show baskets **read-only** in Django admin for support | No admin editing of customers' baskets |
| B-12 | **Carry-overs**: FB-1 (`minimum` on price fields), FB-2 (store demo flag), FB-3 (remove the duplicate seed announcement), FB-4 (rank name matches first), FB-5 (kit name language). Fix BSEC-2/3/4 if time allows | Contract changes are announced in `CONTRACTS.md` |
| B-13 | P5-MFA and P5-DEL **only if the owner confirms** (§3) | — |

## 5. Frontend itinerary (Frontend session, branch `feature/phase-5-frontend`)

Build against MSW mocks generated from the B-1 contract until the backend is merged. **Never** assume an endpoint that is not in the contract.

| # | Task | Key rules |
|---|---|---|
| F-1 | **Sign-in screens**: phone number → code. Kenyan number formats accepted and shown normalised. The code field uses `autocomplete="one-time-code"`. A resend timer, sign-out, and a small "Account" menu | Parse allauth errors and 401 responses properly (pending item API-3). After sign-in, go back to where the customer was. Accessible error messages |
| F-2 | **Turnstile widget** on the phone step. Decide the CSP change for `challenges.cloudflare.com` and record it (KI-015) | Test keys in dev/CI. The widget must not break keyboard or screen-reader use |
| F-3 | **"Add" buttons work** on product cards, product detail and meal kits ("Add whole kit"), with a quantity stepper once an item is in the basket | ~~Optimistic update with rollback on error.~~ **Amended 2026-12-06 (D-071): the count changes only after the server confirms** (the server decides stock and limits; no false "added"). Buttons are disabled with the reason when sold out or over the limit |
| F-4 | **Basket drawer and `/basket` page** following the PDF design: lines, steppers, remove, kit lines with their items, subtotal, delivery fee, **free-delivery progress bar** ("Add KES 410 more"), and the empty state | All numbers come from the API response. Warnings for changed price, limited stock and unavailable items |
| F-5 | **Header basket count** and badge, live after every change | Announced to screen readers |
| F-6 | **Zone sync**: the chosen delivery area (currently in `localStorage`) is sent to the basket (B-6), so the backend computes fee and progress | One source of truth after sync |
| F-7 | **Checkout button** shows "Checkout opens soon" (Phase 6) | No checkout code |
| F-8 | **JS budget** (KI-018, about 2 KB left): load sign-in and basket code lazily. If the 170 KB budget still cannot hold, the Architect must decide, with measurements | No silent budget raise |
| F-9 | **PERF-1**: stale-while-revalidate for the catalogue cache, or a recorded decision not to | Measure before and after |
| F-10 | Integration-review Low items in this area: A11Y-3, A11Y-4/API-9, INT-3, INT-5, INT-7, INT-8/FSEC-3, API-4 (MSW mocks match the real API) | — |
| F-11 | P5-DEL UI (account page "Delete my account", with confirmation) **only if the owner confirms** | — |

## 6. Coordination rules

- The backend publishes the contract (B-1) first. The frontend regenerates its types and builds against it. Any change to the contract after that is a new contract commit, announced in `CONTRACTS.md`. **Neither side changes the contract silently.**
- The Backend PR merges into `main` first. The Frontend PR then rebases on it and runs the real-backend tests before its own merge.
- Each session runs its own quality gate (tests, independent reviews, re-review, completion report, PROJECT_STATE) and stops before merging for the owner's approval.
- Secrets never go in the repository. New environment variables go in the `.env.example` files with a description.

## 7. Tests expected

| Area | Tests |
|---|---|
| Sign-in | Code request → verify → session. First sign-in creates the account. Wrong, expired and reused codes. Staff refused. No enumeration. Turnstile pass, fail and timeout. SMS failure handled |
| Limits | Per-number, per-IP, daily SMS budget and basket writes, each at the exact boundary and under parallel requests (KI-024 pattern) |
| Basket | Add, change and remove for products and kits. Stock and quantity caps. Inactive or changed items flagged. Zone fee and free-delivery maths. Concurrency of two tabs adding the same item |
| Merge | Guest only, account only, both (combine and cap), same item in both, sign-out. Repeated sign-in does not double the quantities |
| Frontend | Unit, component, MSW contract tests. Playwright: guest adds → reload → sign in → basket combined. Responsive at 360/768/1280 and at 200% text. axe |
| Real stack | `real-stack-smoke.sh` and the real-backend Playwright spec extended with a sign-in and basket flow under **production settings** (Phase 4 lesson). SMS uses the simulated backend; Turnstile uses test keys |

## 8. Risks to watch

- **JS budget** (KI-018), because the basket UI is interactive.
- **CSP and Turnstile** (KI-015).
- **Session cookies across the rewrite**: Phase 4 showed that production settings behave differently, so test sign-in under `config.settings.prod` with the simulated TLS edge.
- **SMS cost**: the daily budget must exist before any live key is used (KI-012).
- **KI-027**: basket and sign-in pages add more server-rendered traffic; keep basket reads client-side through the browser rewrite.

## 9. Architect verification at the end (after both sessions finish)

The Architect will check, in the same way as `docs/reviews/PHASE_4_INTEGRATION_REVIEW.md`:
1. Both PRs, the contract and the generated types match. Nothing is uncommitted. There are no secrets. CI is green.
2. Architecture rules hold: Django owns basket and limits, and there is no checkout or order code (Phase 6).
3. A real-stack end-to-end run, with production settings and no mocks:
   1. guest basket;
   2. reload and return;
   3. sign-in with an existing account basket, then combined;
   4. sold-out and changed-price items;
   5. zone fee and free-delivery progress;
   6. sign-out;
   7. each limit reached.
4. Independent reviews of both sessions' work, then a re-review of corrections.
5. `docs/reviews/PHASE_5_INTEGRATION_REVIEW.md` and PROJECT_STATE updated. Nothing merges to `main` without the owner.
