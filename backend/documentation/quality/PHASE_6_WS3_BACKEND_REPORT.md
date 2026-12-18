# Phase 6 WS-3 backend: completion report

_2026-12-18. Branch `feature/phase-6-backend`, draft PR #17 (base `main`). Written by the WS-3 backend session; reviews by four independent specialist agents that did not write the code._

## 1. Result

Checkout and orders work end to end on the backend, and the Phase 6 exit criterion passes:

- **Race for the last item:**
  - In the test suite: 10 customers, real threads and database connections, CSRF on, a test-only gate that proves every request queued at the stock lock. Exactly one order, nine `out_of_stock`. **20 of 20 runs** pass.
  - A deterministic negative control finds several winners on every run. Removing the real stock lock makes the race test fail.
  - **Over real HTTP in Real-stack CI** (`next start` → Django, production settings): ten customers sign in for real and all ten orders are in flight together. One order wins, nine get `out_of_stock`, stock is 0 and the history adds up.
- **Every contract v0.4.0 endpoint is built:** addresses (C-1…C-4), quote (C-5), slots (C-6), place order with idempotency (C-7), the order list (C-8) and order detail (C-9). Store settings show the payment hold (C-10). The generated contract is unchanged.
- **Staff can run orders in Django admin:**
  - read-only screens, a map link and the status history;
  - actions that go through the one status writer;
  - cancelling with a reason, which returns stock;
  - the shelf count follows D-097.

## 2. Milestones

| # | What | Main commits |
|---|---|---|
| M1 | RB-1/RB-2 basket stock fixes | `1accb35`, `3a6993e` |
| M2 | Contract v0.4.0 draft; agreed 2026-12-17 (CD-1…CD-9) | `4fc356f`, `8713e35`, `25149d3` |
| M3 | Models, GeoService, addresses, quote, slots, slot admin; review fixes | `25149d3`…`8b47a97` |
| M4 | Transitions, release and consume, expiry (command and lazy), A-3 payment window, shelf counts; review fixes; D-097 | `e6c8628`, `480426d`, `fe00b40` |
| M5 | `POST /orders` with idempotency | `81ada13` |
| M6 | Race for the last item, negative control, variations; M5 review fixes | `a759505` |
| M7 | Order reads and the staff order admin | `eb85ceb` |
| M8 | HTTP race in Real-stack CI, four reviews, fixes, documentation | `e692ff3`, `d796eaf`, `fdfc079`, this commit |

## 3. Quality gate (real numbers)

| Check | Result |
|---|---|
| Backend tests | **1394 passed** (local, PostgreSQL 16, 2026-12-18). CI pytest on every push |
| Race test | 20/20 runs each time; the QA reviewer ran it 3 more times (32 passed each, about 32 s) |
| Real-stack HTTP race | Passed in CI on `d796eaf` and `fdfc079` (0.29 s for 10 parallel orders); the overlap evidence was added after the QA review |
| Coverage (QA reviewer, `coverage` on orders/delivery/inventory) | 93% with branches; the remaining gaps are listed in the QA findings and mostly closed in M8 |
| Mutation checks (QA reviewer) | 6 asked for, 5 extra. After M8, all 11 are caught: the three that survived (exact hold end in both queries, exact slot cut-off) by the new boundary tests, and (d) by a unit test that pins the history shape (the serializer used to be the only gate). g, h and k were re-checked here after the fix |
| Lint / format | ruff clean |
| Migrations | `makemigrations --check` clean; new migrations applied up, down and up again on a clean database |
| Contract | `spectacular --fail-on-warn` output identical to `shared/contracts/openapi.yaml` |
| Frontend (changed only in M2: error messages, types, fixtures) | CI lint, types, contract, unit, build and the first-view budget check green; budget measured locally after merging `main`: 164.5 KB (ceiling 170) |
| CI | All 12 checks green on `fdfc079`; this commit is checked before hand-over |

## 4. Independent reviews

Milestone reviews:
- M1: inventory;
- M2: contract;
- M3: database and security;
- M4: concurrency;
- M5: placement.

Four final reviews over the whole branch:

