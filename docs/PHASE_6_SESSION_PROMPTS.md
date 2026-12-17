# Phase 6 Session Prompts

_Written 2026-12-16 by the Project Architect for `docs/PHASE_6_PLAN.md`. **Reconciled 2026-12-16** with the owner's optimized prompts (`Phase_6_Session_Prompts_Optimized.md`): their structure and wording are kept; the Architect added the decision-status check, the capability guide (§0.1) and a capability shortlist inside each workstream prompt, and applied the seven clarifications to the plan (§R below)._

**Use only after the owner approves `docs/PHASE_6_PLAN.md` and the relevant workstream.** In each new Claude session, paste §0, then only that workstream's prompt. The plan is the source of truth. These prompts do not authorize Phase 7 or Phase 8 work, PR merges, deployment, package installation without approval, or changes to agreed architecture.

**Run implementation sessions one at a time** in the owner's shared working copy (WS-1 → WS-2 → WS-3 → WS-4 is a sensible order; WS-3 is the long one). Read-only reviewers may run in parallel.

---

## §0. Shared execution rules (paste first in every session)

```text
SOKOFRESH — PHASE 6 SHARED EXECUTION RULES

ROLE
You are implementing one approved SokoFresh Phase 6 workstream. The approved
docs/PHASE_6_PLAN.md is the source of truth. Read it; do not rely on another
Claude chat's description of it.

OWNER'S WORKING PREFERENCES
- Be practical, concise and evidence-led. The owner is learning full-stack
  development; explain important decisions in plain language.
- Reuse existing code, services, components, libraries and project conventions
  before building anything new.
- Avoid overengineering, speculative abstractions, unnecessary dependencies,
  duplicate tests and repeated broad reviews.
- Do not guess. Inspect the repository. If a requirement is unclear or two
  instructions conflict, stop and ask one focused question.
- Distinguish verified facts, assumptions, proposals and unfinished work.
- Give short progress updates at meaningful checkpoints, not constant narration.

PREFLIGHT — BEFORE EDITING
1. Confirm the repository root, current branch, working-tree status and latest
   origin/main. Do not assume the branch or repository state.
2. Read:
   PROJECT_STATE/00_HANDOVER.md
   PROJECT_STATE/01_CURRENT_STATE.md
   PROJECT_STATE/03_PENDING_WORK.md
   Consult 02_DECISIONS_AND_CHANGES.md and 04_KNOWN_ISSUES.md.
3. Read docs/PHASE_6_PLAN.md in full and the sections listed in this workstream.
4. Inspect the actual implementation, tests, migrations, generated API files,
   settings and CI workflows related to the task.
5. Check Graphify's current connection and use it, if available, to map relevant
   dependencies and existing implementations. Check whether Ponytail is
   installed and applicable; use it only if it adds distinct value.
6. Inspect the currently available Claude agents, skills and connected tools
   before selecting them. Do not assume an agent, skill, connector or plugin is
   installed. Do not install anything or change Claude Desktop configuration.
7. Identify existing functionality to reuse and report any important mismatch
   between the plan and the real repository before coding.

OWNER DECISIONS — CHECK THEIR STATUS, DO NOT ASSUME
Before relying on a proposal, check PROJECT_STATE/02_DECISIONS_AND_CHANGES.md:
- D-091 (approved): Q-1…Q-6 and the six added requirements.
- D-092 (A-1…A-7): PROPOSED until the owner confirms each one. A proposal is
  not an approved fact. A-1 (30-minute pay-now hold) is not built as fact until
  confirmed; if unconfirmed, build the setting and stop before fixing a default.
- JavaScript budget: 170 KB Brotli-11 is the owner's hard ceiling (Option B);
  165 KB is a working target for headroom, not an owner limit.

AGENTS, SKILLS AND CONNECTORS
Use only capabilities actually available in this session. The capability guide
(docs/PHASE_6_SESSION_PROMPTS.md §0.1) lists the ones expected to help each
workstream; each workstream prompt names its shortlist. Typical ones:
- Feature Dev agents: code-explorer, code-architect, code-reviewer;
- Claude Security; /code-review; code-modernization security-auditor and
  architecture-critic (adversarial reviewers);
- Superpowers skills: test-driven-development, systematic-debugging,
  verification-before-completion, requesting-code-review, receiving-code-review;
- Graphify (code graph); GitHub connector (PRs, CI, review threads);
- Ponytail only if installed (not seen in the Architect's session).

Availability must be checked in the current session. Use the installed skill
descriptions/instructions, not remembered assumptions about what a skill does.

Selection rules:
- Use code-explorer / Graphify for read-only repository discovery and impact
  mapping before changing unfamiliar areas.
- Use code-architect for a focused design challenge before substantial changes.
- Use Claude Security and/or a security specialist for security-sensitive work.
- Use code-reviewer, /code-review and relevant specialist reviewers after
  implementation. Avoid running several agents that perform the same review.
- Use TDD where it fits: establish a failing regression test, implement the
  smallest fix, then run the focused and relevant regression suites.
- Use frontend design, accessibility and performance skills only for relevant
  frontend tasks.
- Use GitHub connector/tools, if connected, to inspect PRs, CI and review
  comments. Local Git and the checked-out repository remain the source of truth
  for code. Never merge a PR or deploy.
- Subagents reviewing code must be read-only. The primary session owns edits.
  Do not let multiple agents edit the same working tree or branch.
- If a useful capability is unavailable, state that and perform a proportionate
  manual review. Never claim an agent or skill ran when it did not.
- Do not use every tool merely because it exists. Choose the smallest set that
  gives independent, useful coverage.

GIT AND WORKING-COPY SAFETY
- Only the owner merges PRs and deploys. Never merge, deploy, push to main,
  force-push, or rebase a pushed branch.
- Create the workstream branch from the latest origin/main. Confirm the PR base
  is main before handoff.
- The owner merges using a merge commit.
- Do not run two implementation sessions against the same shared working copy
  at the same time (separate clones or git worktrees are fine only if the owner
  agrees to that setup). Complete and hand off one coding workstream before starting
  another in that checkout. Read-only subagent reviews may run in parallel.
- If another approved workstream has merged while this branch was in progress,
  inspect the changed files and merge the latest main into the feature branch
  when appropriate. Resolve conflicts deliberately; do not overwrite work.
- Never use destructive Git commands to "clean up" an uncertain state.
- Commit in small, coherent steps with clear messages. Never commit secrets,
  API keys, real phone numbers or real customer data.

SCOPE AND APPROVAL GATES
- Phase 5 is closed. Do not reopen it or repeat its broad review.
- Do not implement Phase 7 payment collection/verification (Pochi, Daraja),
  rider screens, notifications or account deletion.
- Do not implement live-SMS hardening (D-085, D-086, KI-034/SEC-4, SEC-2,
  ADV-3) in these workstreams. It remains a separate PR before live SMS.
- Do not pull Phase 8 deployment work into Phase 6.
- Before adding a package, research its maintenance, licence, security posture
  and compatibility with Django 6.1 / Next.js 16. Explain why existing tools
  are insufficient and obtain explicit owner approval.
- Stop for owner approval wherever the plan requires it: package choice,
  unresolved architecture decisions, contract approval and any change to an
  agreed limit or scope.
- No real Google, SMS or payment calls, secrets or real customer data in CI.
  Production settings must refuse test doubles.

IMPLEMENTATION PRINCIPLES
- The backend owns prices, stock, delivery fees, totals, order status and limits.
  The frontend displays server results; it does not decide payable totals.
- Scope every customer-owned query and mutation to the authenticated customer.
  Test cross-customer access explicitly.
- Use the existing architecture, naming, error format, permissions, rate limits,
  audit conventions and generated-type workflow.
- Do not hand-edit generated OpenAPI/types if the repository has a source-of-
  truth generator. Change the source and regenerate.
- Do not silently change a contract, database invariant, security boundary,
  dependency, budget or accepted decision.
- Add tests for each changed business rule, security boundary, failure case and
  important boundary condition. Prefer focused regression tests over tests
  that merely increase the count.

QUALITY GATE — BEFORE HANDOFF
1. Summarise the exact change and the plan requirement it satisfies.
2. Run focused tests first, then the relevant regression suites and project
   checks. Report exact commands and actual results; never invent results.
3. Run migrations/checks relevant to the change.
4. Have independent, read-only reviewers examine the diff. Assign distinct
   questions to distinct reviewers; do not ask everyone to repeat a generic
   review.
5. Fix confirmed findings and rerun affected tests. Do not automatically accept
   speculative style preferences or expand scope.
6. Inspect the final diff, changed files, generated files and secrets.
7. Update the relevant PROJECT_STATE files and a concise workstream completion
   report. Clearly separate verified, pending and deferred items.
8. Push the feature branch, confirm CI is green on the exact commit, verify the
   PR targets main, and give the owner the PR link and merge instructions.
9. State what the owner must do next. Do not merge.

HANDOFF FORMAT
- Completed:
- Not completed / deferred:
- Important decisions and evidence:
- Tests run (command and result):
- Independent reviews (agent/skill actually used and findings):
- Branch, exact commit and PR:
- Owner action required:
- PROJECT_STATE / report files updated:
```

