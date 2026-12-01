# Phase 4 Integration and Quality Gate Review

_Date: 2026-12-02. Reviewer role: Principal Architect, TPM, independent QA lead and integration reviewer (Claude). Scope: Phase 4 catalogue slice as one system: backend on `main` (PR #4, `e9c9183`) + frontend PR #5 (`feature/phase-4-catalogue-slice`, `353a92d`) + corrections PR #6 (`fix/phase-4-integration-review`, into PR #5's branch)._

## 1. Summary

Under development settings both applications worked together for all 13 required flows. Under **production settings** they did not: the storefront showed only error messages, because the Next.js server's plain-http calls to Django received Django's HTTPS redirect (KI-022). CI could not see this because the Real-stack smoke test never checked what the pages displayed. Two High defects were found: this one, and a 500 error when staff saved a product that already had a photo. Both are now fixed, along with two more High test-coverage gaps and the Medium items. The owner decided D-061 and D-062. Section 11 gives the recommendation.

## 2. Architecture verification

| Rule | Result | Evidence |
|---|---|---|
| Django owns rules and data; only Django touches PostgreSQL | Verified | Frontend has no DB driver or connection string; all data via `/api/v1` (r1) |
| Next.js owns presentation; prices, stock and fees come from the backend | Verified | Mapper only drops invalid values; new Playwright test compares each `/shop` card's price and stock with the API (real backend, production settings) |
| Catalogue and inventory separated | Verified | `apps/catalogue` vs `apps/inventory`; stock only through `inventory.services` (locked), append-only history trigger |
| Store settings and delivery zones consistent | **Fixed** (ARC-2, ARC-4) | Free-delivery promise only when all paid zones agree; demo zones follow D-033 per-zone choice (D-062) |
| Admin secure | Verified, with KI-007/KI-013 still blocking deployment | Login limits, audit log, permission sync; BSEC-1 and BSEC-5 fixed |
| No premature Phase 5 work | Verified | Add buttons only show a "ordering opens soon" notice; no basket, sign-up or checkout code |
| D-055 | Verified implemented | accounts migrations 0004–0005, tests |
| Pending decisions | D-056 (backend choices) still awaiting the owner; D-058 items KI-013, KI-023 open; KI-022 now decided (D-061) | `02_DECISIONS_AND_CHANGES.md` |

Filesystem and GitHub: `origin/main` = `e9c9183` (PR #4 merged); PR #5 open at `353a92d`; nothing uncommitted overlooked; contract `shared/contracts/openapi.yaml` regenerated and byte-identical; generated frontend types match (`npm run api:check`); no secrets found in the diff or by gitleaks in CI.

## 3. Integration results

| Area | Development settings | Production settings (before fixes) | After fixes |
|---|---|---|---|
| Server-rendered catalogue sections | PASS | **FAIL**: every section showed its error state (301 to https) | PASS (D-061) |
| Browser calls through the rewrite | PASS | PASS only behind an edge that sets `X-Forwarded-Proto` | Unchanged; edge requirement documented (KI-014) |
| Rate limit for server-rendered pages | Shared visitor bucket (600/min for all visitors together) | Same | Own `catalogue_storefront` bucket (6000/min), keyed by a shared secret |
| Admin product save with existing photo | **FAIL**: 500 | **FAIL** | PASS (BSEC-1) |
| Images in the storefront | Shown in `next dev` only; production builds need https media | — | Production refuses a non-https `DJANGO_MEDIA_URL`; storage still KI-023 |

## 4. End-to-end results (real stack, no mocks)

My own run: fresh database, no seed, Django admin in real Chrome, `next start` production build.

| # | Flow | Result |
|---|---|---|
| 1 | Create category (admin) | PASS |
| 2 | Create product, English + Swahili | PASS |
| 3 | Upload image | PASS (stored, re-encoded, API absolute URL + alt). Production build shows the tile instead of the photo because local media are http (KI-023) |
| 4 | Assign category and source | PASS |
| 5 | Set price 85, was 100 | PASS (card: KES 85, struck 100, "Save 15%") |
| 6 | Set inventory | PASS (service form, movement recorded) |
| 7 | Homepage | PASS |
| 8 | Real API products on home | PASS |
| 9 | Categories | PASS |
| 10 | Search English/Swahili/typo | PASS (cabbage, kabichi, nyanya, "tomatos") |
| 11 | Meal kits | PASS (kit price, separate price and saving from API) |
| 12 | Delivery area | PASS (fast and slot zones; inactive zone hidden) |
| 13 | Correct info after choosing | PASS (fee, threshold, time; remembered after reload) |

Negative cases, all PASS: inactive product (gone from shop and search; detail 404; kit containing it hidden), out of stock ("Sold out", Add disabled; kit not available), missing image (tile), invalid prices (refused by admin validation and by database CHECK constraints when inserted with raw SQL), empty catalogue (empty-state messages), API down (per-section error with retry; recovers within seconds), inactive zone (not listed).

Production settings: the same customer steps failed before the fix (r2 step table) and pass after it. Evidence: `real-stack-smoke.sh` passed with production Django and `next start`, with all checks passing, including the new rendered-content checks; real-backend Playwright 7 passed.

## 5. Test evidence (after corrections, commit `0b9e419`)

| Suite | Result |
|---|---|
| Backend pytest (PostgreSQL 16) | **663 passed** (664 after the re-review fixes), branch coverage 97%; ruff clean; `makemigrations --check` clean; contract unchanged |
| Frontend lint, typecheck, `api:check` | Pass |
| Frontend Vitest | **584 passed**; coverage 97.18% statements / 93.54% branches / 95.73% functions / 97.78% lines |
| Frontend build + `check:production` | Pass; 167.7 KB / 170 KB first-load JS; storefront key not in browser files |
| Playwright (stub backend) | **116 passed, 34 skipped** (skips: CI-only visual baselines KI-016 and opt-in projects) |
| Playwright visual, local baselines | 9 passed |
| Real stack, production settings: smoke | All checks PASS |
| Playwright real-backend, production settings | 7 passed |
| `npm audit` / pip-audit | 0 vulnerabilities / clean |
| Schemathesis (r5) | 2,597 cases, no failures in the response bodies |
| axe (r4) | 0 violations across 56 scans |

**Mutation checks**: each fix was broken on purpose to confirm a test fails, and each one did. The mutations were: storefront key branch removed; empty-key comparison; `round()` instead of floor for discounts; Swahili search arm removed; image-validator fix removed; price changed by +10 (caught by the real-backend price comparison); `X-Forwarded-Proto` removed (6 smoke checks failed). An earlier reviewer (r6) ran 33 mutants and 26 were killed; the gaps it found were closed (QA-4, QA-6, QA-7).

GitHub CI on `0b9e419`: all green (§9).

## 6. Reviewer participation

| # | Review | Agent | Notes |
|---|---|---|---|
| r1 | Overall architecture | general-purpose | The dedicated `code-modernization:architecture-critic` type failed to load, so a general-purpose agent took its place |
| r2 | Frontend/backend integration | general-purpose | Interrupted by the usage limit; resumed after the reset and completed |
| r3 | Backend security and database | general-purpose | The dedicated `code-modernization:security-auditor` type failed to load |
| r4 | Frontend security and accessibility | general-purpose | |
| r5 | API contracts | general-purpose | Interrupted by the usage limit; resumed and completed |
| r6 | Test completeness | general-purpose | Interrupted by the usage limit; resumed and completed |
| r7 | Performance and maintainability | `vercel:performance-optimizer` | Local only; no Vercel calls |
| RR | Re-review of the corrections | general-purpose | See §8 |

Every reviewer worked in its own worktree, database and port range, did not write the code, and was told not to trust the completion reports. My own E2E run (§4) is the Architect's verification, not an independent review.

## 7. Findings and corrections

High:

| ID | Finding | Status |
|---|---|---|
| ARC-1 / INT-2 | Storefront empty under production settings (server calls redirected to https) | **Fixed**: D-061. The server client sends `X-Forwarded-Proto: https` and the storefront key. Regression coverage: smoke rendered-content checks, real-backend Playwright in CI, unit tests |
| BSEC-1 / INT-1 | Admin save of a product with an existing image → 500 | **Fixed**: already stored files are skipped by the validator; 6 admin tests (4 failed before the fix) |
| QA-1 | Real-stack smoke never checked rendered content | **Fixed**: smoke §8 checks the shop, home and meal-kits pages for error states and for the API's cheapest price |
| QA-2 | Real-backend spec not in CI | **Fixed**: runs in Real-stack CI with `E2E_SIMULATE_TLS_EDGE=1` |

Medium:

| ID | Finding | Status |
|---|---|---|
| A11Y-1 | 200% text clipped prices on cards | Fixed: rem-based grids; new 200% tests at 768/1024/1280 |
| ARC-2 / API-2 | Store-wide free-delivery promise contradicted zone thresholds | Fixed: shown only when every paid zone agrees |
| ARC-3 / API-1 | Demo prices not marked on cards | Fixed: "Sample price (demo data)" |
| ARC-4 | Fast/slots by per-zone mode vs the 42 km rule | Decided by D-062; demo zones corrected |
| ARC-5 | PROJECT_STATE contradictions (merge states, `main` hash) | Fixed in this update |
| PERF-1 | No stale-while-revalidate in the production cache handler; comments overstated it | Documented (CONTRACTS F-9); planned change in Phase 5 |
| PERF-2 | One shared bucket for all server-rendered traffic (DoS) | Partly fixed by D-061 (own bucket, 10× limit); the rest is KI-027 (RR-1) |
| QA-3 | Real-backend spec did not compare prices | Fixed |

Low (fixed): ARC-6/API-3/PERF-3 slug length 80; FSEC-1 cross-spawn 7.1.2; FSEC-2 bidi controls stripped; A11Y-2 wa.me link; BSEC-5 audit-log search 500; BSEC-6/INT-4/ARC-7 https media URL required; BSEC-7 weak hash-key values refused; API-10 trust-strip fallback; QA-4/6/7 tests; INT-9 test regex; PERF-10 contract path; API-15 ADR-0004 version.

Low, still open (recorded in `03_PENDING_WORK.md`):
- BSEC-2 (ICC profile kept);
- BSEC-3 (extension taken from the file name);
- BSEC-4 (permission sync re-grants removed permissions);
- BSEC-8 (purge vs long windows);
- BSEC-9 (blank-value DB rules);
- A11Y-3 (404 button at 360 px / 200%);
- A11Y-4 (kit Swahili name unused, = API-9);
- INT-3 (dropped images not logged);
- INT-5 (count includes dropped items);
- INT-6 (kit containing an invalid-price product);
- INT-7 (hard-coded search tips);
- INT-8 / FSEC-3 (error wording);
- API-4 (MSW mock differences);
- API-5 (q trimming vs contract);
- API-6 (error responses undocumented);
- API-7 (discount 0);
- API-8 (FB-1 minimums);
- QA-5 (cache behaviour mocked);
- QA-10 (CI visual baselines, KI-016);
- QA-11 (coverage gaps);
- QA-12 (budget);
- PERF-4..8.

Info items need no action.

## 8. Re-review of the corrections

An independent general-purpose agent re-reviewed the diff `353a92d..0b9e419` in its own worktree. It reverted each fix in turn and confirmed that the tests failed. It ran: backend 663 passed; lint, typecheck and 584 Vitest passed; a build with the key set, after which the key and header name were absent from every build file; production-settings smoke, all PASS; real-backend Playwright 7 passed; responsive tests 16 passed. It found no Critical or High issues.

| ID | Severity | Finding | Action |
|---|---|---|---|
| RR-1 | Medium | The storefront bucket is shared by all server-rendered traffic. Unique `/shop?q=` searches bypass the 30 s cache, so one client can exhaust the bucket. With a lowered limit, every visitor's sections then showed "Too many attempts" | Recorded as **KI-027**, a deployment requirement with KI-014: a per-visitor limit at the edge. The D-061 wording now states the limit. Not a Phase 4 exit blocker: nothing is deployed, and the limit is 10× the previous shared value |
| RR-2 | Low | Key whitespace was trimmed on one side only; a mismatch was silent | **Fixed**: Django strips the key too, and logs (without the value) when a key is sent but refused; new test |
| RR-3 | Low | `X-Forwarded-Proto: https` is sent whatever the scheme, so an http backend on a public address would carry the key in clear text | Recorded in KI-027: `BACKEND_ORIGIN` must be on a private network or use https (Phase 8) |
| RR-4 | Low | A comment in `page.tsx` contradicted the code | **Fixed**: the comment now states the trade-off |

After these fixes: backend 664 passed; ruff clean; frontend lint and typecheck pass.

## 9. CI

The corrections branch runs Frontend CI, Backend CI, Secret scan and Real-stack CI. Real-stack CI now also generates a per-run storefront key, which is masked, renders pages and runs the real-backend Playwright spec. On `0b9e419` everything passed on GitHub:
- Frontend CI: lint, types, contract, unit, build; Playwright with axe; npm audit.
- Backend CI: ruff, pytest with PostgreSQL, pip-audit.
- Secret scan (gitleaks).
- Real-stack CI: all 32 smoke checks PASS and 7 real-backend Playwright tests passed. The storefront key is shown as `***` in the logs.

The re-review fix commit is re-checked on PR #6.

## 10. Security, accessibility and risks

- **Security:**
  - The storefront key is compared in constant time.
  - A wrong or missing key counts as an ordinary visitor.
  - The key is server-only, enforced by the production build check.
  - Production refuses weak keys.
  - Trusting `X-Forwarded-Proto` remains safe only if Django is reachable solely from the Next.js server and the edge overwrites the header. This is a KI-014 deployment blocker.
  - Still blocking deployment: KI-007 (admin MFA), KI-013 (admin static files), KI-014 (client IP and proxy topology), KI-023 (media storage), KI-027 (per-visitor limit for storefront pages; private backend hop).
- **Accessibility:** axe has 0 violations. The 200% text issue is fixed. WebKit, real-device and screen-reader checks are still open (KI-016).
- **Risks:**
  - The first-load JS budget has about 2 KB left for Phase 5 (KI-018).
  - The production cache has no stale-while-revalidate (PERF-1).
  - The free-tier and hosting choices are deferred to Phase 8.

## 11. Final recommendation

| Exit criterion | Met |
|---|---|
| Homepage shows real data; shop shows real products | Yes, under both development and production settings (after D-061) |
| Search, category filtering, meal kits, delivery-area selector | Yes |
| Prices and stock come from the backend | Yes; the price and stock comparison with the API runs in CI |
| Django admin supports staff management | Yes (photo-save defect fixed) |
| Responsive at 360/768/1280; accessibility checks | Yes; 200% text fixed; axe 0. WebKit and screen-reader checks are still open (KI-016) |
| OpenAPI and types in sync | Yes |
| Tests and CI pass | Yes |
| Independent reviews complete; Critical/High resolved | Yes; no Critical or High open |
| Docs and PROJECT_STATE accurate | Yes (updated 2026-12-02) |

**Recommendation: Phase 4 passes the quality gate for development.** The owner should merge PR #6 into `feature/phase-4-catalogue-slice`, then PR #5 into `main`. Phase 5 should start only after the owner's explicit go-ahead.

**Not approved for deployment.** Deployment is blocked by KI-007, KI-013, KI-014, KI-023 and KI-027.

**Phase 5 dependencies:**
- the basket API and frontend basket, within the ~2 KB JS budget left (KI-018);
- staff MFA (KI-007);
- the atomic throttle for the other scopes (KI-024);
- Turnstile and an SMS budget before real SMS (KI-012);
- a CSP decision before the sign-in screens (KI-015);
- stale-while-revalidate (PERF-1);
- FB-1 to FB-5.
