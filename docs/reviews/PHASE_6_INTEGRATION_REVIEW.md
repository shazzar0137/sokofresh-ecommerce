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

### 1.7 Working copies

Implementation sessions must not edit the same shared working copy at the same time (plan §9). The Architect works in its own cloud copies. Owner to keep WS-3 the only implementation session in the shared working copy until it hands over.

## 2. Integration review

_To do after #17 and #18 are merged (plan §12)._
