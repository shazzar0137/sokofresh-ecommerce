# Frontend Accessibility

_Updated 2026-12-06 (Phase 5 sign-in and basket). Target: WCAG 2.2 AA (NFR-08, NFR-09). Tests: `../testing/TESTING.md`. Independent review results: `../quality/PHASE_5_FRONTEND_REVIEW.md` (Phase 4: `PHASE_4_FRONTEND_REVIEW.md`)._

## How it is checked

| Check | Where | Result (Phase 5) |
|---|---|---|
| axe-core in jsdom (all components, open dialog) | `tests/accessibility/components.a11y.test.tsx` | 0 violations |
| axe-core in a real browser, WCAG 2.2 A/AA incl. contrast | `tests/e2e/accessibility.spec.ts`: home, shop (search, category + sort, no results, API error), meal kits, design system, 404, open area dialog, open suggestions; **Phase 5** in `tests/e2e/basket.spec.ts`: shop with a stepper, `/basket`, open basket drawer, sign-in (both steps) | 0 violations |
| Target size ≥ 24 px (2.5.8); 44 px touch targets on phones (project rule) | e2e | Pass |
| Reflow at 320 px; 360 px with 200% text (1.4.4, 1.4.10) | `tests/e2e/responsive.spec.ts` | No sideways scroll, no clipped product names |
| Layout shift while streaming | e2e (CLS < 0.1) | Pass with fixture data |
| Keyboard: Tab order, skip link, combobox, dialog | e2e and component tests | Pass |
| Screen readers (NVDA, TalkBack, VoiceOver) | Manual | **Not done yet**: announcements were checked through the DOM and ARIA only (before launch) |

## Patterns used

- **One `<h1>` per page**, then `<h2>` per section, `<h3>` per card in sections; on the shop and meal-kit pages the cards are `<h2>`. Landmarks: header, `search`, main, named navigations ("Product categories", "Sort products", "Pages", "Footer"), footer.
- **Search box**: ARIA 1.2 combobox (`aria-expanded`, `aria-controls`, `aria-activedescendant`); Arrow keys move, Enter picks, Escape closes; the active option has a 4 px ink bar (≥ 3:1), not only a pale background; the number of suggestions is announced; a plain form underneath works without JavaScript.
- **Search and filter results are announced** through the page title ("Search: “sukuma” · SokoFresh", "Matunda · SokoFresh"), which Next.js announces after client navigation.
- **Delivery-area dialog** (Radix): focus moves to "Search areas", stays inside, Escape and closing return focus to the button; the number of matching areas is announced; bottom sheet on phones. The whole sheet is one scroll area, so at 360 px with 200% text the last area can still be reached (Stage B R-8).
- **Add buttons** are named "Add Tomatoes 1kg to basket" / "Ripe bananas is sold out"; once added they become a stepper group ("Tomatoes 1kg in your basket") with "One more …" / "One fewer …" buttons. A blocked "+" stays focusable (`aria-disabled`) and its reason ("Up to 99 per item", "Only 3 left") is its description and shown beside it.
- **One message area** (`role="status"`, polite) for basket results: text only inside the live region, Dismiss outside it; information clears after 10 s, errors stay until dismissed; Escape dismisses; with a dialog open (drawer, area sheet) the first Escape closes only the dialog and a second one hides the message (Stage B UI-5); it never covers the focused control and does not close the basket drawer. Hiding the "baskets combined" note on `/basket` keeps focus in the basket region (UI-4).
- **Sign-in:** focus moves to the code field, back to the phone field, and to the resend step; the error box takes focus and is read once (not `role="alert"`); the robot check's state is a status; wait times are words ("Try again in 5 minutes").
- **Basket:** a named region takes focus after a review; the total is read in words when it is unknown; unavailable lines say "Not counted" in words, not only by dimming; the drawer is a Radix dialog (focus trap, Escape, focus return).
- **Account menu:** a disclosure button; closes on Escape, outside click and when focus leaves; fits phones at 360 px with 200% text. The panel is anchored to the header, not the button, so it stays on screen at every width (Stage B R-6).
- **Header at 200% text** (Stage B R-6): items wrap (flex-wrap, `order`), the search box wraps to its own row when there is no room, and Account and Basket stay on top and clickable at 768, 1024 and 1280 px.
- **Whole-kit buttons** are named "Add whole kit to basket: {kit name}", starting with the visible label (WCAG 2.5.3, UI-6).
- **Language**: Swahili names carry `lang="sw"` (product local names, category tabs, the category in result summaries). Kit cards show the Swahili name with `lang="sw"`.
- **Prices**: screen readers hear "KES 30, was KES 50"; colour is never the only signal (stock notes and badges are words).
- **Focus ring**: 3 px ink outline, cream on dark, green and red panels.

## Known gaps (tracked)

- Screen-reader testing on real devices (KI-016).
- Header has no direct links to Shop / Meal kits yet (review UX-7, D-13); the Account entry exists since Phase 5.
- Kit names are now marked `lang="sw"` where the API gives the Swahili name (A11Y-4/API-9).
