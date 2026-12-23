# Phase 6 Integration Review (WS-5, Project Architect)

_Started 2026-12-18. Plan: `docs/PHASE_6_PLAN.md` §12. **Status: pre-integration checks only.** The integration review itself (real-stack journey, concurrent last-item orders, expiry and release against PostgreSQL, specialist reviews, pass/fail on the exit criterion) starts after WS-3 (PR #17) and WS-4 (PR #18) are merged into `main`._

## 1. Pre-integration checks (2026-12-18)

`main` = `39c74bf` (PR #16, WS-2, merged 2026-12-17).

### 1.1 Approvals (checked in the repository, not taken from reports)

| Item | Record | Status |
|---|---|---|
| Phase 6 plan and workstreams | PR #13 merged 2026-12-16 | Approved |
| A-1…A-7 | D-092 (proposals) → **D-093** (owner approval with six conditions) | Approved; proposals and approval are kept as separate rows |
| Staff MFA approach | Owner chose emailed codes; PR #15 (D-096 after renumbering, §1.4). The authenticator-app PR #14 was closed unmerged at the owner's request on 2026-12-17 | Approved |
| Contract v0.4.0 | Architect review of `8713e35` (CD-1…CD-9 accepted, three fold-ins); owner agreed 2026-12-17 | **Agreed** |

### 1.2 Contract v0.4.0

**Fold-ins verified** on the backend branch at `25149d3`:
- The quote request schema is renamed `QuoteAddressRequest`, so there is no doubled "Request".
- 429 is listed in the CONTRACTS.md table for the Google-calling actions.
- Order references are read case-insensitively, and a duplicate reference is regenerated (unique constraint).

**No drift:**
- `shared/contracts/openapi.yaml` is identical at `25149d3` and at the backend head `8b47a97`.
- The frontend branch head `ee8e37b` carries the same `openapi.yaml` and `CONTRACTS.md` as the backend head (no diff).
- The frontend's generated types come from that file (`api:check` passes, according to the WS-4 report; this review re-checks it after the merge).

**Frontend usability review:** WS-4 built every checkout step against v0.4.0 and raised no contract change. The error wording the backend added as placeholders is now the frontend's (WS-4, D-095).

**Not yet verifiable:** that the backend's real responses match the contract for C-5 to C-9. Placing an order, the race test, status history and order reads are WS-3 Milestones 4–8, not built yet. This is checked in §2 after the merge.

### 1.3 Open PRs and CI (exact heads)

| PR | Head | CI | Merge readiness |
|---|---|---|---|
| #15 WS-1 staff MFA (emailed codes) | `223af4d` | All green. Updated by the Architect on 2026-12-18: `main` merged in, numbers changed (§1.4), and the secret-scan allow-list aligned (§1.5); backend 999 passed locally | **Ready** (GitHub: clean) |
| #17 WS-3 backend checkout and orders | `8b47a97` | Green at Milestone 3 | **Not ready:** Milestones 4–8 to do, including the race-for-last-item exit test |
| #18 WS-4 frontend product page and checkout | `ee8e37b` | Backend "Tests (pytest + PostgreSQL)" fails **by design**: the shared contract describes checkout routes that `main`'s backend does not have yet. Everything else is green | **Not ready:** merge after #17, then merge `main` into it and re-run |

### 1.4 Numbering clash and the numbers now used

Three branches had used the same decision and issue numbers for different things:

| Number | Kept for | Changed |
|---|---|---|
| D-094 | WS-2 JS budget (on `main`) | PR #15's staff-MFA decision → **D-096** (done on `223af4d`) |
| D-095 | WS-4 (PR #18) | none |
| KI-037 | WS-2 frontend residuals (on `main`) | PR #15's email-provider issue → **KI-039** (done). Backend PR #17's KI-037 (quote radius re-check) → **KI-040** (backend session to do) |
| KI-038 | WS-4 frontend residuals (PR #18) | Backend PR #17's KI-038 (addresses not in the audit log) → **KI-041** (done on the backend branch, `077773a`) |
| D-097, KI-042 | Owner's shelf-count decision and its issue (backend branch, `fe00b40`, 2026-12-18) | none |

**Next free numbers:** D-098 and KI-043 (updated 2026-12-18; the frontend branch uses nothing above D-095 / KI-038). Any session adding a decision or issue first checks `main` **and** the open Phase 6 branches.

### 1.5 Secret scan across branches

- The secret scan checks the history of **every** branch (`fetch-depth: 0`). Commit `1654792` on the WS-4 branch holds two made-up `Idempotency-Key` UUIDs in mock tests, and gitleaks reported them as possible API keys.
- WS-4 allow-listed them in `.gitleaks.toml` (`ba8b04a`). Other branches without those two lines fail the scan for that branch's commit, which is why PR #15 went red at `7e27c75`.
- The same two lines were added to PR #15 (`223af4d`). A local gitleaks 8.30.1 run with the repository's settings reports no leaks.
- PR #17 added the same two lines (checked at `fe00b40`: present, secret scan green).

### 1.6 Progress update (2026-12-18, later)

- **PR #15 was merged** on 2026-12-18 (`main` = `01b1c82`).
- **WS-3, PR #17 at `fe00b40`:**
  - `main` merged in;
  - Milestone 4 done: holds, release and expiry (A-2, A-3, A-5), its review fixes, and the D-097 shelf-count rule;
  - all CI green.
  - Next: Milestone 5 (placing orders), then Milestone 6 (the race-for-last-item exit test).

  This review has **not** yet verified Milestone 4's behaviour itself. That is done in §2, against PostgreSQL, after the merge.

### 1.8 Decisions on the WS-3 report §5 (2026-12-18)

Numbers reserved here: **D-098** (owner) and **D-099** (Architect). The WS-3 session records both rows in `02_DECISIONS_AND_CHANGES.md` when it builds them. Next free numbers are then **D-100** and **KI-046**.

**D-098: owner decisions (2026-12-18)**

| Issue | Decision |
|---|---|
| KI-043, expired pay-now holds | **Option (a):** return overdue holds lazily before basket add/change, the delivery quote and catalogue stock reads, so correct stock never depends on a scheduler. A scheduled `expire_unpaid_orders` becomes a **Phase 8 deployment requirement**. |
| KI-044, open-order cap | **Yes, cap at 5** open orders per customer, as a store setting the owner can change in admin. |
| KI-045, staff view of saved addresses | **Only through orders.** The saved-address admin is removed. Staff see the address copy and map link on each order. |
| KI-041, address audit | **Log the change, not the address:** who, when, which address id, and created/changed/deleted. The street, landmark, pin and place id are not copied into the log. |

**D-099: Architect decisions**

1. **Contract v0.4.1** (one version, adopted by the frontend once). There are no changes to paths, fields or success responses.
   - Remove **501 `not_implemented`** from the nine checkout operations. The code stays in the enum, unused.
   - **C-5 quote:**
     - the generated file gains the agreed **400 `basket_empty`** (CD-9);
     - it also gains **422 `address_outside_zone`** (**CD-10 accepted**, KI-040). The quote re-checks the fast radius exactly as placement does, so a quote never promises what placement refuses. The body is the same as C-7's.
   - **C-7 place order:** new **409 `too_many_open_orders`** (KI-044).
     - **Open** means `awaiting_payment` and not yet overdue, plus `confirmed`, `preparing` and `out_for_delivery`.
     - It is checked **after** the idempotency replay (a retry still gets its original order) and **before** the other 409s. It is counted while the customer's basket row is locked, so two parallel placements cannot both slip under the cap.
     - The body adds `limit` and `open_orders`, and carries fresh totals like every 409.
   - **Store setting** `max_open_orders`: default 5, range 1–20, editable in admin.
   - **Frontend action:** regenerate types; show `too_many_open_orders` with a link to the order list; handle `address_outside_zone` on the quote step the same way as at placement.
2. **KI-043 build note:** catalogue lists are the busiest read. Lazy expiry there must be a cheap indexed check that writes only when something is overdue, uses `skip_locked`, and runs at most once every ~30 s per process (cache key), so shop pages never queue behind it.
3. **Compare-and-set as a second oversell guard:** not required. The locked rows are the guard, proven by the race test and the negative control. It stays recorded as a possible hardening.

**Where it is built:** in PR #17, which is still a draft. It is then one reviewed backend PR and one contract version for the frontend. The decision work gets its own focused review before hand-over.

### 1.9 Check of the WS-3 report after D-098/D-099 (2026-12-22)

PR #17 head `de169ce`. The Architect checked the code and CI directly, not the report alone.

| Item | Found in code | Status |
|---|---|---|
| KI-043 lazy expiry (D-098 a) | `apps/orders/lazy_expiry.py`: one indexed EXISTS, then `expire_overdue()` with `skip_locked`. Called before basket add/change (`basket/views.py`) and before the quote and placement (`orders/views.py`). Catalogue reads are limited by a 30 s interval per process (`catalogue/views.py`, four views). Failures are logged and never break the request | Addressed |
| KI-044 cap of 5 (D-098) | `StoreSettings.max_open_orders` (admin). `placement.py` refuses with 409 `too_many_open_orders`, body has `limit` and `open_orders`. The documented order puts it first among the 409s | Addressed |
| KI-045 addresses only via orders | `delivery/admin.py` registers only `DeliveryZone` and `DeliverySlot` | Addressed |
| KI-041 change-only audit | `delivery/services.audit_address()` on create/update/delete; ids only; test `test_address_audit.py` | Addressed |
| Contract v0.4.1 (D-099, incl. CD-10) | Commit `b310006` | Built; the contract re-check against the frontend is done at integration |
| CI | All checks green except pip-audit (Pillow, below) | OK once PR #19 is in `main` |

Not yet verified by the Architect: behaviour against PostgreSQL and over HTTP (§2, after the merge).

### 1.10 D-100: Pillow CVE-2026-137940 (owner, 2026-12-22)

**Owner decision:** treat it as an open backend security-maintenance item, with no dependency change now. Number **D-100** is reserved here. The WS-3 session adds the row in `02_DECISIONS_AND_CHANGES.md` and sets KI-047 to "open, maintenance".

**Facts checked:**
- pip-audit on the PR #17 lock reports exactly one finding: `pillow 13.0.0 CVE-2026-137940`, with no fix version.
- Pillow is used only in `apps/catalogue/images.py` (`Image`, `ImageCms`, `ImageOps`). `ImageMath` is not used anywhere.

**Change:** PR #19 (`8ecb98d`). pip-audit ignores **only** this ID, with a comment giving the reason, D-100 and a review date of **2027-01-15**. All CI checks are green.
- Checked locally: pip-audit passes with the flag ("1 ignored") and still shows the finding without it.

**Follow-up:** upgrade Pillow and remove the flag when a fixed release appears, or review again by 2027-01-15.

Next free numbers: **D-101**, **KI-048**.

### 1.7 Working copies

Implementation sessions must not edit the same shared working copy at the same time (plan §9). The Architect works in its own cloud copies. Owner to keep WS-3 the only implementation session in the shared working copy until it hands over.

## 2. Integration review

**Reviewed:** `main` = `fba4d1e` (all Phase 6 PRs merged), 2026-12-23. **Fixes:** PR #20 (`fix/phase-6-integration-review`), not merged. Short version: `docs/PHASE_6_COMPLETION_REPORT.md`.

### 2.1 How it was tested

Everything ran in one cloud workspace with PostgreSQL 16. The storefront ran as a production build (`next start`) in front of Django with its **production settings**. SMS codes, Google and Turnstile were stand-ins. No real key, message or payment was used.

| Suite on `fba4d1e` | Result |
|---|---|
| Backend (pytest, PostgreSQL) | 1430 passed |
| Real-stack smoke | 63 of 63 |
| Real-backend browser suite | 11 passed |
| Contract file regenerated; frontend types check | identical; passes |
| GitHub CI | all checks green |

### 2.2 Stock, concurrency and idempotency over real HTTP (Architect's own scripts)

| Check | Result |
|---|---|
| 10 customers, last unit, all 10 requests in flight together | 3 of 3 runs: one order, nine `out_of_stock`, stock 0, one reservation, history adds up |
| Last units wanted by kits and loose items together | One winner, stock 0 |
| Last place in a delivery slot, 8 different products | 2 of 2 runs: one winner, seven `slot_full`; a loser can choose another slot and order |
| Overdue order: 3 expiry commands, a cancel and 4 quotes at once | Stock came back once; running it again changed nothing |
| 6 staff cancels at once; cancel against deliver | One action wins; stock matches the result |
| Same press sent 6 times at once | One order (one 201, five 200); a late retry returns the same order |
| Same key, different request | 422 |
| Price changed before placing | 409 with the new total, nothing ordered or held; accepted total then places |
| Price changed after placing | The order keeps its price |
| Hold time | 30 minutes exactly; an order inside its time is not expired |
| Another customer's address or order | 404 or 422; signed out 401 |
| Open orders | Five allowed, the sixth refused, also when sent in parallel |

### 2.3 Through the actual storefront (Chrome, real backend)

All on the fixed build (PR #20): price change, accept and double press gives one order at the new price; sold out at the last moment keeps the basket and names the item; a delivery-slot order with pay now; tracking shows Being packed, On the way and Delivered as staff move the order; an unpaid order past its time, then expired; a lost answer followed by a reconnect opens the one order placed; a second open tab on a shared phone shows nothing of the last customer. Only the ordinary checkout and the lost-answer case are permanent tests in Real-stack CI; the others were run once for this review.

### 2.4 Independent reviewers (separate questions, read-only)

| Question | Reviewer | Outcome |
|---|---|---|
| Can stock or slots be oversold or released twice? | Concurrency (code-reviewer) | No path found. 1 Medium (weak test), 2 Low |
| Can one customer see or change another's data? | Security (security-auditor) | 3 Low |
| Does checkout tell the truth in every contract answer? | Contract and behaviour (general-purpose) | 3 Medium, 6 Low |
| Can it be completed by keyboard, screen reader, small screen? | Accessibility (general-purpose) | 3 Medium, 2 Low |
| Why are pages over 170 kB, and is it fixable? | Performance (performance-optimizer) | §2.6 |
| Do the fixes in PR #20 work and break nothing? | Re-review (code-reviewer, by reading; it could not run tests) | 1 Medium, 5 Low |

No Critical or High finding from any of them.

### 2.5 Findings

| ID | Severity | Finding | State |
|---|---|---|---|
| I-1 | Medium | After a lost answer, a reconnect replaced "We couldn't confirm your order" with "Your basket is empty" | Fixed, PR #20 |
| I-2 | Medium | After a lost answer, a 401, 403 or 429 said "Nothing has been ordered", which could be untrue (also after changing a choice: re-review) | Fixed, PR #20 |
| I-3 | Medium | A returning connection reset the current checkout step | Fixed, PR #20 |
| I-4 | Medium | Missing-pin error silent on the first press; focus lost on busy or replaced buttons | Fixed, PR #20 |
| I-5 | Medium (test) | The last-slot race used one product, so the stock lock hid the slot lock. With the slot lock removed the old test still passed 6 of 6; the new one failed every run | Fixed, PR #20. The product itself was correct |
| I-6 | Low | NUL character in an order reference or slot zone answered 500 | Fixed, PR #20 (404 and 422) |
| I-7 | Low | Deleting a zone in admin listed saved address text, against D-098 | Fixed, PR #20 |
| I-8 | Low | Second checkout tab on a shared phone kept the last customer's address | Fixed, PR #20 |
| I-9 | Low | Overdue unpaid order still said the items are held; wording told customers to remove an address or cancel an order, which no screen allows; wait time of a 429 not shown | Fixed, PR #20 |
| I-10 | Low | Baskets were combined at sign-in before overdue holds came back; slot cut-off read before the slot lock | Fixed, PR #20 |
| I-11 | Low | Contract file did not list the 404 of the order list; key rule text narrower than the (safe) client behaviour | Fixed, contract v0.4.2, text only |
| I-12 | Low | 401 while loading addresses or a quote shows an error without a sign-in link | Open, **KI-049** |
| I-13 | Low | Moving the pin gives little visible feedback; axe does not cover every checkout step | Open, **KI-049** |
| I-14 | Low | Next.js to Django connection reset 7 times while the test machine was overloaded; not seen again in about 2,300 requests. A repeated order press is safe | Open, Phase 8 host check, **KI-050** |

### 2.6 JavaScript size (O-13: 170 kB stays the target)

Measured as plan §7 says (Brotli-11, 360 px, until 3 s idle). The new-address and order-page figures were measured locally, signed in, just before the last small text change of PR #20 (which added about 0.1 kB to `/checkout`); the others are from CI on its final commit `36d7bec`.

| Page | `main` | PR #20 | Against 170 |
|---|---|---|---|
| `/`, `/shop`, `/meal-kits`, product | 164.6 | 164.7 | Within, enforced by CI |
| `/basket` | 171.0 | 169.8 | Within, **now enforced by CI** |
| `/orders` | 177.3 | 166.3 | Within, **now enforced by CI** |
| Order page | not measured | 168.2 | Within (signed in, local measurement) |
| `/checkout`, saved address | 183.4 | 173.7 | **3.7 over** |
| `/checkout`, new address | 198.9 | 189.3 | **19.3 over** |
| `/sign-in` | 214.1 | 203.0 | **33.0 over** |

**Why they were heavy:** every page preloaded the shop's code through its header and footer links (about 11 kB, removed in PR #20); `/sign-in` carries a form library and a validation library (about 33 kB); the new-address form opens the map code (about 16 kB) at once.

**Is 170 practical? Yes, on all of them,** so no permanent higher limit is needed. The remaining steps change sign-in and checkout code, so they belong in their own PR and not in this review. The figures below are the reviewer's estimates, not measurements.

| Page | Next step | Expected |
|---|---|---|
| `/sign-in` | Plain validation in place of the two libraries | about 168 |
| `/checkout`, saved address | Load later steps when needed; share the query code | about 166 to 170 |
| `/checkout`, new address | As above, and open the map on a tap ("Set the pin on the map") | about 166; without the tap about 182 |

**Proposed temporary exceptions (owner decides; none is in force):**

| Page | Temporary limit | Reason | Target and time |
|---|---|---|---|
| `/checkout`, saved address | 174 kB | Three more steps of code | 170, before Phase 7 adds payment |
| `/checkout`, new address | 190 kB | Map code | 170, before Phase 7; needs the owner's choice on the map tap |
| `/sign-in` | 204 kB | Form and validation libraries | 170, before Phase 7 |

If agreed, CI can hold each page at its temporary limit so it cannot grow meanwhile. Until then CI only reports these two pages.
