# Phase 6 WS-3 backend: completion report

_2026-12-18, updated 2026-12-22 (D-098/D-099 built). Branch `feature/phase-6-backend`, draft PR #17 (base `main`). Written by the WS-3 backend session; reviews by four independent specialist agents that did not write the code._

## 1. Result

Checkout and orders work end to end on the backend, and the Phase 6 exit criterion passes:

- **Race for the last item:**
  - In the test suite: 10 customers, real threads and database connections, CSRF on, a test-only gate that proves every request queued at the stock lock. Exactly one order, nine `out_of_stock`. **20 of 20 runs** pass.
  - A deterministic negative control finds several winners on every run. Removing the real stock lock makes the race test fail.
  - **Over real HTTP in Real-stack CI** (`next start` → Django, production settings): ten customers sign in for real and all ten orders are in flight together. One order wins, nine get `out_of_stock`, stock is 0 and the history adds up.
- **Every contract endpoint is built (v0.4.0, now v0.4.1):** addresses (C-1…C-4), quote (C-5), slots (C-6), place order with idempotency (C-7), the order list (C-8) and order detail (C-9). Store settings show the payment hold (C-10). The generated contract changed only as v0.4.1 agreed (D-099).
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
| Backend tests | **1430 passed** (local, PostgreSQL 16, 2026-12-22, after D-098/D-099 and the focused review fixes; was 1394 at M8). CI pytest on every push |
| Race test | 20/20 runs each time; the QA reviewer ran it 3 more times (32 passed each, about 32 s) |
| Real-stack HTTP race | Passed in CI on `d796eaf` and `fdfc079` (0.29 s for 10 parallel orders); the overlap evidence was added after the QA review |
| Coverage (QA reviewer, `coverage` on orders/delivery/inventory) | 93% with branches; the remaining gaps are listed in the QA findings and mostly closed in M8 |
| Mutation checks (QA reviewer) | 6 asked for, 5 extra. After M8, all 11 are caught: the three that survived (exact hold end in both queries, exact slot cut-off) by the new boundary tests, and (d) by a unit test that pins the history shape (the serializer used to be the only gate). g, h and k were re-checked here after the fix |
| Lint / format | ruff clean |
| Migrations | `makemigrations --check` clean; new migrations (incl. store 0005, 2026-12-22) applied up, down and up again on a clean database |
| Contract | `spectacular --fail-on-warn` output identical to `shared/contracts/openapi.yaml` |
| Frontend (changed only in M2: error messages, types, fixtures) | CI lint, types, contract, unit, build and the first-view budget check green; budget measured locally after merging `main`: 164.5 KB (ceiling 170) |
| CI | All 12 checks green on `fdfc079` (M8). On `210cac3` (D-098/D-099 + review fixes): 11 of 12 green, including the Real-stack HTTP race and Playwright end-to-end (the frontend job was re-run once after the runner timed out installing Chromium); **pip-audit red** only because of the new Pillow advisory (§6, KI-047) |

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

## 5. Decisions (taken 2026-12-18, built 2026-12-22)

The five questions this section raised were decided by the owner (**D-098**) and the Architect (**D-099**, integration review §1.8) and built in this PR before hand-over:

