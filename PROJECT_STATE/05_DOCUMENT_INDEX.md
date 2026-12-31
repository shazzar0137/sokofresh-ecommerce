# 05 Document Index

Paths are relative to the project root. Update this index whenever a document is added, moved or retired.

## Start here
| Document | Purpose |
|---|---|
| `PROJECT_STATE/00_HANDOVER.md` | Project summary, continuity rule, next action |
| `PROJECT_STATE/01_CURRENT_STATE.md` | Verified current status |
| `PROJECT_STATE/02_DECISIONS_AND_CHANGES.md` | Approved decisions |
| `PROJECT_STATE/03_PENDING_WORK.md` | Future work by area |
| `PROJECT_STATE/04_KNOWN_ISSUES.md` | Issue register |
| `PROJECT_STATE/05_DOCUMENT_INDEX.md` | This index |

## Root
| Document | Purpose |
|---|---|
| `README.md` | Project overview, structure, boundaries |
| `PROJECT_STATUS.md` | One-screen status summary |
| `CONTRIBUTING.md` | How to work on the project |
| `SECURITY.md` | Security policy |
| `CHANGELOG.md` | Change history |
| `TECHNOLOGY_DECISIONS_PENDING.md` | Open technology choices |
| `PHASE_1_COMPLETION_REPORT.md` | Phase 1 verification results and directory tree |
| `PHASE_3_BACKEND_COMPLETION_REPORT.md` | Phase 3 backend: what was built, dependencies, tests run, security, CI, commits, owner push steps, outstanding issues |