---

## §0.1 Capability guide (reference for the session; do not paste)

Checked in the Architect's session on 2026-12-16. Names can differ in the owner's Claude Desktop, so every session checks what is actually available first and says plainly if something is missing.

### Connectors

| Connector | Use in Phase 6 | Workstreams |
|---|---|---|
| **GitHub** | PR state, base branch, CI results on the exact commit, review threads (answer every one), `run_secret_scanning` on the diff | All |
| **Graphify** | Code graph: where a symbol is defined, its callers, change impact with test links, tests for a symbol. Use the answer as is only when its commit equals `HEAD` | All (most value in WS-3) |
| **WebSearch / WebFetch** | Package research from official docs, PyPI, npm, GitHub (maintenance, advisories, version support) | WS-1, WS-4 |
| Built-in browser / Claude in Chrome | Optional manual look at checkout screens on the local dev server; the owner's Google Cloud steps stay with the owner | WS-4 |

### Agents (read-only reviewers unless stated)

| Agent | Use | Workstreams |
|---|---|---|
| **feature-dev: code-explorer** | Trace existing flows before changing them | All |
| **feature-dev: code-architect** | Design challenge before substantial changes | WS-3 |
| **feature-dev: code-reviewer** | Bugs, logic, conventions after implementation | All |
| **code-modernization: architecture-critic** | Adversarial review of the reservation / idempotency design ("what is simpler, what is missing") | WS-3 |
| **code-modernization: security-auditor** | Adversarial OWASP review: IDOR, CSRF, MFA bypass, replay, PII | WS-1, WS-3, WS-4 |
| **vercel: performance-optimizer** | Bundle and loading review (general Next.js guidance only; no hosting changes) | WS-2, WS-4 |
| **general-purpose** | Adversarial QA briefed on retries, races, boundaries | WS-3, WS-5 |

### Skills