| Reviewer | High | Main findings | What happened |
|---|---|---|---|
| Security (`security-auditor`) | 1 | SEC-101: one customer can hold stock and slot places with many orders. SEC-102: an expired hold on a sold-out product can stay. SEC-103: staff can view all saved addresses. SEC-104/105/106: smaller items | **Per-customer limit of 10 order placements an hour added** (429, already in the contract). The open-order cap needs a contract change: **KI-044**. SEC-102: **KI-043**. SEC-103: **KI-045**. SEC-104 and SEC-106 fixed. SEC-105 noted (same pattern as the CI SMS guard) |
| Database and concurrency (`code-reviewer`) | 0 | M-1: deleting an address while an order is placed with it gives a 500. Compare-and-set as a second oversell guard. The slot snapshot was read before the lock. Admin N+1 | M-1 fixed (the race test fails with the old code). Snapshot and N+1 fixed. Compare-and-set **not** added: the locked rows are the guard, proven by the race test and the negative control. Recorded as a possible hardening |
| Architecture and contract (`architecture-critic`) | 1 | H1 (same as SEC-102). The generated contract lacks the quote's agreed 400 `basket_empty`. Lock order was written three ways. Quote and placement repeat the same rules. Phase 7 readiness. `no-store`. The Maps key variable name. SECURITY.md | H1: **KI-043**. One authoritative lock-order table now. A test now pins quote total = placement total and `has_stock_problems` ⇔ 409. `no-store`, the key name (`DJANGO_GOOGLE_MAPS_SERVER_KEY`), SECURITY.md and stale documents fixed. The contract fix goes into the **v0.4.1 proposal** (§5) |
| QA and test quality (`general-purpose`) | 0 | Exact boundaries untested (hold end in the database queries, slot cut-off); placement's slot count rested on one test; no proof the HTTP race requests overlapped; a wall-clock assertion | All fixed with tests; the three surviving mutations are now caught. The HTTP race now reports and checks how many orders were in flight together |

## 5. Decisions needed (not changed silently, D-093 condition 5)

1. **KI-043 (owner): expired pay-now holds without a scheduler.**
   - Today an expired hold returns stock only when someone places an order with that product, or when `expire_unpaid_orders` runs. A sold-out product cannot be added to a basket, so it can stay "sold out" while it is on the shelf.
   - Options:
     - (a) run lazy expiry before basket writes, the quote and catalogue stock reads;
     - (b) schedule the command every minute from Phase 6;
     - (c) both.
2. **KI-044 (owner and Architect):** a per-customer cap on open orders. It needs a new 409 code, so a contract change.
3. **KI-045 (owner):** whether Staff keep the view of all saved addresses (with KI-041, the address audit).
4. **Contract v0.4.1 (Architect, frontend acknowledges).** Remove the 501 `not_implemented` entries from the nine operations, and add the agreed 400 `basket_empty` to `POST /delivery/quote` in the generated file. `not_implemented` stays in the code enum. Proposed change-log row:

   > | 2026-12-18 | **v0.4.1** (no path, field or success shape changed): every v0.4.0 endpoint is built, so **501 `not_implemented`** is removed from all nine checkout operations; `not_implemented` stays in the `ProblemDetail.code` enum (unused). The generated contract gains the agreed **400 `basket_empty`** on `POST /delivery/quote` (C-5, CD-9: already in the table and already sent). Regenerate types; no frontend code change expected | CD-7 fulfilled; Architect agreement; frontend acknowledged |

5. **KI-040 (Architect):** the CD-10 proposal for the quote to re-check the fast radius. **KI-041 (owner):** the address audit.

## 6. Known limitations and notes

- **Dev server in CI:** the Real-stack job runs Django's development server with production settings (an existing pattern). Real hosting is Phase 8.
- **Restrict the Maps key:** the Google Maps server key must be limited to the Geocoding and Routes APIs and the server's IP addresses (Phase 8 checklist).
- **Expiry clock:** expiry and the payment window use the application server's clock. Clock differences between several servers are a Phase 7 and 8 note.
- **Test phone numbers:** the tests and the CI script use test numbers in the `+2547990…` and `0711000…` ranges, following the existing smoke script. No SMS is ever sent in tests or CI.
- **Budget re-check:** re-measure the first-view JS budget after PR #16 and this PR are both in `main` (Architect note).

## 7. Merge steps (owner)

1. Read the decisions in §5. None of them blocks merging: the current behaviour is safe (it never oversells), and the open items are recorded.
2. Check that PR #17 shows all checks green on its latest commit.
3. Mark the PR ready for review if it is still a draft, then **Merge pull request → Create a merge commit**. Do not squash or rebase.
4. After merging, the Architect re-measures the JS budget with PR #16, and the v0.4.1 contract change goes in as its own small PR once agreed.