| Question | Decision | Built |
|---|---|---|
| KI-043 expired holds without a scheduler | (a) lazy expiry | `apps/orders/lazy_expiry.py`: one indexed EXISTS; only if something is overdue, `expire_overdue()` (skip_locked, release exactly once). Runs before basket add/change and the quote; on product and meal-kit reads at most once per 30 s per process (`DJANGO_LAZY_EXPIRY_CATALOGUE_INTERVAL_SECONDS`). A failure is logged and never breaks the request. Scheduled `expire_unpaid_orders` = Phase 8 requirement |
| KI-044 open-order cap | 5 per customer, store setting 1–20 | `StoreSettings.max_open_orders` (+ DB CHECK, admin). Open = awaiting payment and not overdue, confirmed, preparing, out for delivery. 409 `too_many_open_orders` after the replay and the 422s, first among the 409s, counted under the basket-row lock, body adds `limit`, `open_orders`, fresh `totals`. Parallel placements at the cap tested |
| KI-045 staff view of addresses | Only through orders | Address admin removed; `delivery.view_address` revoked from Staff and Admin by the role sync |
| KI-041 address audit | Log the change, not the address | Audit entry on create/change/delete: actor, time, action, `Address <public id>`; `changes` empty |
| Contract v0.4.1 / KI-040 (CD-10) | One version, no path/field/success change | 501s removed (enum value kept); quote 400 `basket_empty` and 422 `address_outside_zone` (re-checks county and fast radius like placement); C-7 409 `too_many_open_orders`; `CONTRACTS.md` change log row |

**Focused review of these changes (2026-12-22):** `feature-dev:code-reviewer`, which did not write the code, read the changes (it had no shell; I ran the tests). No critical or high findings. Confirmed and fixed: **M1**, the audit log hid the new address entries from Staff and Admin because the address view permission was revoked; they are now always visible to anyone who can open the audit log (they hold ids only), with a test. **M2**, two catalogue query-count tests failed when run alone because of the process-wide 30 s check; a shared test fixture now keeps the check quiet unless a test opens it (reproduced as failing, then passing). **L1/L2**, stale docstring and "501 until built" comments corrected. **L3**, addresses deleted with their customer are not audited: recorded as KI-046 for Phase 7 account deletion. The reviewer also noted the parallel cap test cannot by itself prove the count is taken under the basket lock; the order is shown by the code and the `test_open_order_cap.py` sequence tests.

Frontend action (D-099, WS-4): regenerate types (done in this PR for `schema.d.ts`, plus a placeholder message), link `too_many_open_orders` to the order list, and handle `address_outside_zone` on the quote step.

## 6. Known limitations and notes

- **pip-audit is red since 2026-12-22 (not caused by this PR, lock file unchanged):** a new Pillow advisory, CVE-2026-137940 (GHSA-rr9w-vmjp-9cg9), an integer overflow in `ImageMath`, affects every Pillow version up to 13.1.0, and no fixed release is listed yet. SokoFresh uses Pillow only in `apps/catalogue/images.py` (`Image`, `ImageCms`, `ImageOps`) and never calls `ImageMath`. `main` will fail the same check on its next run. **Owner decision:** wait for the Pillow fix and upgrade, or temporarily ignore this one ID in CI with a dated note. I have not changed the CI check.

- **Dev server in CI:** the Real-stack job runs Django's development server with production settings (an existing pattern). Real hosting is Phase 8.
- **Restrict the Maps key:** the Google Maps server key must be limited to the Geocoding and Routes APIs and the server's IP addresses (Phase 8 checklist).
- **Expiry clock:** expiry and the payment window use the application server's clock. Clock differences between several servers are a Phase 7 and 8 note.
- **Test phone numbers:** the tests and the CI script use test numbers in the `+2547990…` and `0711000…` ranges, following the existing smoke script. No SMS is ever sent in tests or CI.
- **Budget re-check:** re-measure the first-view JS budget after PR #16 and this PR are both in `main` (Architect note).

## 7. Merge steps (owner)

1. §5 lists the decisions built before hand-over (D-098, D-099).
2. Decide KI-047 (§6): pip-audit is red on every branch because of a Pillow advisory with no fixed release. Either wait for the fix (then upgrade Pillow and re-run), or approve ignoring that one ID in CI with a dated note. Every other check should be green on the latest commit.
3. Mark the PR ready for review if it is still a draft, then **Merge pull request → Create a merge commit**. Do not squash or rebase.
4. After merging, the Architect re-measures the JS budget with PR #16; WS-4 acknowledges contract v0.4.1 and adds the two screens' handling (D-099). Phase 8 must schedule `expire_unpaid_orders`.