| Skill | Use | Workstreams |
|---|---|---|
| **superpowers: test-driven-development** | Failing test first, then the smallest fix | WS-1, WS-2, WS-3 |
| **superpowers: systematic-debugging** | Root cause of KI-036 and of any deadlock or flaky concurrency result | WS-2, WS-3 |
| **superpowers: writing-plans** | Milestone checklist for the long workstream | WS-3 |
| **superpowers: requesting-code-review / receiving-code-review** | Brief reviewers well; triage findings on evidence, not blind acceptance | All |
| **superpowers: dispatching-parallel-agents** | Run distinct read-only reviewers at once | WS-3, WS-5 |
| **superpowers: verification-before-completion** | Evidence before any "done" or "passing" claim | All |
| **Claude Security** ("scan changes") | Security scan of the branch diff. In the Architect's session it could not run (needs its Workflow tool); if unavailable, say so and use security-auditor | WS-1, WS-3, WS-4, WS-5 |
| **code-review: code-review** | Review a PR | WS-5 |
| **engineering: architecture** | ADRs: MFA package choice; reservation and lock-order design | WS-1, WS-3 |
| **engineering: testing-strategy** | Reservation and race-test plan | WS-3 |
| **engineering: code-review** | Contract fidelity check against CONTRACTS.md | WS-3, WS-5 |
| **engineering: documentation** | Completion reports, admin guide | All |
| **vercel: react-best-practices** | Bundle-size and loading rules (general React/Next.js) | WS-2, WS-4 |
| **design: accessibility-review** | WCAG 2.1 AA checks for lazy loading and checkout | WS-2, WS-4 |
| **design: ux-copy** | Checkout steps, hold-time message, error messages | WS-4 |
| **design: design-critique** | Product page and checkout against the PDF reference | WS-4 |
| **anthropic-skills: frontend-design** | Only within the existing design tokens | WS-4 |
| claude-security: attack-surface-analysis | Very long audit; only with owner approval | WS-5 (optional) |

**Deliberately not used in Phase 6:**
- Vercel deploy, env, domain and other hosting skills (no deployment; host not chosen).
- Notion, Asana, Gmail, Calendar, Hugging Face, TinyFish, CoDesign, ZoomInfo, Presenton, CAD tools (no task needs them).
- The second "code-review-plugin" (it duplicates code-review).
- `superpowers:using-git-worktrees`: only if the owner agrees to separate worktrees. `superpowers:finishing-a-development-branch`: only its push-and-PR path, never its merge option.
- Ponytail was not found in the Architect's session.

---

## WS-1. Backend: staff MFA (Stage 0, G-1)

```text
WORKSTREAM WS-1 — STAFF MFA (Phase 6 Stage 0, G-1)
Branch: feature/phase-6-staff-mfa, based on latest origin/main.
PR base: main.
Plan: docs/PHASE_6_PLAN.md §§2, 4; decisions D-081 / KI-007 / D-031.

GOAL
Django staff/admin password sign-in requires a second factor for every staff
user. Customer headless phone sign-in must continue to work unchanged.

MILESTONE 1 — DISCOVERY AND SECURITY DESIGN (NO PACKAGE INSTALLATION)
1. Inspect the real admin authentication flow, allauth configuration,
   HEADLESS_ONLY, DJANGO_ACCEPT_ADMIN_WITHOUT_MFA, login rate limits, staff
   roles, session handling, current dependencies and existing security controls.
2. Map every path that could reach Django admin or obtain a staff session.
   Identify superusers, existing staff accounts, enrolment and recovery paths.
3. Use code-explorer / Graphify if available. Ask a security agent (Claude
   Security if installed) and a Django authentication specialist to review the
   current design independently.
4. Research and compare at least:
   - allauth MFA, including its HTML-view requirement and HEADLESS_ONLY impact;
   - django-otp and its Django admin integration.
   Verify current maintenance, licence, Django 6.1 compatibility, recovery-code
   support, rate limiting, session enforcement and migration implications.
5. Recommend the smallest safe approach. Explain the trade-offs and the
   operational procedure for lost phones and staff recovery.
6. STOP. Give the owner the comparison and recommendation. Do not install a
   package, change dependencies or start implementation until the owner
   explicitly approves the package/approach.

MILESTONE 2 — IMPLEMENT AFTER APPROVAL
1. Implement TOTP enrolment for every staff user. Admin access must remain
   unavailable until enrolment is complete.
2. Implement one-time recovery codes. Store them safely (never plaintext if the
   existing security architecture supports hashing); display them only at
   creation and never log or expose them again.
3. Prevent TOTP replay where supported by the chosen library/design. Rate-limit
   failed factor attempts and protect enrolment, verification and recovery.
4. Provide a secure, documented, auditable superuser procedure to reset another
   staff member's factor. Avoid a permanent bypass or shared recovery secret.
5. Remove DJANGO_ACCEPT_ADMIN_WITHOUT_MFA and its startup-gate exception only
   when the enforced MFA flow is operational and tests prove it.
6. Ensure no alternate admin login, session, staff endpoint or configuration
   bypasses MFA. Do not weaken the existing admin login rate limit.
7. Keep customer headless authentication and phone sign-in unchanged.

TESTS
- Correct, incorrect, expired and reused TOTP.
- Recovery code works once and cannot be reused.
- Rate limiting / lockout behaviour.
- Non-enrolled staff cannot enter admin.
- Enrolment and reset permissions; unauthorised reset is denied.
- Existing staff and superuser cases.
- No alternate staff/admin access path bypasses MFA.
- Customer phone sign-in and headless flows remain unchanged.
- Production settings start without DJANGO_ACCEPT_ADMIN_WITHOUT_MFA.
- Migration and rollback/recovery implications are documented.

REVIEW
Use a security reviewer plus an independent Django/authentication reviewer.
Ask them to examine bypasses, enrolment, recovery, replay, rate limiting and
session handling. The implementation author must not be the sole reviewer.

DOCUMENTATION
Update backend/documentation/admin/ADMIN_GUIDE.md with owner-friendly enrolment,
sign-in, lost-device and recovery instructions. Update KI-007 only after verified.

STOP CONDITIONS
- If the selected package cannot meet the requirements without disabling
  headless customer authentication, stop and ask the owner.
- If a safe staff recovery process is not clear, stop and present options.
- Do not include live-SMS hardening in this PR.

CAPABILITIES (check availability; see §0.1)
- Discovery: feature-dev code-explorer; Graphify graphify_callers / graphify_impact
  on admin login, auth settings and the start-up gate.
- Package research: WebSearch / WebFetch on official docs, PyPI and the GitHub
  repos (release dates, open security advisories, Django 6.1 support).
- Decision record: engineering:architecture to write the ADR for the chosen MFA
  approach (a significant technology choice).
- Build: superpowers:test-driven-development.
- Review (distinct questions): Claude Security "scan changes" on the branch diff
  (if its Workflow tool is unavailable, say so) or code-modernization
  security-auditor for bypasses/replay/recovery; feature-dev code-reviewer for
  Django auth correctness; superpowers:receiving-code-review to triage findings.
- Finish: superpowers:verification-before-completion; GitHub connector for CI
  and review threads.
```

