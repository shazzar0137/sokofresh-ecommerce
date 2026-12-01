# Frontend Accessibility

_Updated 2026-12-01 (Phase 4 storefront). Target: WCAG 2.2 AA (NFR-08, NFR-09). Tests: `../testing/TESTING.md`. Independent review results: `../quality/PHASE_4_FRONTEND_REVIEW.md`._

## How it is checked

| Check | Where | Result (Phase 4) |
|---|---|---|
| axe-core in jsdom (all components, open dialog) | `tests/accessibility/components.a11y.test.tsx` | 0 violations |
| axe-core in a real browser, WCAG 2.2 A/AA incl. contrast | `tests/e2e/accessibility.spec.ts`: home, shop (search, category + sort, no results, API error), meal kits, basket, design system, 404, open area dialog, open suggestions | 0 violations |
| Target size ≥ 24 px (2.5.8); 44 px touch targets on phones (project rule) | e2e | Pass |
| Reflow at 320 px; 360 px with 200% text (1.4.4, 1.4.10) | `tests/e2e/responsive.spec.ts` | No sideways scroll, no clipped product names |
| Layout shift while streaming | e2e (CLS < 0.1) | Pass with fixture data |
| Keyboard: Tab order, skip link, combobox, dialog | e2e and component tests | Pass |
| Screen readers (NVDA, TalkBack, VoiceOver) | Manual | **Not done yet**: announcements were checked through the DOM and ARIA only (before launch) |

## Patterns used

- **One `<h1>` per page**, then `<h2>` per section, `<h3>` per card in sections; on the shop and meal-kit pages the cards are `<h2>`. Landmarks: header, `search`, main, named navigations ("Product categories", "Sort products", "Pages", "Footer"), footer.
- **Search box**: ARIA 1.2 combobox (`aria-expanded`, `aria-controls`, `aria-activedescendant`); Arrow keys move, Enter picks, Escape closes; the active option has a 4 px ink bar (≥ 3:1), not only a pale background; the number of suggestions is announced; a plain form underneath works without JavaScript.
- **Search and filter results are announced** through the page title ("Search: “sukuma” · SokoFresh", "Matunda · SokoFresh"), which Next.js announces after client navigation.
- **Delivery-area dialog** (Radix): focus moves to "Search areas", stays inside, Escape and closing return focus to the button; the number of matching areas is announced; bottom sheet on phones.
- **Add buttons** are named "Add Tomatoes 1kg to basket" / "Ripe bananas is sold out". Until the basket exists, one shared polite live region says "Tomatoes 1kg: not added. Online ordering opens soon…", re-announced on each press and cleared after 7 s.
- **Language**: Swahili names carry `lang="sw"` (product local names, category tabs, the category in result summaries). Kit names come from the API without a language field, so they are not marked.
- **Prices**: screen readers hear "KES 30, was KES 50"; colour is never the only signal (stock notes and badges are words).
- **Focus ring**: 3 px ink outline, cream on dark, green and red panels.

## Known gaps (tracked)

- Screen-reader testing on real devices (KI-016).
- Kit names are not language-tagged (needs a language from the API).
- Header has no direct links to Shop / Meal kits and no account entry yet (review UX-7, D-13).
