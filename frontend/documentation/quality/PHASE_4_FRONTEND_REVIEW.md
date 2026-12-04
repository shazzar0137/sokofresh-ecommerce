# Phase 4 Frontend: Independent Review

_2026-11-30 to 2026-12-01. Code reviewed: commit `fe42042` (first implementation) on `feature/phase-4-catalogue-slice`; corrections in `323942c`, `1dc09d3` and the final commit; re-review of `323942c` in §5._

## 1. How the review was run

Six reviewers, each a separate Claude agent that had not written the code, each working in its own copy of the repository with its own ports, against a production build with the stub backend and against the real Django API (development settings, seeded demo catalogue). Each had to report what it ran, with real results, and give findings with severity, file and evidence.

| # | Area | Agent type | Notes |
|---|---|---|---|
| R1 | Frontend architecture and code quality | general-purpose (acting as architect) | The `code-modernization:architecture-critic` agent type failed to load from its plugin (as in Phase 3); a general-purpose agent ran the same brief |
| R2 | UI/UX and design-reference fidelity | general-purpose | Compared full-page screenshots (stub and real Django) with the PDF pages at 1440/1280, 768 and 375 px |
| R3 | Accessibility and responsive design | general-purpose | axe (WCAG 2.2 A/AA + best practice) on 10 page states and the open dialog/listbox; keyboard scripts; contrast computed per colour pair; 9 widths; 200% text |
| R4 | Frontend security | general-purpose (acting as security engineer) | The `code-modernization:security-auditor` agent type failed to load; a general-purpose agent ran the same brief with a hostile stub backend |
| R5 | Testing and coverage | general-purpose | Ran everything twice; hand mutation testing (32 Vitest mutants + 3 Playwright mutants) |
| R6 | Performance and dependencies | `vercel:performance-optimizer` (local review only, no deployment) | Bundle attribution, backend-call counting, LCP/CLS/TBT under 4× CPU and 400 kbit/s |

R5 and R6 stopped once at a usage limit and were resumed from where they stopped (same agents, same copies).

Commands the reviewers reported running (real results): lint and typecheck clean; Vitest 520/520 (R1, R5), coverage 95.2% statements / 91.1% branches; Playwright both projects twice, 232 passed, 0 failed, 0 flaky (R5); real-backend spec 24/24 (R5); production builds made **0** Django calls (R1, proxy log); production check passed at 167.1 KB (R4, R6); `npm audit --omit=dev` 0 vulnerabilities (R4); axe 0 violations (R3).

## 2. Result

**No Critical or High findings in any area.** Every reviewer accepted the Phase 4 frontend for development and listed what to fix first. All Medium findings were fixed or, where a fix is not possible yet, recorded with a reason (§4).

## 3. Findings and what was done

