# Components

_Updated 2026-12-01 (Phase 4 storefront). Live preview of everything below: `/design-system` (development and test builds only)._

Rules: components take plain values and never calculate prices or stock; Server Components by default, `"use client"` only for interactivity; every interactive element has an accessible name; class names merge through `cn()` (`src/lib/utils.ts`, which knows the custom font-size tokens).

## Primitives (`src/components/ui/`, shadcn/ui pattern)

| Component | Props worth knowing | Notes |
|---|---|---|
| `Button` | `variant`: primary · accent · dark · light · outline · ghost; `size`: sm (36) · md (44) · lg (48) · icon; `shape`: control · pill; `block`; `asChild` | Defaults to `type="button"`. `asChild` styles a `next/link` as a button |
| `Input` | all `<input>` props | 2 px ink border, 48 px; red border when `aria-invalid` |
| `Label` | Radix label | Client component |
| `Badge` | `variant`: discount · sticker · neutral | "Save 40%", "Picked 5am today", "From Kirinyaga" |
| `Skeleton` | `className` | Hidden from screen readers |

## Layout and navigation

| Component | File | Notes |
|---|---|---|
| `SiteHeader` | `layout/site-header.tsx` | Display part: logo · area · search · basket on one row from 1024 px; logo · search · basket from 768 (area below); phones: logo + basket, area, search. Props: `announcements`, `notice` (staff), `demoNotice`, `deliveryArea`, `basketCount` (Phase 5), `loading` (reserves the bar and area row while streaming, no layout shift) |
| `SiteHeaderWithData` | `layout/site-header-with-data.tsx` | Loads store settings and zones (one streamed piece, incl. the demo notice) |
| `AnnouncementBar`, `FlagStripe` | `layout/announcement-bar.tsx` | Black top bar under the flag stripe; only the first message shows on phones |
| `SiteFooter` / `SiteFooterWithData` | `layout/site-footer*.tsx` | Contact details, opening hours and tagline from store settings; a link is made only from a value that gives a safe, working link (SEC-3); the design's sample numbers are never shown (D-7) |
| `PageContainer` | `layout/page-container.tsx` | 20 → 80 px margins, 1280 px content |
| `Section` | `layout/section.tsx` | Full-width band with an `<h2>` title, optional subtitle, `tone` cream or tint; labelled by its heading |
| `SkipLink` | `layout/skip-link.tsx` | First Tab stop; jumps to `#main-content` |
| `Logo` | `navigation/logo.tsx` | Text wordmark, links home; may wrap between "Soko" and "Fresh" with very large text |
| `SearchBox` | `navigation/search-box.tsx` | GET form to `/shop?q=` (works before JavaScript); keeps `?q=` on the shop page; ARIA 1.2 combobox with up to 5 suggestions (arrows, Enter, Escape; 4 px ink bar on the active option); "no matches" hint. `SearchBoxFallback` is the same form without JavaScript |
| `search-suggestion-source.tsx` | `navigation/` | Lazily loaded TanStack Query fetcher for suggestions (`/api/v1/products?q=&page_size=5`) |
| `BasketButton` | `navigation/basket-button.tsx` | Announces "Basket, 3 items"; shows no number while the count is unknown |

## Typography and states (`components/common/`)

| Component | Notes |
|---|---|
| `Heading` (`level`, `size`), `Text` (`variant`), `VisuallyHidden` | `level` sets the element (page outline), `size` sets the look |
| `LoadingState` | `role="status"`, polite announcement, skeleton rows |
| `EmptyState` | Title, description, action; `headingLevel` 2 or 3 |
| `ErrorState` | Client component; friendly wording from the error code; optional retry |
| `MockDataBanner` | Visible whenever MSW mock data is on |
| `DemoDataNotice` | Gold one-line note when the API's zones are demo records (F-15) |
| `Pagination`, `readPage` | Previous/next links with "Page 2 of 5"; `?page=` parser (1–9999) |

## Forms (`components/forms/`)

| Component | Notes |
|---|---|
| `TextField` | Visible label, hint and error linked with `aria-describedby`; `aria-invalid` on error. Spread React Hook Form's `register()` into it |
| `PhoneField` | `type="tel"`, phone keypad, autofill. Validate with `kenyanMobileSchema` (`utils/phone.ts`), which outputs E.164 for allauth |

## Product presentation (`components/products/`)