## Planning and guides
| Document | Purpose |
|---|---|
| `docs/README.md` | Map of the `docs/` folders |
| `docs/decisions/adr/README.md` | How ADRs are written, plus template |
| `docs/testing/TESTING_STRATEGY.md` | Approved project-wide testing strategy |
| `docs/testing/TESTING_STRATEGY_OUTLINE.md` | Earlier outline (superseded) |
| `docs/security/SECURITY_PLANNING_OUTLINE.md` | Security planning outline |
| `docs/research/DESIGN_REFERENCE_NOTES.md` | Summary of the three design pages |
| `docs/research/TECHNOLOGY_RESEARCH_2026-11.md` | Phase 2 technology research with sources |
| `docs/business-requirements/PRODUCT_CATEGORIES.md` | Product categories register and planned products (owner maintains) |
| `docs/requirements/REQUIREMENTS_BASELINE.md` | Requirements v0.3 with owner answers |
| `docs/architecture/SYSTEM_ARCHITECTURE.md` | **Current approved architecture** |
| `docs/architecture/TECHNICAL_ARCHITECTURE_PROPOSAL_2026-11.md` | Consolidated technical architecture proposal reconciling frontend and backend research (Approved 2026-11-26; decision record) |
| `docs/IMPLEMENTATION_ROADMAP.md` | Approved phased roadmap and cost estimate |
| `backend/README.md` | Backend overview, layout, quick start |
| `backend/documentation/developer/GETTING_STARTED.md` | Beginner setup on Windows: uv, PostgreSQL/Neon, `.env`, migrate, run, tests |
| `backend/documentation/api/API.md` | API conventions as implemented, error format, endpoints, sign-in flow, contract regeneration |
| `backend/documentation/database/DATABASE.md` | Database configuration, tables, custom user model, migrations |
| `backend/documentation/security/SECURITY.md` | Backend security controls with their tests, and known gaps |
| `docs/PHASE_5_PLAN.md` | Phase 5 (Accounts & basket) brief: goal, exit criteria, settled decisions, backend and frontend itineraries, coordination rules, tests, risks, Architect end check |
| `docs/PHASE_5_COMPLETION_REPORT.md` | Phase 5 closure (Architect, 2026-12-16): merge record, delivered scope, quality-gate evidence, scope moved by the owner, carry-forward register with timings, lessons |
| `frontend/documentation/quality/PHASE_7_F0_COMPLETION_REPORT.md` | Phase 7 F0 (page sizes, D-102): before and after sizes, what changed, CI size check, KI-049 and acceptance leftovers, tests, three reviews, D-106, KI-052 |
| `frontend/documentation/quality/PHASE_7_F1_COMPLETION_REPORT.md` | Phase 7 F1 (pay screen, contract v0.5.0): states, sizes, tests, three reviews, D-108, KI-053, KI-054; real backend not yet proven |
| `frontend/documentation/quality/PHASE_6_WS4_COMPLETION_REPORT.md` | Phase 6 WS-4 (frontend product page, checkout, orders): what was built, idempotency-key rules, tests, first-view sizes and proposed budgets, four reviews, owner items |
| `frontend/documentation/quality/PHASE_6_WS2_COMPLETION_REPORT.md` | Phase 6 WS-2 (frontend Stage 0): JS budget metric and reduction, KI-036 cause and fix, tests, reviews, owner items |
| `docs/PHASE_7_PLAN.md` | **Current phase plan** (approved 2026-12-25, D-103): scope, payment outcomes, risks, tests, PR order, decisions, exit |
| `docs/phase-7-prompts/` | One paste-ready prompt per Phase 7 chat: Coordinator, Backend, Frontend, QA |
| `docs/reviews/PHASE_6_LOCAL_ACCEPTANCE_FOLLOWUP_REPORT.md` | Phase 6 local acceptance (2026-12-25) and the D-102 decision (§14) |
| `docs/PHASE_6_COMPLETION_REPORT.md` | Phase 6 completion report (Architect, 2026-12-23): passed requirements, outstanding items, blockers |
| `docs/reviews/PHASE_6_INTEGRATION_REVIEW.md` | Phase 6 integration review: pre-checks (§1), final review evidence, findings and JavaScript sizes (§2) |
| `docs/PHASE_6_PLAN.md` | Phase 6 plan (for owner review): exit criterion, decisions, A-1…A-7, Stage 0, reservation/release/expiry design, race test, status history, contract v0.4.0, budget baseline, frontend design, workstreams, risks, Google Cloud setup (Appendix A) |
| `docs/PHASE_6_SESSION_PROMPTS.md` | Shared Phase 6 execution rules and prompts for WS-1…WS-5 (use only after approval) |
| `docs/PHASE_6_ITINERARY_PROPOSAL.md` | Phase 6 (Checkout & orders) itinerary: Stage 0 (open Phase 5 items Phase 6 depends on), work in dependency order, what is excluded, owner questions Q-1…Q-6 |
| `docs/reviews/PHASE_5_STAGE_A_COORDINATION.md` | Phase 5 Stage A (historical): audit, owner decision register (O-1…O-12), remediation register |
| `docs/reviews/PHASE_5_INTEGRATION_REVIEW.md` | Phase 5 Stage B release gate (historical): §1–14 round 1, §15 round 2, §16–18 later findings and final heads, §19 merge record |
| `docs/reviews/PHASE_4_INTEGRATION_REVIEW.md` | Phase 4 integration and quality gate (Architect): architecture checks, real-stack E2E, test evidence, 7 independent reviews + re-review, findings and corrections, CI, risks, recommendation |
| `docs/reviews/PHASE_3_INDEPENDENT_REVIEW.md` | Phase 3 integration review (Architect): agents, findings, test results, corrections, risks, approval status |
| `backend/documentation/quality/BACKEND_REVIEW_REPORT.md` | Independent post-implementation review of the Phase 3 backend: agents, findings, tests, coverage, corrections, outstanding issues, assessment |
| `backend/documentation/quality/PHASE_4_BACKEND_COMPLETION_REPORT.md` | Phase 4 backend (catalogue slice): modules, models, migrations, endpoints, admin, seed, dependencies, tests, reviews, commits, outstanding issues, frontend integration instructions |
| `backend/documentation/quality/PHASE_4_BACKEND_REVIEW.md` | Phase 4 independent reviews (6 areas) and re-review: every finding with severity and what was done |
| `backend/documentation/quality/PHASE_5_BACKEND_COMPLETION_REPORT.md` | Phase 5 backend (basket, sign-in wrapper, SMS): what was built, tests, reviews, decisions pending, handover |
| `backend/documentation/quality/PHASE_5_BACKEND_REVIEW.md` | Phase 5 independent reviews (security, code, QA) and re-review: findings and what was done |
| `backend/documentation/architecture/PHASE_5_BACKEND_IMPLEMENTATION_MAP.md` | Stage 0 audit and implementation map for Phase 5 backend |
| `backend/documentation/integrations/AFRICAS_TALKING.md` | Africa's Talking SMS: how it works, settings, owner's sandbox check (click paths) |
| `backend/documentation/quality/PHASE_6_WS3_BACKEND_REPORT.md` | Phase 6 WS-3 backend completion report: milestones, real test numbers, four reviews and what happened to each finding, decisions (D-098/D-099 built 2026-12-22) needed, merge steps |
| `backend/documentation/quality/PHASE_7_BACKEND_REPORT.md` | Phase 7 backend completion report (K1, B1–B5): per PR, real test numbers, reviews, decisions, owner questions, report to the Coordinator |
| `backend/documentation/admin/ADMIN_GUIDE.md` | Staff guide to Django admin: sign-in with emailed codes, prices, stock and shelf counts, products, meal kits, store settings, zones, delivery slots, orders (actions, cancelling), saved addresses, demo data (click paths) |
| `shared/documentation/CONTRACTS.md` | How the generated OpenAPI contract is shared; points F-1 to F-7 and the Frontend's response (F-8) |
| `PHASE_3_FRONTEND_COMPLETION_REPORT.md` | Phase 3 frontend: files, dependencies, configuration, tokens, API readiness, tests, security, Git, remaining issues |
| `frontend/documentation/quality/FRONTEND_REVIEW_REPORT.md` | Independent frontend review: agents, findings, corrections, re-reviews, test evidence |
| `frontend/documentation/architecture/FRONTEND_ARCHITECTURE.md` | Frontend architecture as implemented (server catalogue cache, mapper, URL state), decisions P3-F1 to P3-F8 and P4-F1 to P4-F9 |
| `frontend/documentation/quality/PHASE_4_FRONTEND_REVIEW.md` | Phase 4 frontend: six independent reviews and the re-review, every finding with severity and action |
| `frontend/documentation/quality/PHASE_5_FRONTEND_REVIEW.md` | Phase 5 frontend: six independent reviews and the re-review, every finding and its outcome |
| `frontend/documentation/quality/PHASE_5_FRONTEND_COMPLETION_REPORT.md` | Phase 5 frontend: sign-in, basket, tests, budget, reviews, commits, open items, handover |
| `frontend/documentation/quality/PHASE_4_FRONTEND_COMPLETION_REPORT.md` | Phase 4 frontend: pages, components, API integration, design fidelity, responsive, accessibility, tests, build, security, commits, open issues |
| `frontend/documentation/accessibility/ACCESSIBILITY.md` | How accessibility is checked, the patterns used (combobox, dialog, announcements), known gaps |
| `frontend/documentation/design-system/DESIGN_TOKENS.md` | Design tokens extracted from the PDF/Figma, with contrast ratios, and Phase 4 deliberate deviations |
| `frontend/documentation/components/COMPONENTS.md` | Components and their props (foundation and Phase 4 storefront) |
| `frontend/documentation/testing/TESTING.md` | Frontend test layers, how to run them, gaps |
| `frontend/documentation/security/SECURITY.md` | Frontend security controls, interim CSP risk, notes for the backend |
| `docs/FUTURE_UPDATES.md` | Register of ideas deliberately left for later (FU-n) |
| `shared/contracts/openapi.yaml` | Generated API contract (never edit by hand) |
| `shared/test-fixtures/phone-numbers.json` | Shared phone-number test cases |
| `.github/workflows/backend-ci.yml` | Backend CI: lint, tests + PostgreSQL, pip-audit |
| `.github/workflows/secret-scan.yml`, `.gitleaks.toml` | Secret scan (gitleaks) on every push, with allow list for fictional test values |
| `backend/documentation/architecture/BACKEND_ANALYSIS_2026-11.md` | Backend analysis: modules, domain model, database rules, API inventory, payments, libraries, decisions requested (Accepted with amendments 2026-11-26) |
| `frontend/documentation/architecture/FRONTEND_ANALYSIS_2026-11.md` | Frontend analysis: requirements, routes, components, design system, responsive, accessibility, library choices, design issues, sequence (Accepted 2026-11-26, amended) |

## Architecture Decision Records (all Accepted; see `docs/decisions/adr/README.md`)
`docs/decisions/adr/0001` to `0014`: frontend, backend, database, API, authentication, payments, hosting, admin, frontend libraries, backend libraries, architecture amendments, payments at launch, maps and location, backend foundation choices

## Area READMEs
`frontend/README.md`, `frontend/src/features/README.md`, `backend/README.md`, `shared/README.md`, `security/README.md`, `tests/README.md`, `infrastructure/README.md`, `assets/README.md`, `scripts/README.md`, `tools/README.md`, `logs/README.md`

## Reference materials
| Item | Location |
|---|---|
| Original design PDF (desktop, mobile, cart) | `assets/design-references/Soko Fresh – Kenyan grocery store.pdf` (in repo; KI-002 resolved) |
| Figma source file | `assets/design-references/Soko Fresh – Kenyan grocery store.fig` |
| Original source folder (outside project, unchanged) | `C:\Users\danie\Downloads\Jackie Website files\` (PDF and `.fig` Figma file) |
