# Staff guide: managing the shop in Django admin (Phase 4)

_For the owner and staff. No programming needed. Created 2026-11-30._

Django admin is the staff tool (ADR-0008). In development it is at
http://127.0.0.1:8000/admin/; on a server it is at the secret path set by
`DJANGO_ADMIN_URL`. Sign in with your phone number, your password and a code
we email you (see below).

## Signing in: password, then a code from your email

Every staff sign-in has two steps (D-031, ADR-0015):

1. Open the admin page. Type your **phone number** and **password**, then click **Continue**.
2. We email you a **6-digit code** (subject "Your SokoFresh staff sign-in code").
   Type it in the **Code** box and click **Sign in**. The code works **once**, for **5 minutes**.
3. You stay signed in for **12 hours**. After that, sign in again.

If the email has not arrived after a minute, check your spam folder, then click
**Send a new code** (a new code can be sent once a minute). Only the newest code works.

**Look after your email account.** Anyone who can read your email and knows your
password could sign in as you. Use a strong password for your email and switch on
its own two-step sign-in. If you get a code you did not ask for, tell the owner
straight away: someone may know your password.

Too many wrong passwords or codes (5 in 15 minutes) block that phone number for a
while ("Too Many Requests"). Wait 15 minutes and try again.

### Recovery codes (when email does not work)

When you are set up you get **10 recovery codes** like `ACDEF-GHJKM-NPQRT-UV`.
Keep them somewhere safe and private (a password manager, or on paper in a locked drawer),
not in your email. Each code works **once**.

To use one: type your phone number and password, click **Continue**, choose
**Recovery code** under **Confirm with**, type the code (upper or lower case, with
or without dashes) and click **Sign in**. When you have used most of them, ask the
owner for a new set (the old ones then stop working).

### For the owner: setting staff up, new codes, lost access

Nobody can open admin until they are set up, so this is done on the server with
one command (an engineer can run it for you). Replace the example numbers with
the real ones; `--by` is **your** phone number (you must be a superuser) and is
recorded in the server log.

| Task | Command |
|---|---|
| See who is set up | `python manage.py staff_mfa status` |
| Set someone up (or change their email) | `python manage.py staff_mfa enrol --phone 0712345678 --email name@example.com --by 0711111111` |
| Give someone a new set of recovery codes | `python manage.py staff_mfa new-codes --phone 0712345678 --by 0711111111` |
| Lost phone, lost email access, or the person left | `python manage.py staff_mfa reset --phone 0712345678 --by 0711111111` |

- `enrol` and `new-codes` print the recovery codes **once**. Hand them to the
  person straight away (in person, not by email or chat). They are never shown again.
- `reset` signs the person out of admin everywhere at once. They cannot sign in
  again until you run `enrol` for them. If someone **left**, also untick **Active**
  on their user.
- **If you lose your own email access and recovery codes:** whoever has access to the
  server runs `reset` and then `enrol` for your number, with your number after `--by`.
  This is the emergency route, so keep server access limited to people you trust.
- **Email must work in production.** The server refuses to start without a real
  email (SMTP) setup. In development the code is printed in the server's terminal
  window instead of being emailed.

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
| See orders; move them along; cancel them (with a reason) | Yes | Yes |
| Edit, add or delete an order, or change its history | No one | No one |
| See the payment queue and refused codes | Yes (read only) | Yes (read only) |
| Mark a payment paid, reject it, reopen it, mark a refused code checked | Only people in **Payment checkers** | Only people in **Payment checkers** |
| Move a code to another order; record a refund sent; change the Pochi number | Superuser only | Superuser only |

Roles are groups. To give someone a role: **Accounts → Users →** click the user
→ **Groups** → choose **Staff** or **Admin** → tick **Staff status** → **Save**.

## Change a price (it changes during the day)

1. **Catalogue → Products**.
2. Find the product (search box: English or Swahili name).
3. Type the new number in the **Price (KES)** column. Optional: a higher
   **Was-price (KES)** shows the old price crossed out with "Save X%".
4. Click **Save** at the bottom of the list.

Whole shillings only. The was-price must be higher than the price, or it is
refused. Every price change is recorded with your name (**Audit log → Log entries**).
Customers see the new price within about 30 seconds.

## Change stock

You never type over the stock number. Instead:

1. **Inventory → Stock levels** → click the product.
2. Use **one** of the two boxes:
   - **Counted on the shelf**: **count before packing** orders, then type
     **everything on the shelf**, including items kept aside for open orders,
     e.g. `40`.
   - **Add or remove**: e.g. `20` for a delivery, `-3` for spoiled items.
3. Write a **Reason** (required), e.g. "Morning count" or "3 spoiled".
4. **Save**.

**Items held by open orders.** When a customer places an order, its items are
taken out of the sellable stock straight away and held for that order. The stock
page shows them in **Held by open orders**. When you count, those items are
still on the shelf, so the system subtracts them for you:

