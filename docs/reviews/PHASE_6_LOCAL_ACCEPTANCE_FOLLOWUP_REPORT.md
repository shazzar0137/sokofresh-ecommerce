# Phase 6 Local Acceptance — Follow-up Report

_Follow-up acceptance test, 2026-12-25 (05:44–06:15 Nairobi). Tester: Claude (QA role), working in the owner's own Chrome (Claude in Chrome), with the owner present for window and zoom changes. Continues `docs/reviews/PHASE_6_LOCAL_ACCEPTANCE_AND_READINESS_REPORT.md` (24 Dec; kept on the owner's machine, not yet in the repository), whose new-address checkout was BLOCKED for want of a Maps key. Repository `main` = `5d14715` (PR #21), unchanged. No source code, environment file (other than the owner adding the Maps key), staff setting, PROJECT_STATE file or the original report was changed by the tester._

## 1. Verdict

**READY TO CLOSE PHASE 6** (updated 25 Dec, 06:50, after the owner decided D-102; the test itself ended at READY WITH REMAINING ACTIONS, see §14).

The previously blocked journey now works end to end on the owner's machine: new address on the map → saved → delivery slot → pay on delivery → review → one order placed → confirmation → orders list → details and tracking → staff moved it Confirmed → Being prepared → Out for delivery → Delivered with a complete, read-only history → customer tracking shows every step. The fast-delivery quote and the pay-now review were also checked without placing a second order. Checkout works at real 768, 391 and 360 CSS px viewports.

Condition 1 of the original report is **satisfied**. Condition 2 (owner decision on the temporary JavaScript limits, D-102) is **satisfied**: the owner chose Option C (hybrid) with the map loading on a tap (§14). The Pay now decision (KI-038) is still needed before real customers, and the D-102 size reductions are a Phase 7 entry task. No Critical, High or Medium defect was found; one new Low/Info observation each (§10).

## 2. Test environment

| Item | Observed |
|---|---|
| Date | 2026-12-25, 05:44–06:15 EAT |
| Commit | `main` = `5d14715` (unchanged since the original report); untracked: the original report only |
| Frontend | Next.js 16.4.6 dev server, `http://localhost:3000`, restarted by the owner after adding the key |
| Backend | Django dev server, `http://127.0.0.1:8000`, not restarted; `GEO_BACKEND` = `FakeGeoService` (default) |
| Customer | Existing demo test customer (test number, not a real customer), already signed in |
| Staff | Existing staff superuser (two-step sign-in enrolled), admin session from the 24 Dec test still valid |
| Browser | Owner's Chrome on Windows, display scaling 125 %; Grammarly extension installed |

## 3. Maps configuration summary (key not recorded)

| Item | Value |
|---|---|
| Key type | **Google Maps Platform Demo Key**, obtained by the owner with his personal Google account; **no billing account linked** |
| Where | `frontend/.env.local` as `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (one line, 39 characters, standard format). File is git-ignored by `frontend/.gitignore:16` (`.env*.local`); `git status` shows no environment file |
| Map ID | `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` unset → `DEMO_MAP_ID` (development fallback in `frontend/src/config/public-env.ts`) |
| APIs the code uses | Maps JavaScript API (`Map`, `AdvancedMarker`); Places library (New): `AutocompleteSuggestion.fetchAutocompleteSuggestions`, `AutocompleteSessionToken`, `Place.fetchFields(["location","formattedAddress"])` |
| Demo Key coverage | All of the above worked live; no key, referrer, map-ID, permission or quota error in the console |
| Demo Key limits | 100 requests per day per API (then pauses, no charge); for testing and prototyping only, not production. Photos and reviews unavailable (not used) |
| Server key | Not created; not needed (backend uses `FakeGeoService`) |
| Google Cloud | No project created (an attempted `sokofresh-dev` project did not complete and is not needed); no billing, budget or quota change |

## 4. Address entry, pin placement and persistence

| Check | Result | Evidence |
|---|---|---|
| Map loads | **PASS-L** | Google map with "Map data ©2026 Google"; earlier "map isn't set up" message gone |
| Search suggestions | **PASS-L** (24 Dec follow-up and today) | "Kitengela Mall", "Yaya Centre" → Kenyan suggestions, "Suggestions by Google" |
| Select suggestion moves pin | **PASS-L** | Pin to Kitengela Mall (-1.479109, 36.958391); status "Pin placed at the address you chose." |
| **Tap map to move pin** (previously untested) | **PASS-L** | Pin to -1.330729, 36.871857; status "Pin moved." Also at 391 and 360 px |
| **Drag pin** (previously untested) | **PASS-L** | Marker is draggable; dragged to -1.357912, 36.940522; "Pin moved." |
| North / South / West / East buttons | **PASS-L** | "Pin moved north."; 44 px tall at all widths |
| Moving the pin requires re-confirmation | **PASS-L** | "The pin is where the rider should come" unticks after the pin moves |
| Validation, empty form | **PASS-L** | "Place the pin on the map where we should deliver." and "Tell the rider where to come: house or building, and street."; focus to the field; **no request sent** |
| Server zone check | **PASS-L** | Pin outside Kitengela → `POST /api/v1/addresses` **422**; "This pin is in Nairobi County, outside Kitengela." with "Use Kilimani / Use Westlands" |
| Save address | **PASS-L** | `POST /api/v1/addresses` **201**, then `POST /api/v1/delivery/quote` **200**; checkout shows "QA Kitengela: QA Test House 1, Test Road (Kitengela)" |
| Persistence | **PASS-L** | `GET /api/v1/addresses` 200: label "QA Kitengela", lat -1.479109, lng 36.958391, zone Kitengela (exact pin); listed in "Your saved addresses" on a fresh checkout and reused for the order and the 390/360 px runs |
| Second address (fast zone) | **PASS-L** | "QA Kilimani fast", Yaya Centre, zone Kilimani: 201 + quote 200 |

**Limitations (not application defects):**
- The development `FakeGeoService` labelled a pin at Syokimau (Machakos County) as "Nairobi County". The rejection itself was correct; the county name comes from the fake service, not Google.
- There is no account or "My addresses" page in the frontend (pages: shop, product, basket, checkout, orders, sign-in). Saved addresses are viewed and chosen in checkout only. Not a Phase 6 requirement.
- After a correct save, the old "outside Kitengela" message stayed on screen until the next save (cosmetic, I-4).

## 5. Pay-on-delivery customer journey

Products: Tomatoes 1kg (KES 120) and Maize flour 2kg (KES 190), both with plenty of stock.

| Step | Result |
|---|---|
| Basket | 2 items, subtotal KES 310, Delivery to Kitengela KES 300, "Add KES 1,190 more for free delivery", total KES 610 (first load stayed on "Loading your basket…" until a reload; dev compilation, see I-3 in the original report) |
| Sign-in | Already signed in as the demo customer |
| Address | New "QA Kitengela" (§4) |
| Delivery | Kitengela slots 25–30 Dec shown; chose **Saturday 26 December, 9:00 am–12:00 pm** |
| Payment timing | **Pay on delivery** |
| Review | Items KES 310, Delivery KES 300, **Total KES 610**; correct quantities; "Prices and stock are checked again when you place the order." |
| Place order (once) | `POST /api/v1/orders` **201**, exactly **one** request; redirected to `/orders/SF-02GWB418?placed=1` |
| Confirmation | "Thank you! Your order is placed", order number **SF-02GWB418**, Status Confirmed, placed 25 Dec 2026 5:51 am, address, slot, Pay on delivery, items and totals |
| Orders list | SF-02GWB418, Confirmed, 2 items, KES 610 |
| Details and tracking | `GET /api/v1/orders/SF-02GWB418` 200; same details; "Order progress: Confirmed · 5:51 am" |
| Customer and address | Admin: the demo test customer (number masked in admin), address label QA Kitengela, text "QA Test House 1, Test Road", zone Kitengela, Time slot Sat 26 Dec 09:00–12:00 |
| Server totals | Admin: subtotal 310, kit savings 0, delivery fee 300, total 610; lines 120 × 1 and 190 × 1 |

**Other data seen, not created by the tester:** order **SF-V4MZGFQQ** (05:34, 7 items, KES 1,760, Confirmed) and a saved address "landmark plaza" (Kitengela) were created between sessions. They were not touched.

## 6. Delivery quote and payment timing

| Check | Result | Evidence |
|---|---|---|
| Slot-zone quote (Kitengela) | **PASS-L** | Quote 200; "Delivery KES 300. Free on orders of KES 1,500 or more."; 12 slots shown |
| **Fast-zone quote (Kilimani)** | **PASS-L** | Quote 200 after saving "QA Kilimani fast"; "Fast delivery to Kilimani. Arrives in about 45 to 75 minutes after you order. Delivery KES 150." (Admin: Kilimani is Fast, ETA 45–75 min; Westlands, Ruaka and Syokimau also Fast; Kitengela is Time slots) |
| Fast-delivery selection and review | **PASS-L** | Review: "Fast delivery, arrives in about 45 to 75 minutes", Items KES 30, Delivery KES 150, **Total KES 180**. **No order placed.** |
| Pay on delivery | **PASS-L** | Completed order SF-02GWB418; admin shows "Pay on delivery", no reservation expiry |
| Pay now presentation | **PASS-L** (presentation only) | Option shows "We hold your items for 30 minutes after you order, while you pay" and "Payment opens soon: online payment isn't switched on yet. A pay-now order that isn't paid within the time is cancelled and its items go back on sale." Review repeats it. **Place order stays enabled.** Not placed |
| Pay-now reservation and expiry behaviour | **PASS-A** (not run locally) | Backend expiry/release suites and Architect HTTP scripts (original report §6, rule 5). A local pay-now order was not created, to avoid a second order and a 30-minute hold |
| Stock released once / double submit / 409 price change | **PASS-A** | Original report §6 rules 3–5; Real-stack CI |

**KI-038 (owner decision still required):** Pay now is switched on in Store settings and can be chosen and placed, but no payment can be collected until Phase 7, so such an order always expires after 30 minutes. Either switch Pay now off in **Admin → Store settings** until Phase 7, or keep it on knowingly for testing. This is not a Phase 6 defect.

## 7. Staff order management and status history

| Check | Result | Evidence |
|---|---|---|
| Locate order | **PASS-L** | Admin → Orders, search "SF-02GWB418"; view-only order page |
| Available actions | **PASS-L** | List actions: Start preparing (confirmed orders), Out for delivery (orders being prepared), Mark delivered (orders out for delivery), Cancel… (choose a reason; stock comes back). No edit or Save on the order page |
| Invalid: Confirmed → Delivered | **PASS-L (rejected)** | "Not changed … (An order that is confirmed cannot become delivered.)"; status unchanged |
| Confirmed → Being prepared | **PASS-L** | "1 order(s) now being prepared: SF-02GWB418" |
| Being prepared → Out for delivery | **PASS-L** | "1 order(s) now out for delivery" |
| Invalid: Out for delivery → Being prepared | **PASS-L (rejected)** | "(An order that is out for delivery cannot become being prepared.)" |
| Out for delivery → Delivered | **PASS-L** | "1 order(s) now delivered" |
| Status history | **PASS-L** | 4 rows, oldest first: — → Confirmed (Customer, API, 5:51); Confirmed → Being prepared (Staff superuser, Admin, 5:56); → Out for delivery (5:57); → Delivered (5:57). From/to, actor, time and source recorded; reason blank (only cancellations ask for one). Rejected attempts not recorded |
| History cannot be edited | **PASS-L** | Status-event inline has max 0 forms, no inputs; the "Add another" link is hidden |
| Customer view after changes | **PASS-L** | Status Delivered, "Your order was delivered. Enjoy!"; progress Confirmed 5:51, Being packed 5:56, On the way 5:57, Delivered 5:57 |
| Cancel action | **NOT TESTED** | Not needed to reach Delivered; avoided changing stock |

All changes went through the admin actions (the application's transition service). No database record was edited directly.

## 8. Mobile checkout

Real CSS viewport widths were reached by un-maximising Chrome, resizing the window and using browser zoom. `innerWidth` is reported; usable width excludes the 9 px scrollbar.

| Requested | Actual `innerWidth` | Zoom / window | Pages checked | Result |
|---|---|---|---|---|
| 768 px | **768** | 125 % / 976 px | Review (pay now, fast), new-address form with map | **PASS** — no page overflow; map 586 × 317; Place order 135 × 48 |
| (extra) | 466 | 125 % / 599 px (Chrome minimum) | New-address form with map | **PASS** — map 357 × 253 |
| 390 px | **391** | 150 % / 602 px | Map tap, pin buttons, saved address, slots, payment, review, Place order, order details/tracking | **PASS** — tap placed the pin; slots 313 × 44; pay options 313 × 186 / 104; Place order 313 × 48 full width; no overflow on any step |
| 360 px | **360** | 175 % / 646 px | Map tap, pin buttons, saved address, slots, payment, review, Place order, orders list, order details/tracking | **PASS** — map 253 × 253; tap placed the pin; slots 284 × 44; Place order 284 × 48; no overflow; nothing clipped |

- Pin buttons (North/South/West/East) wrap onto two rows at 390 and 360 px, each 44 px tall, without overflow.
- The only targets under 24 px were Google's own map attribution links ("Keyboard shortcuts", "Terms", "Report a map error"), which SokoFresh does not control.
- Map tiles extend beyond the map box internally but are clipped by Google's container; page `scrollWidth` always equalled the viewport.
- **Development-only overlap:** the Next.js dev indicator ("N" / "1 Issue") sits over the bottom-left of the Place order button at 360 px. It does not exist in production builds.
- Earlier Low findings L-3 (tall header) and L-6 (small text links) still apply; nothing new.

## 9. Console, network and backend

| Source | Observed |
|---|---|
| Network (`/api/v1`) | All 2xx except the two intended **422** responses from the out-of-zone address saves. `POST /addresses` 201 (×2), `POST /delivery/quote` 200 (×2), `POST /orders` 201 (×1), `POST /basket/lines` 200, GETs for basket, addresses, orders 200 |
| Console errors | Repeated `[["basket"]]: No queryFn was passed` (known **L-2**, 99 in one session) and one React hydration warning caused by the Grammarly extension's `data-gr-*` attributes on `<body>`. No Google Maps error |
| Backend | No 5xx seen from the browser. The Django terminal was not inspected separately this session |

## 10. Defects, blockers and limitations

No Critical, High or Medium defect. No blocker remains for the local journey.

| ID | Severity | Area | What happens | Next action |
|---|---|---|---|---|
| I-4 (new) | Info | Address form | After an out-of-zone rejection, moving the pin into the right area leaves the old "This pin is in Nairobi County, outside Kitengela" message visible until Save is pressed again | Optional: clear the zone message when the pin moves (frontend) |
| I-5 (new) | Info | Admin / dev data | `FakeGeoService` names Syokimau as Nairobi County | None for Phase 6; real geocoding comes with the server key |
| L-1…L-6, I-1…I-3 | Low / Info | (original report §8) | Unchanged. L-2 still floods the dev console | As planned (size-reduction PR, small backend PR) |

**Limitations of this test:**
- Pay-now order creation, reservation expiry and stock release were not run locally (automated evidence only).
- The cancel action was not exercised.
- The race-for-the-last-item exit criterion was **not** tested locally. A normal order succeeding is not evidence for it.
- The Demo Key allows 100 requests a day per API and is not for production.
- The basket still holds one Sukuma wiki bunch (KES 30) from the fast-delivery check. No order was placed for it.

## 11. Owner action list (updated)

| # | Action | Before Phase 7? | Before go-live? | Status |
|---|---|---|---|---|
| 1 | Maps key and one local order | — | — | **Done** (Demo Key; order SF-02GWB418 delivered) |
| 2 | Decide the temporary JavaScript limits (D-102) | (original condition 2) | — | **Decided 25 Dec**: Option C + map on tap (§14) |
| 2a | Size-reduction PR per D-102: `/sign-in` and saved-address `/checkout` to ≤ 170 kB; map loads on a tap so new-address `/checkout` reaches ≤ 170 kB | **Yes**, before payment work merges into checkout | Yes | Open (Phase 7 entry task, frontend) |
| 3 | **Decide Pay now (KI-038)**: switch off in Admin → Store settings until Phase 7, or keep on knowingly | No | **Yes** | Open |
| 4 | Standard Maps browser key with billing (and the server key if real geocoding is wanted) | No | **Yes** (Demo Key is not for production) | Open |
| 5 | Pillow CVE review (KI-047) | No | Yes | Due **2027-01-15** |
| 6 | Re-seed or set real slots, dispatch point and zone fees (demo slots end 30 Dec 2026) | No | Yes | Open |
| 7 | Email provider for staff codes (KI-039), privacy policy page and ODPC registration (D-080) | No | **Yes** | Open |
| 8 | Optional tidy-up: remove the test basket item; keep or delete test addresses "QA Kitengela" and "QA Kilimani fast" and order SF-02GWB418 | No | Before real data | Owner's choice |

## 12. Automated and CI evidence relied on

Not repeated in this session; taken from the original report (§3, §6) and the Phase 6 completion and integration reviews:

- **Race for the last item on PostgreSQL** (exit criterion): backend 20/20 runs; Architect 10 concurrent HTTP buyers, 3/3; Real-stack CI on `main`.
- Double submit → one order (6 identical requests); 409 on price change; expired unpaid orders release stock once; `slot_full` race.
- Address and order owner scoping (404/422, 401 signed out).
- Append-only status history (database refuses edits).
- Real-stack CI places an order under production settings: #110 on `5d14715`, #109 on `ffb1434`. Backend CI #178, Frontend CI #169, Secret scan #242/#243 green (checked 24 Dec; `main` unchanged since).

## 13. Phase 6 closure recommendation

**READY TO CLOSE PHASE 6.** At the end of the test the recommendation was READY WITH REMAINING ACTIONS, pending D-102. The owner decided D-102 on 25 Dec (§14), so both conditions of the original report are now met. The critical local journey works, there is no Phase 6 defect to fix, and the requirements not practical to verify locally are covered by automated/CI evidence (§12). Remaining owner items (KI-038 Pay now, a standard Maps key, Pillow review, real slots, email provider, privacy policy) and the D-102 size reductions carry into Phase 7 and go-live.

Status summary:

| Requirement | Status |
|---|---|
| Local address creation and persistence | **Locally verified** |
| Delivery quote and selection (slots and fast) | **Locally verified** (fast: quote and review, no order) |
| Pay-on-delivery order placement | **Locally verified** |
| Server-calculated totals | **Locally verified** (basket, review, confirmation and admin agree: 310 + 300 = 610; fast 30 + 150 = 180) |
| Confirmation and tracking | **Locally verified** |
| Staff order actions and status history | **Locally verified** (cancel not tested) |
| Pay-now reservation, expiry, single release | Verified by automated/CI evidence |
| Race for the last item on PostgreSQL | Verified by automated/CI evidence; **not tested locally** |
| Mobile checkout at 360 / 390 / 768 | **Locally verified** at 360, 391 and 768 CSS px |
| D-102 JavaScript limits decision | **Decided by the owner, 25 Dec** (Option C + map on tap, §14) |
| KI-038 Pay now decision | Open (owner, before real customers) |
| Failed | None |
| Blocked | None |

## 14. D-102 owner decision (recorded 25 Dec 2026, 06:50 EAT)

The owner decided D-102 after this test, in the same session. Measurements are from the Phase 6 integration review §2.6 (Brotli-11, 360 px; CI on `36d7bec`, new-address checkout and order page measured locally). This acceptance test did not re-measure sizes.

| Page | Measured | Over 170 | Decision |
|---|---|---|---|
| `/sign-in` | 203.0 kB | 33.0 | **Reduce to ≤ 170 kB** (plain validation in place of the form and validation libraries; estimate about 168). No exception |
| `/checkout`, saved address | 173.7 kB (about 173.8 after PR #20's last text change) | 3.7 | **Reduce to ≤ 170 kB** (load later steps when needed, share query code; estimate 166–170). No exception |
| `/checkout`, new address | 189.3 kB | 19.3 | **One temporary exception: ceiling 190 kB**, held by CI so it cannot grow. Expires when map-on-tap ships, and in any case **before the payment step merges into checkout**. Target ≤ 170 kB (estimate about 166 with map on tap) |
| All other pages | 164.6–169.8 kB | — | Stay ≤ 170 kB, already enforced by CI |

- **Option chosen:** C (hybrid). The alternatives were A (all pages to 170 kB before payment work, no exceptions) and B (three temporary exceptions: 174 / 190 / 204 kB).
- **Map interaction:** **Yes, the new-address map loads only when the customer taps "Set the pin on the map".** This saves about 16 kB at the cost of one extra tap. Without it the page would stay near 182 kB.
- **Target unchanged:** 170 kB per page (O-13). No permanent exception.
- **Who and when:** a frontend size-reduction PR, a Phase 7 entry task, completed before payment code is added to checkout. The CI ceiling for new-address checkout (190 kB) should be added with or before that PR.
- **Not yet recorded in PROJECT_STATE.** This report records the decision. `PROJECT_STATE/02_DECISIONS_AND_CHANGES.md` (D-102) should be updated by the Phase 7 Coordinator in its next state PR.