---

## WS-2. Frontend: JavaScript budget and KI-036 (Stage 0, G-2 and G-3)

```text
WORKSTREAM WS-2 — FRONTEND STAGE 0
Branch: feature/phase-6-frontend-stage-0, based on latest origin/main.
PR base: main.
Plan: docs/PHASE_6_PLAN.md §§4 and 7.
Issues: O-13 Option B, KI-036, KI-033.

PART A — REPRODUCE THE BASELINE
1. Inspect the existing build budget script, CI workflow, Next.js build output
   and the Architect's measurement method before changing anything.
2. Reproduce the plan's measurement:
   - viewport width 360 px;
   - production build and production server;
   - same-origin JavaScript downloaded from navigation until network idle for
     3 seconds, with no user interaction;
   - include scripts loaded after the load event if they load without interaction;
   - exclude prefetches and scripts loaded only after a real interaction;
   - Brotli quality 11, with the exact byte-to-KB convention documented.
3. Measure /, /shop, /meal-kits and /basket. Keep sign-in measurement separately
   reported as in the plan; do not count Turnstile as same-origin script.
4. Reconcile the result with the baseline in §7. If results differ, investigate
   the measurement method before optimising. Do not tune the code to a faulty
   measurement.

PART B — MAKE CI MEASURE THE AGREED METRIC
1. Update frontend/scripts/check-production-build.mjs or the existing CI step.
2. Report per-route raw size, Brotli size, file count and measurement details.
3. Preserve the old metric temporarily for comparison, clearly labelled legacy;
   do not let it be mistaken for the approved metric.
4. The owner's hard ceiling is 170 KB Brotli-11 for the routes defined in the
   plan. 165 KB is a working target for headroom (product page, header work),
   not an owner limit; CI fails above 170 KB. Do not silently change the ceiling.
5. If <=165 KB cannot be reached without damaging the experience, stop and give
   the owner the measurements and smallest options. Do not raise the budget.
6. Optimise only after identifying which scripts load without interaction.
   Deferring code until idle is not a saving under this definition. Prefer
   loading drawer contents, account panel or message content only when opened,
   while preserving visible header counts and sign-in behaviour. Remove code
   only when it is genuinely unnecessary.

PART C — KI-036 FLAKY REAL-BACKEND SIGN-IN TEST
1. Reproduce the failure and inspect the real sign-in/header state flow.
2. Do not assume KI-033 is the cause. Trace the state transition and network /
   cache invalidation behaviour.
3. Add a regression test that would fail on the old behaviour.
4. Fix the cause, not the symptom. Do not add blind retries, arbitrary sleeps
   or longer waits to hide the race.
5. Run the real-backend spec five consecutive times locally and report each
   result; then verify it on CI.

AGENTS / SKILLS
Use code-explorer / Graphify for impact mapping if available; a frontend
performance reviewer for the budget; and a separate frontend test reviewer for
KI-036. Use the accessibility skill/reviewer to ensure lazy loading does not
break keyboard use, focus, screen readers or the header.

TESTS AND HANDOFF
Run the production build, budget check, relevant unit/component tests,
accessibility checks and real-backend sign-in spec. Report exact measurements
and commands. Do not claim success based only on a local development server.

CAPABILITIES (check availability; see §0.1)
- KI-036: superpowers:systematic-debugging (root cause before any fix);
  superpowers:test-driven-development for the regression test.
- Budget: vercel:react-best-practices skill (its bundle-size and loading rules
  are general Next.js/React guidance; ignore Vercel hosting advice — the host is
  not chosen) and the vercel:performance-optimizer agent as a read-only bundle
  reviewer; Graphify graphify_file_neighbors to see what imports each chunk's
  modules.
- Lazy loading must not break access: design:accessibility-review.
- Review: feature-dev code-reviewer (state/hydration); a separate test-focused
  reviewer for KI-036. Finish with superpowers:verification-before-completion.
```

---

## WS-3. Backend: checkout and orders (Stages 1–2)