| Component | Notes |
|---|---|
| `PriceDisplay` | `price`, `wasPrice`, `wasStyle` card/full, `size`, `onDark`. Screen readers hear "KES 30, was KES 50". Invalid amounts show "Price unavailable" |
| `DiscountBadge` | Shows the API's percentage; nothing for 0 or invalid values |
| `StockNote` | From the API's status (F-10): "Only N left" (or "Only a few left"), "Sold out"; nothing when in stock |
| `OriginLine` | "Nyanya · from Kirinyaga" with `lang="sw"` on the local name |
| `ProductCard` | Pastel `tone` tile, `media` and `action` slots, optional `unit` ("Per 1 litre" when the name doesn't say it). Phones: price, then a full-width button (UX-4) |
| `CatalogueProductCard`, `ProductGrid` | Card filled from the mapper's model; grid 2 → 3 → 4 → 5 columns, one column on phones with very large text |
| `ProductImage` | `next/image` (`fill`, `sizes` matched to the grid) or a decorative category drawing |
| `CategoryTabs` | Links (`aria-current="page"`), Swahili labels with the English name for screen readers; scrolls sideways on phones |
| `AddToBasketButton` | `slug`, `kind`, `itemName`, `soldOut`, `label`. A plain button on the server and during hydration (`PlainAddButton`), then the lazily loaded `BasketControl` (Add, or the `LineStepper` once the item is in the basket). Falls back to the plain button if its chunk fails |
| `QuantityStepper` | `components/cart/quantity-stepper.tsx`: − / count / +, blocked reason beside "+" (`reasonVisible`), wraps at large text |

## Meal kits, home and delivery

| Component | File | Notes |
|---|---|---|
| `MealKitCard`, `MealKitGrid` | `meal-kits/meal-kit-card.tsx` | Green / black / red panels in order; items with quantities; separate-items total and saving only when the API gives a saving; names the sold-out item and disables the button |
| `Hero` (`HeroView`, `HeroText`, `HeroDelivery`) | `home/hero.tsx` | The `<h1>` is never a Suspense fallback (LCP); heading text, subheading and area stream in |
| `TrustStrip`, `WhyUs`, `PlaceholderTestimonial` | `home/*` | Pay-on-delivery items follow store settings; no money-back claim (D-16); testimonial labelled and development-only (D-6) |
| `HomeMealKits`, `HomeProducts` | `home/*` | Streamed sections with their own loading, empty and error states |
| `DeliveryAreaPicker`, `DeliveryEstimate` | `features/delivery/delivery-area-picker.tsx` | Button opens the lazily loaded `DeliveryAreaDialog` (Radix: focus trap, Escape, focus return; bottom sheet on phones): searchable list by county with fee and estimate |
| `BasketNoticeRegion` | `features/cart/basket-notice.tsx`, `notice-region.tsx`, `notice-store.ts` | One polite message area for the whole page (`announceBasket(text, tone)`); info clears after 10 s, errors stay until dismissed |

## Sign-in, account and basket (Phase 5)

| Component | File | Notes |
|---|---|---|
| `SignInForm` | `features/authentication/sign-in-form.tsx` | Phone step (React Hook Form + Zod, Turnstile) and code step; resend with countdown; full page load to the return path after success |
| `Turnstile` | `features/authentication/turnstile.tsx` | Explicit-render loader for Cloudflare's script; retries after a failed load |
| `AccountButton` → `AccountMenu` → `AccountPanel` | `features/authentication/account-*.tsx` | Plain "Account" link to `/sign-in` until interactive; then a disclosure menu showing the masked number and Sign out, or Sign in |
| `LiveBasketButton` | `features/cart/live-basket-button*.tsx` | Header count and drawer; zone sync; announces the merge result after sign-in. `PlainBasketLink` to `/basket` before it loads |
| `BasketDrawer` | `features/cart/basket-drawer.tsx` | Radix Dialog with the basket and a link to `/basket` |
| `BasketView` | `features/cart/basket-view.tsx` | Used by the drawer and `/basket`: warnings, price review, line rows, summary with free-delivery progress, checkout notice |
| `CheckoutButton` | `features/cart/checkout-button.tsx` | "Checkout opens soon…" (no checkout in Phase 5) |

## Adding a shadcn/ui component later

`components.json` is configured, so on a machine with internet access: `npx shadcn@latest add <name>` (the dialog uses `radix-ui` directly). Then adjust its colours to the tokens above and add a test.
