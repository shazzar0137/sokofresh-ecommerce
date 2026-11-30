# 0014. Backend foundation choices made during the Phase 3 scaffold

- Status: **Accepted** (made under the owner's Phase 3 delegated authority 2026-11-26; confirmed by the owner 2026-11-27, D-052)
- Date: 2026-11-26
- Decided by: Backend Specialist conversation, under the Phase 3 instruction "for ordinary reversible technical decisions within the approved architecture, make the most reasonable decision, document the reasoning and continue"

## Context
ADR-0010 left some choices open ("verify at scaffold"), and building the foundation raised small questions the earlier ADRs did not cover. Each choice below is reversible and stays inside the approved architecture.

## Decisions

| # | Decision | Why | Reversal cost |
|---|---|---|---|
| 1 | **Error format: a small custom DRF exception handler** (`apps/core/exceptions.py`) producing RFC 9457 problem details, instead of drf-standardized-errors | ADR-0010 allowed either. drf-standardized-errors' default format is not RFC 9457; adapting both its formatter and its OpenAPI output would be more code than the ~150-line handler. One dependency fewer | Low |
| 2 | **Validation errors return 422**; malformed JSON returns 400 | Separates "your data is wrong" (show field errors) from "the request is broken" | Low (contract change before any client exists) |
| 3 | **Linter/formatter: ruff** (dev-only tool) | CI needs backend linting (Phase 3 instruction); ruff is one fast tool for lint, import order and formatting, including Django and security (bandit) rules. Not a runtime dependency | Very low |
| 4 | **Shared cache: Django database cache** (`sokofresh_cache` table) in base/production settings | allauth and DRF rate limits must be shared by all server processes; the default per-process memory cache would let each process count separately. The database cache needs no Redis (ADR-0010). Requires `manage.py createcachetable` at deploy | Low |
| 5 | **Code layout: `backend/apps/<app>/` and `backend/config/`**, replacing the empty `backend/src/` skeleton | ADR-0011 item 4 removes the layer folders; `apps.<name>` imports with short app labels (`accounts`, `catalogue`, ...) keep Django conventions simple | Low now, higher once models exist |
| 6 | **allauth endpoints accept phone numbers only in E.164** (`+2547…`) | allauth headless always requires E.164 for phone input (its own source says so). The frontend already normalises numbers (FE-32). Our adapter then rejects non-Kenyan numbers | Low |
| 7 | **Login codes: 6 digits, no dash, valid 5 minutes, 3 attempts**; code requests limited to 3 per number per 10 minutes and 10 per day, 30 per minute per IP | Easy to type on a phone; tighter than allauth defaults against SMS-pumping cost; the per-IP limit stays generous because Kenyan mobile users often share carrier IP addresses | Very low (settings) |
| 8 | **Production SMS default refuses to send** (`DisabledSmsBackend`) until the Africa's Talking backend is built (Phase 5); production refuses console/in-memory backends | Fail safely rather than appear to work | Very low |
| 9 | **HSTS starts at 1 hour**; `security.W005` (include subdomains) and `security.W021` (preload) are silenced deliberately | Raise HSTS to a year once HTTPS is stable; subdomain and preload commitments wait for the final domain plan | Very low |
| 10 | **Packages deferred to the phase that first needs them:** django-filter, django-auditlog, django-storages (Phase 4); time-machine (Phase 5–6); sentry-sdk (Phase 8); Schemathesis (Phase 4, once real endpoints exist) | "Smallest suitable dependency set" (Phase 3 instruction). All remain approved by ADR-0010 | None |
| 11 | **Secret scanning runs the MIT-licensed gitleaks tool directly in CI** (checksum-verified), not the gitleaks GitHub Action | The Action has its own commercial licence terms | Very low |
| 12 | **CI database: PostgreSQL 17**; local development may use PostgreSQL 16+ | Neon offers 17/18 (ADR-0003); tests require 16 or newer | Very low |

## Additions after the independent review (2026-11-27)

Made under the same delegated authority, to fix review findings (`backend/documentation/quality/BACKEND_REVIEW_REPORT.md`). All reversible; confirmed by the owner 2026-11-27 (D-052).

| # | Decision | Why |
|---|---|---|
| 13 | **Sign-up closed** (`ACCOUNT_SIGNUP_OPEN = False`) until account creation at checkout (Phase 5) | It crashed and revealed registered numbers (SEC-2) |
| 14 | **Staff/superusers cannot sign in with an SMS code** (and no code is texted to them); **Django admin requires a password sign-in on the admin login page in the same session** (custom `AdminSite` via `AdminConfig.default_site`) | SIM-swap risk; promoted users and allauth API logins bypassed the admin page (SEC-1, RSEC-1) |
| 15 | **`DJANGO_TRUSTED_PROXY_COUNT`** feeds DRF `NUM_PROXIES` and allauth `TRUSTED_PROXY_COUNT`; 0 by default, required in production | Spoofed `X-Forwarded-For` bypassed limits; behind a proxy all users shared one IP (ARCH-1/2) |
| 16 | **Database cache: 100,000 rows + `purge_expired_cache` command** (host cron); tests use the same database cache | The 300-row default let counters be evicted (PERF-1). Residual flood risk accepted until Turnstile (KI-012) |
| 17 | **allauth features not offered yet are shadowed** (phone change, email, email verification, password reset/change) | They could send SMS/email to arbitrary addresses (SEC-8, RSEC-3) |
| 18 | **401 for "not signed in"** (`apps.core.authentication.SessionAuthentication` adds a challenge header) | Matches the documented contract (API-1) |
| 19 | **django-allauth without the `[headless]` extra** | The extra only adds PyJWT/cryptography for token clients we do not use (DEP-1) |
| 20 | **coverage** (and PyYAML, used by the contract test) as development dependencies | Coverage figures for the review (QA-13) |
| 21 | **Secret scan in its own workflow** on every push, with a narrow `.gitleaks.toml` allow list | It was skipped for non-backend pushes (QA-7) |

## Additions in Phase 4 (catalogue slice, 2026-11-30) — proposed, owner to confirm (D-056)

Made by the backend under the same delegated authority, all reversible. Reasons and review references: `backend/documentation/quality/PHASE_4_BACKEND_COMPLETION_REPORT.md`.

| # | Decision | Why |
|---|---|---|
| 22 | **Pillow 13** (image library) added | Django's `ImageField` needs it; it checks that uploads really are JPEG/PNG/WebP, enforces a pixel limit, and re-encodes files so hidden bytes and GPS metadata are dropped (review SEC-4) |
| 23 | **django-auditlog 3.4** (approved in ADR-0010) with JSON changes, **no IP address stored**, and our own small middleware that records the staff user only on admin pages | auditlog's middleware loads the session on every API request, which stops public responses from being cacheable; IPs are personal data and spoofable (KI-014) |
| 24 | **Schemathesis 4.34** (approved in ADR-0010, item 10) as a development tool, run against the committed contract inside the test suite, with a fixed seed | Found a real bug on its first run (invalid `page_size` silently accepted) |
| 25 | **django-filter not used**: the product list's three query parameters are validated by a small DRF serializer (bad values → 422) | One less dependency for three parameters; same validation and contract documentation |
| 26 | **Public catalogue endpoints**: no authentication, `Cache-Control: public, max-age=30`, own rate-limit scope `catalogue` (600/min per IP) implemented as an **atomic fixed-window counter in PostgreSQL** | KI-022 mitigation; DRF's cache throttle undercounted parallel requests ~7× (review SEC-1) |
| 27 | **Stock shown as a status** (`in_stock` / `low` / `out_of_stock`) with the exact number only when low; low-stock thresholds capped at 50; store default 0 = note off until the owner sets it | Design shows "only N left"; exact stock otherwise stays private; no invented business value |
| 28 | **`is_demo` flag** on products, meal kits and zones, exposed in the API; demo seed command refused in production settings | Demo prices/stock/fees must never pass as real; the frontend can show a "demo data" note |
| 29 | **`tile_tone`** (the 15 design card colours) stored on products and meal kits | The design gives each product a pastel tile; staff choose it in admin. Alternative (frontend derives the colour) is possible — owner's view requested (review ARC-8) |
| 30 | **StoreSettings fields beyond the analysis**: store name, tagline, contacts, opening hours, announcement bar, hero texts, low-stock default; **DeliveryZone** `county` (B-8 list) and customer coverage text | Needed by the Phase 4 screens (header, home, zone picker); all empty/off by default |
| 31 | **Search**: PostgreSQL trigram (`pg_trgm`) on English and Swahili names plus category names; typo tolerance for 4+ letters at similarity 0.45; no full-text vector yet | Product names are short; measured on the design's names; full-text can be added if descriptions become searchable |
| 32 | **Categories and zones lists are not paginated**; products and kits are | Short, admin-managed lists |
| 33 | **Kits containing a hidden product are hidden** from the API | A kit must not reveal a product staff have hidden (reviews SEC-2, ARC-9) |
| 34 | **Pagination links are relative**; malformed `page`/`page_size` → 422 | Django sees its internal host behind the rewrite; clients learn about bad input |

## Consequences
- The OpenAPI contract documents a shared `ProblemDetail` schema on every operation (`4XX`, `5XX`).
- Deployment steps must include `createcachetable` (recorded in the developer guide).
- ADR-0010's "verify at scaffold" item for the error handler is closed by decision 1.