```text
WORKSTREAM WS-3 — BACKEND CHECKOUT AND ORDERS (Phase 6 Stages 1–2)
Branch: feature/phase-6-backend, based on latest origin/main.
PR base: main.
Plan: docs/PHASE_6_PLAN.md §§3, 5, 6, 10, 11 and Appendix B.
This is one backend workstream / one PR, executed in ordered, reviewable
milestones. Do not attempt the whole scope as one uncheckpointed change.

PRE-FLIGHT
Inspect the existing basket, catalogue, inventory, stock movements, kits,
store settings, delivery zones, authentication, permissions, audit logging,
OpenAPI generation, admin and PostgreSQL test infrastructure.
Map existing code with Graphify / code-explorer if available. Identify reuse.
Do not invent parallel inventory or customer/address systems.

MILESTONE 1 — RB-1 / RB-2 ONLY
1. Reproduce RB-1 and RB-2 from the Phase 5 integration review.
2. Write regression tests that fail on the old implementation.
3. Fix moved guest kit stock overlap using the approach supported by the real
   inventory model and tests (per-kit-part SB-1 check or created_at handling,
   as appropriate). Do not choose by guess.
4. Add the stock+1 moved-line regression test.
5. Run focused inventory/basket tests and relevant backend regression tests.
6. Have an independent inventory/concurrency reviewer inspect the fix.
7. Report the verified result before moving on.

MILESTONE 2 — CONTRACT v0.4.0 DRAFT (STOP FOR REVIEW)
1. Inspect the contract generator and current contract conventions.
2. Draft the addresses, delivery quote, slots, order placement, order reads,
   status history and store-settings schemas/examples.
3. Include exact methods, paths, authentication, request/response fields,
   idempotency behaviour, HTTP statuses, RFC 9457 error codes and examples.
4. Include the semantics from plan §5.3: 201 first success, 200 replay for the
   same key and same request, 422 for same key with a different request;
   409 price_changed / out_of_stock / slot_full / zone_unavailable as specified;
   422 address_outside_zone; 400 basket_empty.
5. Define what fresh totals are included in each relevant 409 response.
6. Update the contract source and regenerate OpenAPI/types using the project's
   actual generator. Do not hand-edit generated files.
7. Publish the draft in shared/documentation/CONTRACTS.md and the generated
   OpenAPI artefact according to repository conventions.
8. STOP and request Architect review and owner approval before treating v0.4.0
   as agreed or finishing checkout endpoints.

MILESTONE 3 — DATA MODEL AND DELIVERY FOUNDATIONS
After contract direction is approved:
1. Add only the models required by plan §5.1: Address, Order, OrderLine,
   OrderReservation, OrderStatusEvent, DeliverySlot and the payment hold
   setting. Reuse existing StoreSettings / zone / inventory structures.
2. Order lines must preserve the product/kit name, unit price, quantity,
   line total and kit parts as order-time snapshots. Money remains integer KES.
3. Add the reservation link and order_expired movement reason safely, including
   the CHECK constraint migration and the partial unique release constraint.
4. Keep history append-only using the repository's established database
   protection pattern. Verify migrations on a clean PostgreSQL database.
5. Implement GeoService behind one interface with GoogleGeoService and
   FakeGeoService. No provider-specific Google calls elsewhere.
6. Server key comes only from backend environment configuration. Production
   settings must refuse FakeGeoService. CI uses FakeGeoService.
7. Add Google hosts to the outbound allow-list only as needed. Never make
   external Google calls in CI or inside the order-placement transaction.
8. Addresses are customer-owned. Resolve and validate the county/zone server-
   side; never trust a client-supplied county or fee. Store the business zone's
   county after the temporary geocoding check, as plan §5.1 specifies.
9. A customer must confirm the selected pin. Validate Kenya coverage and
   county/zone consistency. Test boundary coordinates and mismatches.
10. Implement delivery quote and slots. Zone controls mode and fee; the pin
    validates eligibility. Fast radius uses server-side straight-line distance;
    Routes is for ETA only. Use Africa/Nairobi for slot cut-offs.
11. A slot response exposes available/full, not remaining capacity. Capacity
    must be checked again under the slot lock at placement.

MILESTONE 4 — RESERVATION AND EXPIRY
Implement exactly the approved lifecycle in plan §5.2, while checking it against
the actual database and inventory implementation:
1. Confirm and document one consistent lock order. Placement locks basket,
   then idempotency/order state, stock rows by product ID, then slot.
2. Lazy expiry runs before the placement transaction, in a separate short
   transaction per overdue order using select_for_update(skip_locked=True).
   Do not reverse the lock order or hold stock locks while waiting for order
   locks.
3. Recalculate availability from locked stock rows only. Missing StockLevel
   means zero; placement must not create it. Never silently shrink an order.
4. Reserve stock and write movements atomically. Kit reservations must account
   for the actual component products.
5. Release only through the transition service. Use conditional released_at
   update and the unique movement constraint so stock can be returned once only.
6. Delivered reservations become consumed; delivered orders cannot be cancelled.
7. Implement expire_unpaid_orders. It is manually runnable in development;
   scheduling belongs to Phase 8.
8. Pay-now default hold is 30 minutes, configurable 10–120, only after the
   owner confirms A-1. Pay-on-delivery holds remain until delivered/cancelled
   under the approved plan.
9. Use a clock read after acquiring the order lock for expiry/payment-boundary
   decisions; do not rely on transaction-start now().
10. Implement only the Phase 6 payment lifecycle boundary/hook described in
    the plan. Do not implement payment submission, Pochi, Daraja or verification.
11. Verify the staff stock-count form treats staff input as physical shelf count
    and derives sellable stock after active holds. Check existing daily-set and
    movement semantics to prevent double-counting.

RESERVATION TESTS
- exact expiry boundary;
- repeated expiry and command racing with lazy expiry release stock once;
- cancellation racing with expiry releases once;
- released_at cannot be cleared;
- database constraint rejects a second release movement;
- delivered sets consumed_at and cannot be cancelled;
- overdue unpaid orders no longer consume slot capacity;
- payment/expiry boundary hook has exactly one winner;
- stock count with active holds does not double-count.

MILESTONE 5 — PLACE ORDER AND IDEMPOTENCY
Implement POST /api/v1/orders to plan §5.3:
1. Require sign-in, CSRF and existing per-user rate limit.
2. Require UUID Idempotency-Key, unique per customer.
3. Lock the customer's basket row before checking the idempotency key. Then
   check the existing (customer, key) record before touching stock.
4. Same key + same canonical request returns the original order (200), without
   reserving stock again. First success returns 201.
5. Same key + different canonical request returns 422 idempotency_key_reused.
   Define and test the canonical request hash. Handle uniqueness races /
   IntegrityError without returning 500.
6. The frontend reuses a key only for an identical retry. Accepting changed
   totals (a new expected_total_kes) or changing anything else is a new request
   and uses a new key; reusing the old key would correctly return 422. Document
   this in the contract.
7. Recalculate current prices, basket quantities, kit components, fees and slot
   availability on the server. Client totals are never authoritative.
8. expected_total_kes mismatch returns 409 price_changed with fresh totals.
   Define which inputs contribute to the total and test boundary cases.
9. Follow the response precedence in plan §5.3. Do not silently shrink lines.
10. Clear the basket only after the order, reservations, movements and status
    event have committed successfully.
11. No network / Google call inside the placement transaction.

MILESTONE 6 — RACE-FOR-LAST-ITEM EXIT TEST
This is the primary Phase 6 exit criterion. Use real PostgreSQL and the real
request/view/service path. Do not substitute SQLite or sequential calls.
1. Use transactional Django tests with independent database connections and
   one request per customer/thread. Close each thread's connection in finally.
2. Use a barrier to release at least 10 customers concurrently against stock 1.
3. Prove actual contention and row-lock behaviour. A test-only hook may pause
   the lock holder, but it must be disabled outside tests and must not alter
   production behaviour.
4. Verify the test's synchronisation is deterministic (barrier plus a test-only
   event that holds the lock holder until the others are queued). A pg_locks
   observation is supporting evidence only, never a timing assertion.
5. Assertions: exactly one successful order/reservation/movement; all others
   receive the documented sold-out response; stock is zero; no order exists
   without its reservation; stock movement history is internally consistent.
6. Add variations for kit component shared with a loose item, last slot place,
   and parallel same-customer same-key submissions.
7. Run the contention test repeatedly in CI and report actual run counts.
8. Negative control (deterministic, plan §5.3): with the stock lock removed and
   the test-only hook pausing every request after it has read stock, all
   requests see stock 1, so the control must observe more than one winner on
   every run. The control asserts that the unsafe version is caught; it is never
   a test that passes or fails by timing luck.

MILESTONE 7 — STATUS HISTORY, CUSTOMER READS AND ADMIN
1. Implement the single transition service and allowed-transition table.
2. Record from/to status, database timestamp, actor kind/actor, source, reason
   and optional note. Append-only history must reject edits/deletes.
3. All status changes, including admin actions, must use the service. The status
   field is read-only in admin; actions are permission-checked and audited.
4. Test every allowed and forbidden transition, concurrent staff changes,
   event ordering/completeness and append-only enforcement.
5. Customer order list/detail/history must be scoped to the authenticated owner.
   Another customer's reference returns 404. Test IDOR explicitly.
6. Use unguessable public order references, not sequential IDs in customer URLs.
7. Admin provides useful order list, filters, lines, address link, history and
   audit trail. No payment actions in Phase 6.
8. Avoid logging full addresses, phone numbers, auth data or other unnecessary
   personal information.

MILESTONE 8 — INTEGRATION AND HANDOFF
1. Run the backend test suite and all relevant contract, migration, security,
   inventory, order, concurrency and admin tests.
2. Run real-stack smoke through next start -> Django under production settings
   with FakeGeoService. Include placing an order and concurrent last-item
   requests.
3. Use independent reviewers with distinct scopes:
   - backend/database/concurrency reviewer: locks, transactions, stock and expiry;
   - security reviewer: IDOR, CSRF, permissions, secrets, rate limits and PII;
   - API/contract reviewer: OpenAPI fidelity and error semantics;
   - QA/adversarial reviewer: retries, races, boundary and failure scenarios.
   Use available agents/skills; avoid duplicate generic reviews.
4. Fix confirmed findings, rerun affected tests and confirm CI on exact head.
5. Update PROJECT_STATE and a concise backend completion report.

STOP CONDITIONS
- Do not proceed past the contract draft until it is reviewed and agreed.
- Do not implement A-1's hold duration until the owner confirms it.
- If existing inventory semantics conflict with this plan, stop and explain the
  evidence and smallest safe resolution.
- If a lock strategy cannot be proven safe on PostgreSQL, stop rather than
  weakening the race test.
- Do not implement Phase 7 payment collection or Phase 8 scheduling.

CAPABILITIES (check availability; see §0.1)
- Discovery and impact: Graphify (query_graph, graphify_callers, graphify_impact
  with include_risk, graphify_tests_for) on basket, inventory services, kits and
  store settings; feature-dev code-explorer for flows the graph does not cover.
- Milestone planning: superpowers:writing-plans for the milestone checklist;
  engineering:testing-strategy for the reservation and race-test plan.
- Design challenge before Milestones 4–5: code-modernization architecture-critic
  (adversarial) or feature-dev code-architect, given plan §5.2–5.3 and Appendix B.
- Build: superpowers:test-driven-development; superpowers:systematic-debugging for
  any deadlock or flaky concurrency result (never "fix" with sleeps/retries).
- Decision record: engineering:architecture for an ADR on the reservation and
  lock-order design once implemented as planned.
- Reviews (Milestone 8, distinct scopes): concurrency/database (feature-dev
  code-reviewer briefed on locks); security (Claude Security "scan changes" or
  code-modernization security-auditor: IDOR, CSRF, PII); API/contract
  (engineering:code-review against CONTRACTS.md); adversarial QA (general-purpose
  agent briefed on retries and races). Run them in parallel, read-only
  (superpowers:dispatching-parallel-agents); triage with
  superpowers:receiving-code-review.
- GitHub connector: CI on the exact head, review threads, run_secret_scanning.
```