> Example: 10 tomatoes are sellable and an open order holds 4 more (14 on the
> shelf). You count **12** (2 went bad) and type `12`. The page now shows
> 8 sellable + 4 held. If that order is later cancelled or not paid in time, the
> 4 come back and 12 are sellable: nothing is counted twice.

**Always count before packing.** The system treats the items of every open
order (waiting for payment, confirmed, being packed, on the way) as still on the
shelf until the order is delivered, cancelled or expired. It does not know which
items you have already put in a bag. If you count after packing, your sellable
stock comes out too low. The stock page shows the held items by stage, with a
**Warning** when some belong to orders being packed or on the way: either count
before packing, or add those packed items to your count.

If your count is lower than the held items, nothing is saved: count again, or
cancel the orders whose items are really gone. Delivered orders no longer hold
anything (those items were sold).

**Unpaid orders.** A pay-now order holds its items for the payment time set in
**Store settings** (default 30 minutes). After that it expires and the items
come back automatically: the shop does it when anyone opens a product or meal
kit page, changes a basket or asks for a delivery quote. A late payment never
brings an expired order back.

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
- **Payment hold minutes** (10–120, default 30): how long an unpaid "pay now"
  order keeps its items reserved. After that the order expires and the items go
  back on sale. "Pay on delivery" orders keep their items until delivered or
  cancelled.
- **Max open orders** (1–20, default 5): how many open orders one customer may
  have at once (waiting for payment, confirmed, being prepared or out for
  delivery). A customer at the limit is asked to wait until an order is
  delivered or cancelled. This stops one account holding the stock and the
  delivery places.
- **Dispatch point** (latitude and longitude) and **fast radius km**: not shown to
  customers. A pin in a *fast* zone must be within this straight-line distance of
  the dispatch point. **Set the dispatch point before using fast zones**: without
  it, no address can be saved, quoted or ordered in a fast zone. If you move the
  dispatch point or change a zone's county, customers whose saved pin no longer
  fits are asked to edit the pin at checkout. The demo seed can fill a sample
  point (Nairobi CBD).

## Delivery zones (Admin role)

**Delivery → Delivery zones**: name, county (Nairobi, Kiambu, Kajiado,
Machakos), the areas covered (shown to customers), mode (fast or time slots),
fee, optional free-delivery amount for that zone, and for fast zones the
estimated arrival range in minutes.

## Delivery slots (Admin role edits; Staff can view)

**Delivery → Delivery slots** lists the time windows customers can book in
**slot** zones (times are Nairobi time).

1. Click **Add delivery slot**.
2. **Zone**: only slot zones are listed.
3. **Starts at** / **Ends at**: the delivery window, e.g. 09:00 to 12:00.
4. **Cutoff at**: orders for this slot close at this time (at or before the start),
   e.g. 07:00.
5. **Capacity**: the most orders this slot can take.
6. Click **Save**.

Customers only see whether a slot is available, never how many places are left.
The list shows **Orders holding a place** (orders not cancelled or expired, and
unpaid orders still within their payment hold). A slot is never deleted once it
exists: untick **Is active** to stop offering it.

## Orders (Staff and Admin)

Go to **Orders → Orders**. The list shows the newest orders first. Use the
filters on the right (**Status**, **Payment timing**, **Delivery mode**,
**Zone**, **Placed at**) or type an order reference such as `SF-7K3M9QX2` in
the search box.

Click a reference to see the order: its items, the delivery time, the address
as the customer gave it, an **Open in Google Maps** link for the rider, the
totals, and the **Status history** (who changed what, when and why). You cannot
type into an order: it is a record of what the customer bought.

**Moving an order along.** Tick one or more orders in the list, choose an
action from the **Action** menu, then click **Go**:

1. **Start preparing (confirmed orders)**: you have started picking and packing.
2. **Out for delivery (orders being prepared)**: the rider has left.
3. **Mark delivered (orders out for delivery)**: the customer has the goods.
   The items are now sold and are no longer held.

An order that is not at the right step is left as it is, and a yellow message
lists it with the reason (for example, another staff member moved it first).
Pay-now orders that are **Waiting for payment** or **Checking payment** cannot
be prepared yet: a payment checker marks the payment paid first (see
*Payments*), and the order becomes **Confirmed**.

**Cancelling.** Tick the orders, choose **Cancel… (choose a reason; stock comes
back)**, click **Go**. On the next page choose **Why** (for example *The
customer asked to cancel*), add a **Note** if useful (required for *Other*;
customers never see notes), then click **Cancel these orders**. The items go
back to the sellable stock straight away. Delivered orders cannot be cancelled.

Unpaid pay-now orders expire when their payment time ends; you do not cancel
those by hand. Their items come back when anyone uses the shop (see **Unpaid
orders** under *Change stock*); on the live server a scheduled job also runs
`manage.py expire_unpaid_orders` every minute (set up at deployment).

