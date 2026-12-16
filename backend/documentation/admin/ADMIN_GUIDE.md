# Staff guide: managing the shop in Django admin (Phase 4)

_For the owner and staff. No programming needed. Created 2026-11-30._

Django admin is the staff tool (ADR-0008). In development it is at
http://127.0.0.1:8000/admin/; on a server it is at the secret path set by
`DJANGO_ADMIN_URL`. Sign in in two steps: your phone number and password,
then the 6-digit code from your authenticator app (see "Two-step sign-in" below).

## Two-step sign-in (since Phase 6)

Every staff member needs an **authenticator app** on their phone, such as
Google Authenticator, Microsoft Authenticator or Authy (free).

**Signing in:**
1. Open the admin page. Type your phone number and password, then click **Log in**.
2. Open the authenticator app and find **SokoFresh**.
3. Type the 6-digit code it shows into **Code**, then click **Verify**.

The code changes every 30 seconds. If it is refused, wait for the next one. After
too many wrong tries you must wait 15 minutes. You stay signed in for 8 hours.

**Setting up a new staff member** (the owner does this, with the person next to you):
1. Make sure the person has a staff account with a password.
2. On the server, in a terminal, run:
   `uv run python manage.py enrol_staff_mfa 07XXXXXXXX` (their phone number).
3. The person opens the authenticator app, taps **+** or **Add account**, chooses
   **Scan a QR code** and scans the square shown in the terminal.
4. They read out the 6-digit code; type it when asked.
5. The terminal shows **10 recovery codes once**. Write them down or print them,
   and give them to the person to keep somewhere safe (not on the same phone).

**Lost phone:**
- Sign in with one of the **recovery codes** instead of the 6-digit code. Each
  recovery code works once.
- Then the owner runs the set-up again with `--reset`:
  `uv run python manage.py enrol_staff_mfa 07XXXXXXXX --reset`. This removes the
  old phone, signs the person out everywhere and gives new recovery codes.

The terminal must be a real interactive one: the command refuses to run where its
output could be saved in logs. Nobody can add or view authenticators in the admin
pages; only this command can.

## Who can do what

| Task | Staff role | Admin role |
|---|---|---|
| Add and edit products, prices, photos, meal kits, categories, farms/suppliers | Yes | Yes |
| Change stock | Yes | Yes |
| See stock history and the audit log | Yes (read only) | Yes (read only) |
| Edit store settings and delivery zones | View only | Yes |
| Delete categories, farms/suppliers, meal kits | No | Yes (only if nothing uses them) |
| Delete products or stock rows | No one: untick **Active** instead | No one |
| Change or delete stock history | No one | No one |

Roles are groups. To give someone a role: **Accounts → Users →** click the user
→ **Groups** → choose **Staff** or **Admin** → tick **Staff status** → **Save**.

## Change a price (it changes during the day)

1. **Catalogue → Products**.
2. Find the product (search box: English or Swahili name).
3. Type the new number in the **Price (KES)** column. Optional: a higher
   **Was-price (KES)** shows the old price crossed out with "Save X%".
4. Click **Save** at the bottom of the list.

Whole shillings only. The was-price must be higher than the price, or it is
refused. Every price change is recorded with your name (**Auditlog → Log entries**).
Customers see the new price within about 30 seconds.

## Change stock

You never type over the stock number. Instead:

1. **Inventory → Stock levels** → click the product.
2. Use **one** of the two boxes:
   - **Set stock to**: after counting, e.g. `40`.
   - **Add or remove**: e.g. `20` for a delivery, `-3` for spoiled items.
3. Write a **Reason** (required), e.g. "Morning count" or "3 spoiled".
4. **Save**.

Stock cannot go below 0; trying to remove more than is left shows an error and
changes nothing. Every change is kept in **Inventory → Stock movements** with
who, when, how much and why. The last 10 changes also show on the stock page.

**"Only N left" note:** shown when stock is at or below the low-stock number.
Set the shop-wide number in **Store → Store settings → Stock** (0 turns the
note off). One product can have its own number on its stock page
(**Low-stock note**).

## Add a product

1. **Catalogue → Products → Add product**.
2. Fill in **English name**, **Swahili name**, **Category**, **Price (KES)**,
   **Unit** (e.g. `1kg`, `bunch`) and **Origin** (e.g. `Kinangop`).
3. The **Slug** (web-address name) fills in by itself. Check it; it cannot be
   changed after saving, because links would break.
4. Photos: under **Product images** click **Add another**, choose a JPEG, PNG or
   WebP up to 5 MB, and describe the photo in **Alt text** (read aloud to blind
   customers). The image with the lowest **Sort order** is the main one.
5. **Save**. The product starts with 0 stock: set its stock next (above).

To stop selling a product, untick **Active** (in the list or on the product page).

## Meal kits

**Catalogue → Meal kits → Add meal kit**: name, **Kit price (KES)**, then add the
products and quantities in the **Meal kit items** rows. The page shows the
separate total and the saving at today's prices after saving. A kit shows as
unavailable on the website when any item is inactive or short of stock.

## Store settings (Admin role)

**Store → Store settings** opens the single settings page:

- Store information and contact numbers shown on the website.
- **Homepage messages**: the announcement bar (tick **Announcement is active**)
  and the main heading.
- **Free delivery from (KES)**: empty means no free delivery.
- **Payment timing**: at least one of "pay now" and "pay on delivery" must stay
  ticked. A change affects new orders only.
- Dispatch point and fast-delivery radius are not shown to customers (used from
  Phase 7).

## Delivery zones (Admin role)

**Delivery → Delivery zones**: name, county (Nairobi, Kiambu, Kajiado,
Machakos), the areas covered (shown to customers), mode (fast or time slots),
fee, optional free-delivery amount for that zone, and for fast zones the
estimated arrival range in minutes.

## Demo data (development and staging only)

Rows marked **Is demo** were made by the demo seed command: their prices,
stock, origins and fees are **samples, not real**. Filter the product list by
**Is demo** to find them. Do not use the demo command on the live shop.