---

## WS-4. Frontend: product page, checkout, confirmation, tracking (Stage 3)

```text
WORKSTREAM WS-4 — FRONTEND PRODUCT PAGE AND CHECKOUT (Phase 6 Stage 3)
Branch: feature/phase-6-frontend, based on latest origin/main after WS-2 has
merged. PR base: main.
Plan: docs/PHASE_6_PLAN.md §§6, 7, 8, 10.

PRE-FLIGHT
Inspect existing storefront patterns, catalogue types, basket state, auth,
header/drawer, design tokens, API client, generated types, mocks, CSP and tests.
Use Graphify / code-explorer if available. Reuse existing components and
conventions. Do not create a second design system or API client.

MILESTONE 1 — PRODUCT DETAIL
1. Build D-084 using the existing products/{slug} endpoint and generated types.
2. Follow D-079 stock wording and existing catalogue/product card conventions.
3. Include loading, unavailable, error and retry states.
4. Ensure keyboard, screen-reader and mobile usability.
5. Keep the route within the approved first-view budget. Report its measured
   Brotli-11 size using the agreed definition.

MILESTONE 2 — CONTRACT-DRIVEN CHECKOUT (BLOCKED UNTIL APPROVAL)
1. Do not build checkout until v0.4.0 is agreed and recorded in
   shared/documentation/CONTRACTS.md.
2. Generate frontend types from the approved contract. Validate mocks against
   the contract. Do not invent request/response fields or silently patch types.
3. If a necessary field or error is missing, raise a proposed contract change
   for backend and Architect review before using it.

MILESTONE 3 — ADDRESS AND MAP EXPERIENCE
1. AddressPicker and MapView are the only Google-aware frontend components.
2. Check the existing package first. If @vis.gl/react-google-maps is not already
   present, research current version, maintenance, licence, security and Next.js
   16 compatibility; obtain owner approval before installing.
3. Restrict Places Autocomplete to Kenya and use session tokens. The customer
   confirms the draggable pin before saving.
4. Load Maps only when the address step is opened. Do not count "idle" loading
   as interaction-only under the approved JavaScript measurement.
5. Read NEXT_PUBLIC_GOOGLE_MAPS_API_KEY from .env.local. Never commit it, print
   it in logs or expose the server key.
6. Extend CSP only as required for checkout routes. Avoid broad global allowlists.
7. Use a test double in automated tests; no real Google calls in CI.

MILESTONE 4 — CHECKOUT FLOW
Implement the approved sequence:
address -> delivery (fast ETA or slot) -> payment timing -> review -> place order.

- Show only payment-timing options returned by the backend.
- Pay-now clearly explains the hold time and "Payment opens soon"; Phase 6 has
  no payment screen or collection.
- Use server-returned prices, fees and totals. Never calculate a payable total
  independently in the frontend.
- Generate one idempotency key per placement attempt. Reuse it only for an
  identical retry. If the customer accepts changed totals or changes the
  request, start a new attempt with a new key.
- Handle price_changed by showing fresh server totals and requiring customer
  confirmation before resubmission.
- Handle out_of_stock, slot_full, zone_unavailable and address_outside_zone
  clearly, preserving customer input where safe.
- Never show order success before the server confirms it.
- Prevent accidental double submission in the UI, but rely on backend
  idempotency for correctness.

MILESTONE 5 — CONFIRMATION AND ORDER TRACKING
1. Build confirmation and customer order list/detail/tracking pages from the
   approved contract.
2. Display status history in plain language and only customer-visible fields.
3. Replace the old "Checkout opens soon" notice where appropriate.
4. When touching the header, include Shop and Meal kits links (UX-7) and fix
   KI-035b account-panel alignment if still applicable. Do not expand into an
   unrelated header redesign.

MILESTONE 6 — TESTS AND QUALITY
- Vitest for states, validation, API errors, idempotency-key lifecycle and
  contract-aligned mocks.
- Playwright for all checkout steps at 360, 768 and 1280 px.
- Check 200% text scaling, keyboard navigation, focus management, accessible
  names, screen-reader announcements and axe results.
- Test expired/invalid addresses, unavailable zones, full slots, price changes,
  stock changes and network failure/retry.
- Real-backend order spec under production settings with FakeGeoService.
- Measure /basket, /sign-in and checkout route budgets and report them.
- Keep Google scripts excluded only as the plan defines; report them separately.

INTEGRATION
After WS-3 has merged, merge the latest main into this feature branch (no
rebase), resolve conflicts deliberately, regenerate types if required and rerun
real-backend tests. Confirm PR base main and CI on the exact head.

REVIEW
Use distinct read-only reviewers:
- frontend reviewer for component/state/API integration;
- accessibility reviewer for keyboard, 200% text and assistive technology;
- security reviewer for address/checkout data and client-side key exposure;
- performance reviewer for route budgets and Maps loading.
Use only agents/skills available in this Claude session. Fix confirmed findings,
not speculative redesign requests.

CAPABILITIES (check availability; see §0.1)
- Discovery: Graphify / feature-dev code-explorer on the header, drawer, basket
  state, API client and CSP.
- Visual work: anthropic-skills:frontend-design only within the existing design
  tokens and the original SokoFresh PDF reference (no new visual language);
  design:design-critique against that reference.
- Words: design:ux-copy for checkout steps, the pay-now hold message and every
  error (price_changed, out_of_stock, slot_full, address_outside_zone).
- Access: design:accessibility-review (WCAG 2.1 AA, 200% text, focus moves
  between steps).
- Performance: vercel:react-best-practices (general rules only) and the
  vercel:performance-optimizer agent for route budgets and Maps loading.
- Package research (@vis.gl/react-google-maps): WebSearch / WebFetch on official
  sources; owner approval before install.
- Manual look (optional, local only): the built-in browser at 360/768/1280 px;
  Playwright stays the evidence.
- Reviews: feature-dev code-reviewer; security reviewer (Claude Security or
  code-modernization security-auditor) for key exposure and address data;
  superpowers:verification-before-completion before handoff.
```