| ID | Sev | Finding (short) | Action |
|---|---|---|---|
| UX-1 | Medium | Add buttons look active; a long notice in each card that never clears; basket page said "Products you add will appear here" | **Fixed.** One shared, re-announced, dismissable notice that clears after 7 s ("X: not added. Online ordering opens soon…"); basket page now says ordering opens soon |
| UX-2 | Medium | Three stacked bars (demo banner above the store's top bar, plus a staff notice repeating it) | **Fixed** (position: demo notice under the top bar, one line). The duplicate text comes from the backend seed's announcement: noted for the backend |
| UX-3 | Medium | Sort control cramped/misaligned on phones | **Fixed.** One row of chips, "Sort by" aligned, scrolls sideways |
| UX-4 | Low | Price/Add row inconsistent between cards | **Fixed.** Phones: price, then full-width Add on every card |
| UX-5 | Low | Misleading category icons (chicken shows a fish) | **Fixed.** Neutral basket for mixed categories |
| UX-6 | Low | Noisy suggestions; no "no matches"; browser clear button | **Partly fixed:** "No product names match. Press Enter to search anyway."; native clear button hidden. Ranking is the backend's search (noted) |
| UX-7 | Low | No Shop / Meal kits links or account entry in the header | Recorded (follow-up; account entry is D-13, Phase 5) |
| UX-8 | Low | "Evening slots" title without evenings | **Fixed:** "Delivery slots" |
| UX-9, UX-10 | Info | ETA range shown before the address (within A-12); badge without old price on mobile (as designed) | Recorded for the owner (A-12 wording); no change |
| ARC-1 | Medium | During an outage longer than 30 s, sections show errors rather than the last good data | **Accepted decision** (P4-F1): stale prices and stock are worse than an honest "unavailable"; recovery verified within ~2 s |
| ARC-2 | Medium | Cache policy untested | **Fixed.** Tests assert the 30 s success and ~1 s failure lifetimes for every fetcher |
| ARC-3 | Low | Demo banner fetched home lists on every page | **Fixed** (from the zones the header already loads); store-level demo flag requested from the backend |
| ARC-4 | Low | Kit with unreadable item still sold; unknown zone mode became "slots"; zone problems unlogged | **Fixed.** Kit marked unavailable and logged; zone dropped and logged |
| ARC-5 | Low | Page with all items dropped lost its page links | **Fixed** |
| ARC-6 | Low | Duplicated pagination/page parsing/cache branches | **Partly fixed:** shared `Pagination` and `readPage`; the `cacheLife` branch stays inline in each cache function, as Next.js requires it to be called there |
| ARC-7 | Low | Two-way dependency between components and the catalogue feature | **Fixed** (tile tones moved into the feature) |
| ARC-8 | Low | Add button lacks item identity for Phase 5 | **Fixed** (`slug`, `kind`) |
| ARC-9 | Low | Placeholders differ from final content | **Fixed** (pay-on-delivery placeholders; hero, see PERF-3) |
| ARC-10, ARC-11 | Info | `resolveAlias` `default` key undocumented (works; `npm run dev` checked); in-memory cache per instance (Railway vs Vercel) | Documented in the architecture doc; hosting decision Phase 8 |
| SEC-1 | Low | Unique URLs → one backend call and one cache entry each | **Fixed** for categories (unknown slug never reaches the products API); unique `q` floods left to edge rate limiting (KI-014) |
| SEC-2 | Low | `/_next/image?url=/api/v1/…` fetched same-origin paths | **Fixed:** `localPatterns: []` + test |
| SEC-3 | Info | Footer links from odd staff values (`mailto:` parameters, empty `wa.me/`) | **Fixed:** links only from valid values |
| SEC-4 | Info | Client `X-Forwarded-For` passes through the rewrite | Already KI-014 |
| SEC-5 | Info | http media origins accepted in production; two different "development" checks | **Fixed** |
| A11Y-1 | Medium | Search/filter results not announced | **Fixed:** page title names the search/category (Next.js announces title changes) |
| A11Y-2 | Medium | Active suggestion highlight 1.18:1 | **Fixed:** 4 px ink bar |
| A11Y-3 | Medium | 360 px + 200% text: sideways scroll, clipped names | **Fixed** and tested (rem-based phone grid, wrapping logo/hero/kit names) |
| A11Y-4 | Low | 6–7 live regions; notices pile up | **Fixed** with UX-1 |
| A11Y-5 | Low | Swahili text without `lang` | **Fixed** for summaries; kit names need a language from the API (recorded) |
| A11Y-6 | Low | Phone touch targets under 44 px | **Fixed** (links `min-h-11` on phones) |
| A11Y-7 | Low | Old suggestions reappear briefly after clearing | **Fixed** |
| A11Y-8 | Low | Kit "was" price 4.50:1 on red | **Fixed** (90% opacity) |
| A11Y-9 | Low | Sort wraps; Add buttons move between cards | **Fixed** with UX-3/UX-4 |
| QA-1 | Medium | Visual baselines from a different Chromium than CI | **Fixed** by design: baselines per environment; CI writes and uploads its own (`visual-baselines-ci`) for committing. Confirmed: the first CI run failed exactly as predicted before this change |
| QA-2 | Medium | No image ever tested end to end; XSS check vacuous | **Fixed:** fixture photo on the allowed test host; e2e checks the optimiser accepts it and refuses another host; XSS check narrowed to the heading |
| QA-3 | Medium | Real-backend spec not in CI | **Not possible yet:** Real-stack CI uses production Django settings, where server-side calls are redirected to HTTPS (KI-022). CI checks the catalogue through the rewrite instead |
| QA-4 | Medium | Mock responses not validated at runtime | **Fixed:** `tests/contract/` validates every MSW response against `openapi.yaml`; self-test proves it catches drift. Finding along the way: the contract allows negative `price_kes` (no minimum), so the frontend mapper is the only guard (noted for the backend) |
| QA-5, QA-6, QA-10 | Low/Info | Surviving mutants (slot-zone minutes, stored slug check, threshold 0) | **Fixed** (tests added) |
| QA-7 | Low | Negative tests relied on fixed waits | **Fixed** (wait for a real call first) |
| QA-8 | Low | Full-page visual diff tolerance is loose | Recorded; prices are protected by functional tests |
| QA-9 | Low | Loading states untested | **Fixed:** e2e with a slow stub answer |
| QA-11 | Info | Topic coverage summary | — |
| PERF-1 | Medium | 2.9 KB budget headroom; TanStack Query and tailwind-merge in first load | **Recorded for Phase 5 budget planning (KI-018):** the app-wide Query provider is required by the architecture for the basket count |
| PERF-2 | Medium | CLS 0.1008 at 360 with demo data + staff notice | **Fixed:** everything above `<main>` arrives in one piece; demo notice one line; re-measured in the re-review (§5) |
| PERF-3 | Medium | Hero `<h1>` swapped after streaming (+0.43 s LCP) | **Fixed:** the `<h1>` is never a fallback; only its text streams |
| PERF-4 | Low | Banner fetches on every route | **Fixed** with ARC-3 |
| PERF-5 | Low | Image `sizes` not matching the grid | **Fixed** |
| PERF-6 | Low | Bricolage variable file preloaded for one weight | **Fixed:** static weight 800, 41 KB → 22 KB |
| PERF-7..10 | Info | Lazy chunks really lazy; caching and dedup good; no new packages; TBT moderate under 4× CPU | — |

## 4. Corrections and verification

Corrections:
- `323942c`: all fixes in §3.
- `1dc09d3`: CI seeds the demo catalogue with development settings, as the backend documents, instead of overriding its production guard; the skip-link test waits for the streamed header (it was flaky once in CI).
- Final commit: re-review items (§5).

Results after all corrections (2026-12-01, this workspace):
- ESLint, TypeScript and contract drift: clean.
- **Vitest: 570 passed** (35 files; coverage 97.2% statements, 93.6% branches, 95.7% functions, 97.8% lines).
- **Playwright: 244 passed, 0 failed, 0 flaky** over two full runs of both projects (44 skips are intentional mobile-project skips).
- Production check: passed, **167.7 KB** initial JS gzip (budget 170).
- Layout shift with the real Django data at 400 kbit/s and 4× CPU: at most **0.063** (home, 360 px, two notices); 0.001–0.047 elsewhere ("good" is below 0.1).
- GitHub Actions on `1dc09d3`: Frontend CI (both runs), Backend CI, Real-stack CI (now including the catalogue checks) and Secret scan all passed.

## 5. Re-review

A fresh agent that wrote neither the code nor the fixes re-reviewed `323942c` in its own copy. Its runs: lint 0 problems, typecheck and drift clean, Vitest 569/569, production check passed (167.7 KB), Playwright 122 passed / 0 failed, plus builds against Django directly and through a 300 ms logging proxy.

| Finding | Verdict | What it verified | Follow-up |
|---|---|---|---|
| UX-1 / A11Y-4 | Fixed | One live region; 0 status elements in cards; clears after 8 s; basket page | — |
| A11Y-1 | Fixed | Titles "Shop" → "Matunda" → "Search: “sukuma”"; route announcer read the title | — |
| A11Y-2 | Fixed | 4 px ink border ≈ 18:1 | — |
| A11Y-3 | Fixed | scrollWidth 360 at 200% text on all three pages | — |
| UX-2 | Fixed | Demo notice under the top bar | Duplicate demo line from the seeded staff announcement: backend note |
| PERF-2 | Partly | One remaining shift of 71 px at 360 when both notices are present (CLS 0.062); cold, slow loads 0.13–0.41 because results pushed the footer | **Fixed further:** `<main>` is at least one screen tall, so streamed sections no longer push visible content; re-measured 0.063 max (above). The notice shift stays (height unknown until settings arrive), within "good" |
| PERF-3 | Fixed | The h1 is LCP at about 330–600 ms cold | A custom staff heading still swaps the text (accepted) |
| SEC-1 | Fixed (Low gap) | No products call for an unknown category | If the categories call itself fails, products are still requested: accepted (the page degrades rather than blocking the shop) |
| SEC-2, SEC-5, ARC-4, QA-2, QA-4 | Fixed | 400 for local and encoded image URLs; origin rules; kit/zone rules; image test both projects; a broken fixture fails 3 contract tests with exact paths | Validator ignores `format: uri`; the stub reuses the same validated fixtures |
| ARC-5 | Partly (Low) | Shop fixed; meal-kits still lost its page links | **Fixed** (same rule on /meal-kits, test added) |
| QA-1 (CI baselines) | **New, Medium** | With `--update-snapshots=missing` and no committed CI baselines, CI wrote new images and passed: the visual check compared nothing | **Fixed:** CI runs with `updateSnapshots: "none"`; a missing baseline is a labelled skip, never a pass; a separate step generates and uploads CI baselines only while none are committed. Verified: CI mode → 9 skipped, no files written; generate step → 9 written |
| js-yaml lockfile | Fine | `npm ci --dry-run --offline` passed; deduped 4.3.2 | — |
| Stacked price/Add on phones | New, Low | Cards about 48 px taller than the design | Accepted deviation (DESIGN_TOKENS.md) |
| Categories before products | New, Low/Info | +300 ms only with a cold cache | Accepted |
| "No matches" hint | New, Low | Not announced | **Fixed** (status region carries the words) |

**Conclusion.** No Critical, High or Medium finding remains open: the one new Medium (CI visual baselines) is fixed and verified, and the remaining PERF-2 shift is within the "good" threshold. **Milestone accepted for development.** Not for deployment: KI-007, KI-012 to KI-015 and KI-022 stay open by design.
