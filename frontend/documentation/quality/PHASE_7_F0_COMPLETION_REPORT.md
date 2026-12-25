# Phase 7 F0: Page sizes (D-102) and checkout leftovers: completion report

_Frontend chat, 2026-12-25. Branch `feature/phase-7-page-sizes`, from `main` = `ab07662` (D-103 and the Phase 7 plan present). No contract change; no backend file touched. Unattended run under the owner's Part 3 instructions; nothing on the owner-only list was done._

## 1. Result

**Every page is now at or under 170 kB first-view JavaScript (Brotli-11), and CI holds all of them there, including checkout signed in.** D-102's temporary 190 kB limit for the new-address checkout is not needed: the map opens on a tap in this same PR.

| Page (measured on the stub, 360 px, 3 s idle, 1 kB = 1000 bytes) | Before (this branch's start = `main`) | After | Headroom |
|---|---|---|---|
| `/sign-in` | 203.0 kB | **165.2 kB** | 4.8 |
| `/checkout` signed in, saved address | 173.7 kB | **166.2 kB** | 3.8 |
| `/checkout` signed in, new address | 189.3 kB | **169.8 kB** | **0.2** (KI-052) |
| `/checkout` signed out | 173.7 kB | 166.2 kB | 3.8 |
| `/`, `/shop`, `/meal-kits`, product page | 164.7 kB | 164.7 kB | 5.3 |
| `/basket` | 169.8 kB | 169.8 kB | 0.2 (unchanged, KI-052) |
| `/orders` | 166.3 kB | 166.3 kB | 3.7 |

Before figures: measured on this branch before any change (identical to the integration review's figures). After figures: `npm run check:production` on the final code, built without test flags and with the CI build values. (The public build values are written into the code, so a build with other values can differ by 0.1 kB; a build with a Turnstile key gave 169.7 kB for the new-address checkout.) Google's Maps script no longer loads in the checkout's first view at all (it was never counted, being cross-origin).

## 2. What changed

**Sign-in (203.0 → 165.2 kB).**
- Plain field checks replace `react-hook-form`, `@hookform/resolvers` and `zod`. All three were removed from `package.json`; `zod` remains only as a development dependency of the lint plugin.
- Same messages, same focus moves:
  - no message before the first try;
  - after a try, the message follows the typing;
  - a failed try or a server message focuses the field, after the message is on the page.
- `checkKenyanMobile()` replaces the zod schema in `utils/phone.ts`.

**Checkout.**
- **Later steps on demand.** Delivery, payment and review download when the customer reaches them. Each starts downloading after the tap before it (`onDemand(...).preload()`), never in the first view.
- **Address form on demand.** The new-address form is in the first view only when there is no saved address. Otherwise it loads on "Add a new address". That press is a transition, so the button stays focused until the form is there; the form then focuses its own heading.
- **Map on a tap.** The map, and Google's script, load only on "Set the pin on the map". Focus moves to the map area (`role="group"`, "Map for the delivery pin"). The map's code starts downloading at the first focus in the form.
- **Failed downloads.** If a step's, the form's or the map's code does not download, that part says "This part of the checkout didn't load" with "Reload the page". The rest of the checkout stays (`components/checkout/on-demand.tsx`).
- **Error wording on demand.** Wording needed only after a failure loads only then: the address save errors (`address-errors.ts`, with a fallback sentence if even that fails) and the delivery-check error (`quote-error.tsx`).

**CI (`check-production-build.mjs`, `frontend-ci.yml`).**
- 170 kB is enforced on every page, including `/sign-in` and `/checkout`.
- New: `/checkout` signed in, with a saved address and with none. These use made-up customers on the stub backend.
- The check fails if a signed-in view did not show what it claims (the new-address form, or the saved address).
- The CI build now has the stand-in Maps value (`e2e-not-a-real-key`), so the real new-address form is measured; before, CI measured the "not available" version. A Turnstile test key was tried too, but on GitHub's runners Cloudflare's widget keeps the network busy and the page never goes idle (first CI run on `766cec5` failed there). It was removed: the sign-in page's code is the same without it (165.2 kB measured both ways).

**Leftovers.**
- **KI-049, sign-in link.** A 401 while the addresses or the delivery check load says "You've been signed out. Your basket is kept. Sign in again to finish your order." with a Sign in link back to checkout (review I-12).
- **KI-049, pin feedback.** A visible line says "Pin placed…" or "Pin moved…" until the box is ticked (I-13).
- **KI-049, axe on every step.** The browser accessibility test scans the address step (map closed and open), then delivery, payment and review.
- **Acceptance I-4.** The "outside the area" message goes away when the pin moves.
- **Acceptance L-2.** The add buttons no longer log `[["basket"]]: No queryFn was passed` on every render in development. `useWatchBasket` carries the same sign-in-aware read as `useBasket` and still never reads by itself.

## 3. Tests (all run on the final commit `dc38335` unless stated)

| Command | Result |
|---|---|
| `npm run test:coverage` (Vitest) | **942 passed** (59 files); statements 91.94 %, branches 86.44 %. `main` had 929 |
| `npx playwright test --project=chromium-desktop --project=chromium-mobile` | **254 passed, 48 skipped** (the skips are the same as on `main`: real-backend and other-project specs) |
| `npm run lint`, `npx tsc --noEmit` | clean |
| `CI=1 npm run check:production` (built with the CI values) | **passed**: ten views, all ≤ 170 kB |
| Same check with the limit lowered to 169 kB (temporarily, on `ee43941`) | failed on `/basket` and the new-address checkout, as it should |
| New tests on the old code | sign-in: the characterization tests passed on the old code first (behaviour kept). Map on a tap, pin status, stale message, 401 link, focus on the new form, "No queryFn", failed download: each failed before its change |

**Not run here:** the real-backend browser journey against Django. Real-stack CI runs it on the pushed commit; it was updated to tap the map first. Node 24 (the project's version) was used for builds and tests here.

## 4. Independent reviews (read-only subagents that did not write the code)

| Reviewer | Question | Found | Done |
|---|---|---|---|
| `general-purpose` with the `design:accessibility-review` skill | Keyboard and screen reader at 360 px; any regression? | No Critical or High. **M1** pin announced twice. **M2** focus dropped to the page while the form loaded. **M3** no recovery if a step's code fails to download. **L1** "no pin" error should point at the map button. **L2** sign-in focused before the message was there. **L3** no focus ring on the map area. **L4** loading states may not be announced. **L5** status line outside the map group | M1–M3 and L1–L3 fixed with tests. L4 is the existing pattern; the step heading takes focus, so it is not needed. L5 went away with M1 |
| `general-purpose` with the `design:ux-copy` skill | Are the new words clear, short, true and consistent? | No High. **M-1** signed-out wording differed from the existing words. **M-2** map hint was ambiguous. **L-1** "Check that…". **L-2** status line stayed after ticking. **L-3** loading labels | All fixed. "Set the pin on the map" kept, as the owner chose it |
| `vercel:performance-optimizer` | Are the savings real and honest, and is anything slower? | Claims hold. Real code-splitting; nothing static in the first view; the markers are sound; the test keys are needed. **M1** waterfall into the delivery step. **M2** = a11y M3. **M3** map starts only on the tap. **L4** 0.2 kB headroom. **L5** controlled inputs re-render the sign-in form (acceptable). **L6** `useWatchBasket` costs nothing. **L7** stale comment | M1, M3 and L7 fixed (preloads after interaction). L4 recorded as **KI-052**. L5 accepted |

The fixes first took the new-address checkout to 170.6 kB, and the CI check failed. Moving the error wording out brought it to 169.8 kB.

**Security review (manual, this change):**
- No new endpoint, data or contract.
- The stub customers are made up (`+254700000901/2`), signed in with the stub's fixed code, and only when the stub backend is running. In CI the check fails rather than sign in anywhere else.
- The CI build value is a public stand-in: a Maps value that is not a key. Google is never contacted, because the check never taps the map.
- No secret, real phone number or customer data in code, tests, logs or commits; a regex scan of the diff found none.

## 5. Decisions made within the approved plan (D-106)

- Removed the three form libraries rather than keep them unused (removing is not adding a package).
- No 190 kB CI step: the map tap shipped in the same PR, so D-102's exception ends at once.
- CI measures the real new-address form by giving its build a stand-in Maps value (no Turnstile key: see §2).
- `onDemand` downloads start only after an interaction, so they never count in the first view.

## 6. Open items

- **KI-052 (Low): 0.2 kB of headroom** on the new-address checkout, and 0.2 kB on `/basket` (unchanged from `main`). The next small growth in shared code fails CI on those pages, often in an unrelated PR. Suggested next reductions: the address form itself, and the basket page's stepper. The 165 kB target is the working limit.
- **Not done here:** an INP spot check of the sign-in form on a throttled phone (perf L5). The real-backend journey was not run locally (CI runs it).

## 7. Report to the Coordinator

The paste-ready block is in the top note of `PROJECT_STATE/00_HANDOVER.md` and in the final message of this session.