---

## WS-5. Architect and integration review

```text
WORKSTREAM WS-5 — ARCHITECT AND PHASE 6 INTEGRATION

ROLE
Coordinate and independently verify Phase 6. Do not implement feature code
inside another workstream's branch and do not merge PRs.

BEFORE IMPLEMENTATION
1. Confirm the owner approved the Phase 6 plan and the relevant workstreams.
2. Confirm A-1 through A-7 have explicit owner decisions where the plan says
   owner confirmation is required. Keep proposals separate from approvals.
3. Check the real repository and project state. Do not treat a prompt or report
   as proof that work was completed.
4. Confirm workstreams are not editing the same shared working copy at once.

CONTRACT REVIEW
When WS-3 publishes v0.4.0:
- compare schemas, examples, generated OpenAPI and CONTRACTS.md;
- verify authentication, owner scoping, idempotency, price-change semantics,
  error codes and status-history visibility;
- obtain frontend review for usability;
- record approval or specific required changes before frontend checkout starts.

INTEGRATION REVIEW
After WS-3 and WS-4 merge:
1. Verify the exact merged main commit and CI status.
2. Run/inspect the real-stack journey under production settings:
   sign in -> basket -> address (FakeGeoService) -> delivery quote -> slot ->
   place order -> confirmation -> order history.
3. Verify concurrent HTTP last-item orders: exactly one winner.
4. Verify expiry, cancellation, double-release prevention and status history
   against PostgreSQL.
5. Verify cross-customer address/order access is denied.
6. Verify generated types match the agreed contract.
7. Verify first-view budgets and route-specific accessibility/responsive checks.
8. Use independent specialists for security, backend/concurrency, frontend,
   accessibility and performance. Assign each a distinct review question.
9. Fix confirmed issues, rerun affected tests and verify CI on exact merged
   heads. Do not reopen Phase 5 or add unrelated scope.
10. Write docs/reviews/PHASE_6_INTEGRATION_REVIEW.md with:
    - exact commit/PR references;
    - tests and commands actually run;
    - verified results;
    - findings and their severity;
    - fixed, accepted, deferred and blocking items;
    - explicit pass/fail against the race-for-last-item exit criterion.

OWNER CONTROL
Give the owner the findings and any required merge/action instructions. Never
merge, deploy or change production credentials.

CAPABILITIES (check availability; see §0.1)
- Contract review: GitHub connector (PR diff, threads); engineering:code-review.
- Integration review: superpowers:dispatching-parallel-agents to run distinct
  read-only specialists at once; code-review:code-review for each PR; Claude
  Security "scan changes" over the Phase 6 diff. A full
  claude-security:attack-surface-analysis is long and costly — only with the
  owner's approval.
- Evidence: Graphify graphify_tests_for to confirm each risky symbol has tests;
  superpowers:verification-before-completion before any pass/fail statement.
```

