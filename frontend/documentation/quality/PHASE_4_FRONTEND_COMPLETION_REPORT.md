# Phase 4 Frontend: Completion Report (catalogue storefront)

_2026-12-01. Branch `feature/phase-4-catalogue-slice`, pull request #5 (not merged). Independent review: `PHASE_4_FRONTEND_REVIEW.md`._

## Summary

The customer-facing catalogue now runs on the **real Django API**: header, home page in the design's order, shop with search, category filters, sort and pages, meal kits and the delivery-area picker. No catalogue data is hard-coded: every product, price, stock note, kit, zone, fee, time range and store message comes from the API, and invalid values are dropped rather than shown.

**Quality gate: passed for development.**
- Implementation is against FE-01 to FE-12 and contract notes F-9 to F-20.
- Tests were executed locally and on GitHub Actions.
- Six independent reviews and a re-review: no Critical or High finding left open.
- Documentation and PROJECT_STATE are updated.

**Not complete as a shop:** customers cannot order yet. The basket arrives in Phase 5, and until then every Add button says that nothing was added. There is no product detail page yet (FE-07). Not for deployment: KI-007, KI-012 to KI-015 and KI-022 remain open.

## 1. Pages and components implemented

| Area | What exists | Requirement |
|---|---|---|
| Header | Top bar from store settings ("Free delivery over KES 1,500", "Pay on delivery with M-Pesa"); staff announcement; demo-data notice (F-15); logo; delivery-area picker; search with suggestions; basket button (no invented count) | FE-01 |
| Home | Hero (staff-editable heading, area question with the zone's estimate), trust strip, meal kits (3), category tabs and featured products, reasons, one labelled placeholder testimonial in development builds only (D-6), footer from settings | FE-02 |
| Shop `/shop` | Grid 2/3/4/5 columns; Swahili and English names, origin, unit, KES price, old price and discount only when valid, stock note by status, sold-out state; search, category, sort and page in the address; loading, empty (with suggested searches), unknown-category, page-past-the-end and API-error states | FE-03 to FE-06, FE-09 |
| Search | GET form (works before JavaScript), `/search?q=` → `/shop?q=`, keeps the term after search and refresh (UX-5), suggestions (accessible combobox), 1-letter hint | FE-06 |
| Meal kits `/meal-kits` and home section | Kit cards (green, black, red), items with quantities, kit price, separate-items total and saving only when the API reports a saving, sold-out item named, kit not addable then | FE-10, FE-11 |
| Delivery-area picker | Searchable list of zones by county in a dialog (no Maps); fee, "Usually arrives 45–75 minutes after you order" for fast zones, "Delivered in time slots" for slot zones; choice remembered (slug only) | FE-01, FE-30, A-8, A-12 |
| Add controls | Named "Add Tomatoes 1kg to basket"; sold out disabled; until Phase 5 one shared message: "Tomatoes 1kg: not added. Online ordering opens soon…"; basket page says the same | Brief §4G |

Components and their props: `../components/COMPONENTS.md`. Architecture and decisions P4-F1 to P4-F9: `../architecture/FRONTEND_ARCHITECTURE.md`.

## 2. API integrations

| Endpoint | Used by | How |
|---|---|---|
| `GET /api/v1/store-settings` | Header, hero, trust strip, reasons, footer | Server, 30 s shared cache |
| `GET /api/v1/delivery-zones` | Header picker, hero estimate, demo notice | Server, 30 s |
| `GET /api/v1/categories` | Category tabs, page title, category validation | Server, 30 s |
| `GET /api/v1/products` | Home grid, shop (q, category, ordering, page, page_size) | Server, 30 s per query |
| `GET /api/v1/products?q=&page_size=5` | Search suggestions | Browser, same-origin rewrite, TanStack Query |
| `GET /api/v1/meal-kits` | Home section, meal-kits page | Server, 30 s |

Types are generated from `shared/contracts/openapi.yaml` (v0.2.0); no backend type is written by hand. Failures follow F-20: 503 with Retry-After, 429 and network errors show the shared friendly wording for that section only, and the page still returns 200. The frontend's answers to F-9 to F-20, and five requests to the backend (FB-1 to FB-5), are in `shared/documentation/CONTRACTS.md`.

**Verified against the real Django** (development settings, `seed_demo_catalogue --with-store-settings`):
- home shows the seeded products, kits and zones, with the demo notice;
- typo-tolerant search ("sukma") and Swahili search ("nyanya");
- category filter with price sort;
- suggestions through the rewrite;
- fast and slot zones;
- page past the end;
- one product with an uploaded image, through the image optimiser in development.

The opt-in Playwright spec `real-backend.spec.ts` passed 12/12 here and 24/24 in the testing reviewer's doubled run. Real-stack CI, which runs production Django settings, checks the catalogue through the rewrite. Server-rendered calls under production settings wait for KI-022.

## 3. Design-reference fidelity

The reviewer compared full-page screenshots with the PDF at 1440/1280, 768 and 375 px. Section order, typography, colours, backgrounds, card radii, kit colours and tab pills match closely. Deliberate deviations are listed in `../design-system/DESIGN_TOKENS.md` (Phase 4 table), mainly:
- **Owner decisions:** no unconfirmed promises ("Track your order"; no money-back claim until a refund policy exists; no "45 minutes"; no "order by 2pm"); icons instead of emoji.
- **Usability:** stacked price and full-width Add on phone cards.
- **New elements not in the design:** area picker in the header, sort chips, notices.

## 4. Responsive verification

Automated at 360, 390, 768, 1024, 1280 and 1440 px:
- no sideways scroll;
- header arrangement (area picker in the row from 1024 px);
- margins;
- grid columns 2/3/4/5;
- hero sizes;
- card price and button at 320–360 px;
- **360 px with 200% text** (no sideways scroll, no clipped names).

The accessibility reviewer also checked 320, 400, 640, 900 and 1100 px. Layout shift with the real data, throttled to 400 kbit/s and 4× CPU, is at most 0.063 (good is below 0.1).

## 5. Accessibility results

- **axe (WCAG 2.2 A/AA, real browser):** 0 violations on every page state, including the open dialog and the suggestion list.
- **Keyboard:** checked, including the combobox, the dialog's focus trap and focus return, and the skip link.
- **Announcements:** results are announced through the page title; Add messages through one shared live region.
- **Target sizes:** 24 px minimum, 44 px on phones.
- **Contrast:** checked per colour pair; the active suggestion has a 4 px ink bar.

Details and gaps (screen readers on real devices not yet tested): `../accessibility/ACCESSIBILITY.md`.

## 6. Tests executed

All of the following were actually run. Results are from this workspace on 2026-12-01 unless marked otherwise.

| Suite | Result |
|---|---|
| ESLint, TypeScript (`next typegen && tsc`), contract drift (`api:check`) | Clean |
| Vitest: unit, component, integration (Server Components with MSW for Django), runtime contract validation of every mock response, jsdom axe | **570 passed** (35 files) |
| Coverage (thresholds enforced) | 97.2% statements, 93.6% branches, 95.7% functions, 97.8% lines |
| Playwright against the production build and stub backend: catalogue, navigation, accessibility, responsive (incl. 200% text, layout shift), rewrites, visual baselines | **244 passed, 0 failed, 0 flaky** over two full runs of both projects (desktop Chromium, Pixel 7); 44 intentional mobile skips |
| Playwright against the real Django (`E2E_BACKEND_ORIGIN`) | 12 passed |
| Production check (`check:production`) | Passed: initial JS **167.7 KB** gzip (budget 170); no MSW code; no placeholder testimonial; design-system page 404 |
| Hand mutation testing by the testing reviewer | 28/32 Vitest mutants killed and the stub mutant killed by Playwright; tests added for the 4 survivors |
| GitHub Actions on `1dc09d3` | Frontend CI (both runs), Backend CI, Real-stack CI (with catalogue checks), Secret scan: **all passed** |

**Not executed (recorded):**
- WebKit (iOS Safari).
- Real phones and screen readers.
- The real-backend spec in CI (KI-022).
- Visual comparison in CI: needs the CI baselines committed; see the owner steps below.

Local runs used Node 22, because Node 24 could not be installed in this workspace; CI uses Node 24.

## 7. Build results

`next build` succeeds without the backend (verified against a closed port and through a logging proxy: 0 Django calls). Every route is a partial prerender: a static shell with catalogue sections streamed per request. First-load JS is 167.7 KB. The area dialog (≈15 KB) and the suggestion fetcher (≈6 KB) load only when used. Bricolage is now a single-weight 22 KB file.

## 8. Security findings

No Critical, High or Medium findings. The security reviewer used a hostile stub backend:
- **Image optimiser:** refused every internal or look-alike address.
- **XSS:** hostile text in every field rendered escaped; `dangerouslySetInnerHTML` is not used anywhere.
- **Cache:** nothing visitor-specific enters the shared cache.
- **Leakage:** no source maps and no secrets in the client bundles.
- **Dependencies:** `npm audit` found 0 vulnerabilities.

Fixed after review:
- No local image optimisation (SEC-2).
- Unknown categories never reach the products API (SEC-1).
- Safe footer links (SEC-3).
- https-only media addresses outside development (SEC-5).

Controls are listed in `../security/SECURITY.md`. Still open by design:
- KI-014: client IP behind the rewrite.
- KI-015: inline-script CSP.
- KI-022: server-to-server HTTPS and throttle scope.

## 9. Independent reviews and corrections

Six reviewers were run: architecture, UI/UX, accessibility, security, testing and performance. Two of the dedicated agent types (architecture-critic, security-auditor) failed to load from their plugin, so general-purpose agents ran those briefs; this is disclosed in the review report. The re-review was done by a fresh agent. It found one new Medium (CI visual check compared nothing) and one partly fixed item (layout shift); both are now fixed and verified. Every finding, verdict and action is in `PHASE_4_FRONTEND_REVIEW.md`.

## 10. Git commits and GitHub

| Commit | Content |
|---|---|
| `fe42042` | Catalogue storefront against the real API, tests, Real-stack CI checks |
| `323942c` | Corrections from the six reviews |
| `1dc09d3` | CI: demo seed with development settings; skip-link test stabilised |
| (final) | Re-review corrections (CI visual baselines never silently pass, meal-kit page links, announced "no matches", page at least one screen tall), documentation, PROJECT_STATE |

- Pull request: <https://github.com/shazzar0137/sokofresh-ecommerce/pull/5>
- Branch: <https://github.com/shazzar0137/sokofresh-ecommerce/tree/feature/phase-4-catalogue-slice>
- Checks: repository → **Actions**.

Nothing was pushed to `main` and nothing was force-pushed. The backend's commits on the branch were not touched.

### Owner steps

1. **Commit the CI visual baselines (KI-016).**
   - On GitHub, open **Actions → Frontend CI** and select the latest run for this branch.
   - Scroll to **Artifacts** and download **visual-baselines-ci**.
   - Unzip it into `frontend/tests/e2e/__screenshots__/visual.spec.ts/`. The files end in `-ci.png`.
   - Commit them on the branch.

   From then on, CI compares screenshots on every run. Until then, the 9 visual tests show as skipped in CI, with the reason.
2. **Review and merge PR #5:** **Pull requests → #5 → Files changed**, then **Merge pull request** when you're happy.

## 11. Outstanding issues

| Item | Where |
|---|---|
| Customers cannot order yet (basket, Phase 5); no product detail page (FE-07) | Roadmap |
| JS budget headroom ≈2 KB; plan Phase 5 basket code (TanStack Query and tailwind-merge are the largest app parts) | KI-018 |
| CI visual baselines to commit; WebKit, real devices and screen readers untested | KI-016 |
| Server-rendered calls under production Django settings (HTTPS redirect) and throttle scope | KI-022 (owner/Architect with KI-014) |
| During an outage longer than 30 s sections show an error rather than older data (accepted, ARC-1) | P4-F1 |
| Backend requests: price minimums in the contract, store-level demo flag, seed announcement duplicate, suggestion ranking, kit-name language | CONTRACTS.md FB-1 to FB-5 |
| Header links to Shop / Meal kits and the account entry (UX-7, D-13); failed product photos show the browser's broken image rather than the tile | Follow-ups |
| Product photos in production need object storage and `MEDIA_ORIGINS` | KI-023 |