**Customers' addresses.** There is no admin page for customers' saved
addresses (owner decision D-098): you see the address on each order, copied as
the customer gave it, with the **Open in Google Maps** link. Customers change
their saved addresses in the shop, where the pin is checked. Every create,
change or delete of a saved address is recorded in **Audit log → Log entries**
with who and when, but not the address itself; anyone who can open the audit
log sees these entries.

## Payments (Payment checkers; owner decision D-107)

Customers who choose **Pay now** pay the shop's **Pochi la Biashara** number with
M-Pesa, then type the M-Pesa code on the website. The website **never** marks a
payment paid: a payment checker does, after finding it on the **business M-Pesa
statement**. Never trust a message or screenshot a customer shows you.

**Who:** only people in the **Payment checkers** group (owner decision P7-6).
The owner adds them: **Accounts → Users →** click the user → **Groups** → add
**Payment checkers** → **Save**. Nobody is in it at first.

**The queue.** Go to **Payments → Payments**. On the right choose **To check →
Waiting for a check**. The oldest code is at the top. A red **⚠** in **Waiting**
means a code has waited more than 30 minutes: check it now. While a code waits,
the order's items stay held; the order never ends by itself (P7-4).

**Checking one code** (tick one payment, choose an action, click **Go**). The
page shows the code, the order, the customer's name and the amount to match.
Open the business M-Pesa statement and find the code.

1. **Found, same amount, sender's name matches the customer:** choose
   **Mark paid…**, type the **Amount received** exactly as on the statement,
   tick the box that the code, the exact amount and the sender's name match, then
   **Mark paid**. If the sender's name is **different** (for example a relative
   paid), **contact the customer first**; tick the box only once they confirm.
   The order becomes **Confirmed**.
2. **Found, different amount:** choose **Found, wrong amount (refund due)…** and
   type the amount received. The money is owed back and an open order is
   cancelled (its items come back).
3. **Not found:** choose **Not found (reject)…**. The customer gets a new
   payment time to send the right code. The **third** code that is not found
   cancels the order.
4. **Rejected too early?** Choose **Reopen (rejected too early)…** and say why.
   The customer gets that try back. Reopening never brings back an expired or
   cancelled order: there the code becomes a late payment to check.

**Safety rules the system enforces** (B1 security review):

- **Never your own order.** Someone else must check a payment for an order you
  placed; the system refuses it.
- **"Another customer also sent this code."** If the page shows this red
  warning, one of the two may be using someone else's payment. Do not decide:
  tell the owner, who checks both customers and decides.
- **Wrong amount far above the total.** More than ten times the order total can
  only be recorded by the owner.
- **Paid twice.** If a reopened code is found on an order that is already paid,
  it becomes a refund due (the customer paid twice).

**Late payments.** A code sent after an order expired or was cancelled is kept
(**Late**). Check it the same way: found means **refund due** (the order stays
ended); not found means reject.

**Pay on delivery.** The rider records the customer's code at the door (Phase 7
rider screens). Check it the same way; the order stays delivered. **To check →
Delivered but unpaid** lists pay-on-delivery orders that have no code marked paid.

**Refused codes.** Go to **Payments → Refused codes**: every code the website
refused (for example "already used"), so a real payment is never lost. If you
find the money on the statement, tell the owner (it is refunded). Tick it and
choose **Mark checked against the statement**.

**Refunds (the owner, superuser only).** **To check → Refund due** lists the
money owed back. The system never sends money: the owner sends it by M-Pesa.
Before sending, **confirm the payer's number with the customer and check that
the M-Pesa name for that number matches the payment** (D-107). Then choose
**Record refund sent… (superuser)**, type that number, tick the name check,
tick that **you found the amount received for this code on the business
statement yourself** (the page shows the amount and who decided it), say how it
was sent, and save. The number is kept only on that payment and is removed
if the customer deletes their account.

**Typed on the wrong order? (superuser)** Choose **Move to another order…
(superuser)**, type the right order reference and why. A paid code cannot be
moved, and a code moves only between **one customer's own orders** (a customer
can send a code only on their own orders).

**The Pochi number (superuser only).** **Store settings → Payments: Pochi la
Biashara**: the number and the name M-Pesa shows. Use it **only for online
orders** (D-107). Without a number, Pay now shows no payment details. Every
change is in the audit log, and the payment queue shows a yellow warning for 7
days after a change; a payment made to an older number shows a red ⚠.

**Notes are kept for good.** Notes on payments and orders can never be edited or
deleted. Never write phone numbers or other personal details in them.

## Demo data (development and staging only)

Rows marked **Is demo** were made by the demo seed command: their prices,
stock, origins and fees are **samples, not real**. Filter the product list by
**Is demo** to find them. Do not use the demo command on the live shop.