---

## §R. Reconciliation record

| Owner clarification | What changed |
|---|---|
| 1. A-1…A-7 must be explicitly recorded as approved | §0 now requires checking D-092. A-1's default is not built as fact until the owner confirms it. Plan §3 unchanged (still "proposed") |
| 2. 170 KB ceiling versus 165 KB target | Plan §7 and WS-2 now say 170 KB Brotli-11 is the owner's hard ceiling (CI fails above it); 165 KB is a working target, not an owner limit |
| 3. Deterministic negative control | Plan §5.3 and WS-3 Milestone 6: a test-only hook pauses every request after it reads stock; with the lock removed, more than one winner is certain on every run. `pg_locks` is supporting evidence only. The "fail once in 20 runs" wording is removed |
| 4. New key after accepting changed totals | Plan §5.3, §8 and WS-3/WS-4: the same key only for an identical retry. Accepting new totals is a new request with a new key (reusing the old key would get 422) |
| 5. Google budget is an alert, not a cap | Plan Appendix A now says so; quotas reduce exposure, and monitoring is still needed |
| 6. Sequential implementation sessions | Plan §9 and the header above: one implementation session at a time in the shared working copy; read-only reviews may run in parallel |
| 7. One WS-3 branch, milestone gates | Kept as in the optimized prompt: one branch and one PR, eight ordered milestones, stops at the contract and owner gates |

**Kept from the optimized prompts unchanged:** the milestone structure, stop conditions and handoff format.

**Kept from the earlier Architect prompts:**
- the exact lock order;
- the review findings (plan Appendix B);
- the requirement to measure the budget before setting it;
- the shared Git and scope rules.

**One difference resolved in favour of the optimized prompts:** WS-3 builds data models only after the contract direction is reviewed (the earlier draft allowed them in parallel). This is safer, and the review is short.
