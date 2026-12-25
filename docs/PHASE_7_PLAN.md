# Phase 7 Plan: Payments, Riders, Notifications, Account Deletion

_Project Coordinator / Architect, 2026-12-25. One independent read-only design review was done; its findings are worked in. **Status: APPROVED by the owner on 2026-12-25 (D-103), with every recommendation in §11.** No code had been started when it was approved. Based on `origin/main` = `3dba83f` (PR #22 merged; CI green). _

## 1. Where the project really stands

| Checked | Found |
|---|---|
| Phase 6 | Merged in full (PR #15 to #22). Local acceptance says ready to close |
| Payments app | Empty: only the app's registration. No model, no gateway, no endpoint |
| Notifications app | SMS sending works (console, test, Africa's Talking) with a daily budget. No message log, no order messages |
| Background worker | `django-tasks-db` 0.13.0 is installed and set up. Nothing uses it yet |
| Riders | A Rider role exists. No partner, assignment, rider API or screen |
| Account deletion | One helper that replaces the phone number with a hash. Nothing calls it |
| Orders | One function changes status, the history cannot be edited, and `payment_window_open()` is ready for payments |
| Payment switch | `allow_pay_now` and `allow_pay_on_delivery` exist and work |

**Things in today's code that Phase 7 must handle:**

1. **Status name too long.** The agreed status `awaiting_verification` has 21 letters; the database fields allow 20. A small migration is needed (it widens the fields, no data is lost).
2. **Untrue message after payment.** Cancelled and expired orders tell the customer "You haven't been charged". Once people can pay, this can be false.
3. **The 5-open-orders limit.** Its count must include orders waiting for verification, or the limit can be dodged. (The delivery-slot count already covers them; a test will keep it so.)
4. **Riders cannot change an order today.** Only staff and the system may. The rider's permission must be added in the same single function.
5. **The worker does not retry failed tasks by itself.** We need our own message log to retry safely without sending twice.
6. **Deleting a customer who has orders is blocked by the database.** That is right: deletion must remove personal details, not the order. But orders must have an address and a pin today, so a migration has to allow "removed".
7. **An expired order cannot get its stock back.** The database allows each order to hold and release stock once. So "place the hold again" for a late payment would need a new, linked order.

**Records:** PROJECT_STATE was corrected with this plan (PR #20 to #22, D-102).
- The 24 December acceptance report is not in the repository; only its follow-up is.

## 2. Scope

**In:** the seven roadmap items, plus O-14 (quantities in the "not merged" basket notice), which you placed in Phase 7 in D-091.

**Out:** real money or production M-Pesa, automatic refunds, Pesapal, live SMS and its hardening PR (D-090), live rider map, hosting and real scheduling (Phase 8), real Pochi details (Phase 9).

## 3. How it will work

### 3.1 Pay now

| Step | Order status | Payment status |
|---|---|---|
| Customer places the order; stock held 30 minutes | `awaiting_payment` | none |
| Sees Pochi number, exact amount, order reference; pays on their phone; types the M-Pesa code | `awaiting_verification` | `awaiting_verification` |
| Staff find it on the real M-Pesa statement; amount matches | `confirmed` | `paid` |
| Staff cannot find it | back to `awaiting_payment` (rule in P7-3) | `rejected` |

The 30-minute clock stops when the code is submitted, as agreed in Phase 6.

### 3.2 Pay on delivery
The order is confirmed at once, as today. At the door the rider shows the payment details and records the customer's code. Staff verify it in the same queue.

The code is accepted under its own rule, because the 30-minute payment window is only for pay now. For these orders staff cannot mark "delivered" in admin without a code or a recorded reason.

### 3.3 Every payment outcome
Late codes are **recorded, never ignored, and never revive the order** (D-093).

| What happened | Order | Payment | Stock |
|---|---|---|---|
| Found, exact amount | confirmed | paid | stays held |
| Not found, tries left | awaiting payment, new 30 minutes | rejected | stays held |
| Not found, third time | staff cancel | rejected | released |
| Found, wrong amount | staff cancel | refund due (amount received) | released |
| Code sent after expiry | stays expired | late, then refund due if found | already released |
| Cancelled while being checked | cancelled | stays on the list; refund due if found | released |
| Cancelled after paid | cancelled | refund due | released |
| Pay on delivery, code recorded | delivered | awaiting verification, then paid or rejected | sold |
| Pay on delivery, not found | stays delivered | rejected; listed as "delivered but unpaid" | sold |

**Mistakes with codes:** a code stays unique for good, but staff can reopen a payment they rejected too early, or move a code that was typed on the wrong order. Both are recorded with who and why. Every "already used" refusal also appears on the staff list, so a real payment is not lost.

### 3.4 How the parts depend on each other

| Part | Needs first | Why |
|---|---|---|
| Payment | Orders (ready) | Uses the order lock and status function |
| Stock hold | Payment | Submitting a code stops the expiry clock |
| Rider screens | Payment | The rider records a code |
| Messages | Payment and rider | They announce those changes |
| Deletion | Payment, rider, messages | It must clear personal details from all of them |
| Daraja sandbox | Payment | It plugs into the same gateway |

**Lock order:** basket, address, order, **payment (new)**, stock, slot. This keeps today's no-deadlock rule.

## 4. Reuse before building

| Need | Reuse | Decision |
|---|---|---|
| Staff queue, reconciliation page | Django admin, existing actions, permissions and audit log | No new admin tool |
| Background jobs | `django-tasks-db` (BSD, already approved in ADR-0010) | Keep. It lists support for Django 5.2 and 6.0 but not 6.1, which we use, so the first task is a real worker test |
| Alternative worker | `django-ox` 1.10.0 (BSD, lists Django 6.1, has retries and schedules) | Do not switch now. Fallback only, with your approval |
| Daraja client | `django-daraja` 1.3.0 (MIT, last release 2023), `python-daraja` (2022) | Not suitable: old, and they lack our checks. Write a thin client on `httpx`, which we already use |
| Outside calls | Our `outbound_client()` with its allow-list | Add only `sandbox.safaricom.co.ke` |
| Map link for riders | The Google Maps link already in staff admin | Free, no key needed |
| Double-press safety | The order idempotency pattern | Copy the pattern |

**No new package is expected in Phase 7.** If one becomes necessary, it waits for your approval.

## 5. Risks: payment and fraud

| Risk | Control |
|---|---|
| Fake M-Pesa message or screenshot | Staff check **only** the business statement, never what the customer shows |
| Same code used twice, or on two orders | Unique in the database, including rejected codes. The refusal never says whose order used it. Staff can correct honest mistakes (§3.3) |
| Wrong amount | Staff type the amount received. It must equal the order total, or the payment cannot be marked paid |
| Invented codes used to hold stock | 5 open orders per customer, submission limits, a cap on tries, an alert for old items |
| Staff approve without evidence | Separate permission, two-step sign-in, unchangeable history of who and when |
| **Someone changes the Pochi number to their own** | Only the superuser can change it, it is audited, and staff see a warning when it changed recently |
| Two staff decide at once; decision against cancel or expiry | Order and payment locks; exactly one wins |
| Rider sees other people's orders | A rider sees only their own active deliveries; others answer 404 |
| Paid order cancelled | It becomes "refund due" automatically and stays on the list until resolved |
| Sandbox mistaken for real money | See §7 |

**Fact worth knowing:** press reports say customers cannot reverse a Pochi payment themselves ([Business Daily](https://www.businessdailyafrica.com/bd/corporate/companies/reversal-fears-drive-uptake-of-pochi-la-biashara-service--4618672)). That lowers one fraud risk but means refunds are always sent by you. Customers also pay an M-Pesa charge above KES 200 (from KES 7, up to KES 50, on the [table shown in December 2026](https://businessradar.co.ke/mpesa-bank-fees-tracker/); that table was announced as temporary). The screen should say "M-Pesa charges may apply" without a figure.

## 6. Tests that must exist

| Area | Must prove |
|---|---|
| Unique code | Same code on two orders at the same moment: one accepted. Spaces and lower case do not get around it |
| Amount | One shilling under or over cannot be marked paid |
| Repeat | Same request twice makes one payment; a changed request with the same key is refused |
| Permission | Customer, rider and staff without the permission cannot verify. Another customer's order answers 404 |
| Concurrency | On real PostgreSQL: two verifiers; verify against cancel; submit against expiry. Each with a control that fails when the lock is removed |
| Expiry | A submitted code stops expiry. A late code is kept and revives nothing |
| Stock | Held once, released once, also after reject, retry and cancel |
| History | Every decision recorded, including corrected codes; the database refuses edits |
| Outcomes | Every row of the table in §3.3 |
| Switch | Each payment option alone and both together; changing it leaves existing orders alone |
| Messages | One event sends one message, even when the worker crashes or runs twice |
| Deletion | Nothing personal remains anywhere we store it; order totals still add up |

## 7. Daraja sandbox kept apart from real payments

- Its settings, web address and callback exist **only** in development. Production settings refuse to start with it switched on.
- The address is fixed to Safaricom's sandbox. The production address is not on the allow-list, and a test proves that.
- A sandbox payment can never mark a real order paid: sandbox orders carry their own payment method, which production refuses.
- CI uses recorded answers and makes no call to Safaricom.
- A live sandbox try is done by you, with your own sandbox account. No phone prompt is sent by an unattended session.
- A developer reports that the sandbox's status query can say "failed" for a payment that succeeded ([source](https://dev.to/ronnyabuto/safaricoms-sandbox-stk-query-api-returns-failed-for-successful-payments-heres-whats-happening-dio)). When the two disagree, the payment goes to staff, never straight to paid.

## 8. Account deletion

**What happens:** the customer asks while signed in and confirms with a fresh code. There is a short time to change their mind. Then the account is closed and personal details are removed.

| Data | Action |
|---|---|
| Name, email, saved addresses, basket, sign-in sessions | Deleted |
| Phone number | Replaced by a one-way hash (already built) |
| Address and map pin copied on orders | Street, landmark, label and exact pin removed; area kept |
| Staff notes on orders | The history cannot be edited, so staff are told, and the form says, not to write personal details there |
| Payer phone, message log | Number removed |
| Orders, amounts, M-Pesa codes, status history | Kept, no longer linked to a person's details |
| Audit | Records who, when and which account id. Never the removed details (closes KI-046) |

**Safety rules:** checked when asked and **again at the final step**, because the customer may order in between. Refused while an order is open, a payment is unverified or a refund is due. Staff and rider accounts cannot use it. It runs as one step that can be repeated safely. It cannot be undone, so it is tested on made-up data only.

**Law (not legal advice):**
- Kenya's data protection regulations require a **response to an erasure request within 14 days** ([Regulation 12](https://new.kenyalaw.org/akn/ke/act/ln/2021/263/eng@2022-12-31)). Our older design said 30 days, so it must change.
- PwC's summary of the Tax Procedures Act says a taxpayer should keep records for [five years](https://taxsummaries.pwc.com/Kenya/Corporate/Tax-administration). Our design proposes seven. An accountant should confirm before go-live.

## 9. Workstreams and PR sequence

Four chats only. Specialist reviewers run inside them and are read-only.

| Chat | Owns | Never does |
|---|---|---|
| **Coordinator** (this chat) | Plan, contract approval, decisions, PROJECT_STATE, integration review | Feature code, merging |
| **Backend** | PRs K1, K2 and B1 to B5, one at a time | Frontend files |
| **Frontend** | PRs F0 to F2 | Backend files, inventing an API |
| **QA** | Independent tests and reviews | Fixing what it finds |

| Order | PR | Contents | Waits for |
|---|---|---|---|
| 1 | **P0** documents | Approved plan, prompts, corrected records | Done with this document |
| 2 | **F0** page sizes | D-102: sign-in and checkout to 170 kB, map on a tap; KI-049; small leftovers | P0 |
| 2 | **K1** payment contract | Contract v0.5.0: payments and O-14. Small PR, no payment logic | P0 |
| 3 | **B1** payments | O-14, payment records, Pochi gateway, code submission, staff verification queue, late payments, refund-due list | K1 agreed |
| 3 | **F1** payment screen | Pay page, status messages, corrected "not charged" wording | F0, K1 agreed |
| 3 | **B2** messages and jobs | Worker, message log, order messages, daily reconciliation, repeatable job commands | B1 |
| 4 | **K2** rider and deletion contract | Contract v0.6.0. Small PR | P7-8, P7-10, P7-11 answered |
| 5 | **B3** riders | Partner, assignment, rider API, code at the door | B1, K2 agreed |
| 6 | **B4** account deletion | §8 | B2, B3 |
| 6 | **F2** rider and account pages | Rider screens with map link, deletion request page | F1, K2 agreed |
| 7 | **B5** Daraja sandbox | §7. Not needed for the exit requirements | B1 |
| 8 | **Final** | QA report, integration review, fixes, completion report | All |

F0 and the backend work can run together only in separate copies of the project. In one shared folder they go one after the other.

**Why this split:** B1 is the money path and gets its own review. Riders, messages and deletion each touch different data. Reconciliation sits with the daily jobs because both read the same payment records.

### Contract gate
1. Backend writes each contract as its own small PR before building: **v0.5.0** for payments and O-14, later **v0.6.0** for riders and deletion. The payment work does not wait for rider or deletion decisions.
2. Frontend checks that each screen can be built from it. A security reviewer checks what it exposes.
3. The Coordinator records it as agreed. **The matching backend and frontend work starts only then.** If K1 is not merged yet, F1 starts from F0 and merges in the agreed K1 commit.
4. Any later change needs a new version and both sides' agreement.

### B1 milestones
1. O-14, payment records, database rules, status changes.
2. Code submission, repeat safety, expiry rules.
3. Staff queue: verify, reject, correct a code, late payments, refund due.
4. Concurrency tests on PostgreSQL, independent reviews, PR.

## 10. Specialist reviewers

| Question | Reviewer (if available in the session) | When |
|---|---|---|
| Can someone get goods without paying, or read another's payment? | `code-modernization:security-auditor` | B1, B3, B4, B5 |
| Do money, order and stock always agree? | `feature-dev:code-reviewer`, given only that question | B1, B2 |
| Races, locks, double processing | `general-purpose` with a concurrency brief | B1, B2 |
| Does the contract match the code and the screens? | `engineering:code-review` skill | Contract gate, F1, F2 |
| Is it clear and usable on a phone, by keyboard and screen reader? | `design:accessibility-review` and `design:ux-copy` skills | F0, F1, F2 |
| Page size | `vercel:performance-optimizer` | F0, F1 |
| Is the design more complex than needed? | `code-modernization:architecture-critic` | Contract gate |

## 11. Decision register

### 11.1 Already approved: recorded here, not reopened

**D-102, JavaScript size.** The follow-up report §14 records your decision of 25 December: **Option C with map on a tap**. The three options are shown because the brief asks for them.

| Page | Measured | Over 170 |
|---|---|---|
| `/sign-in` | 203.0 kB | 33.0 |
| `/checkout`, saved address | 173.7 kB | 3.7 |
| `/checkout`, new address | 189.3 kB | 19.3 |
| Other measured pages | 164.7 to 169.8 kB | 0 |

| Option | For | Against |
|---|---|---|
| A. Strict 170 before payment work | Fastest pages, simplest rule | Payment work cannot merge until everything is reduced |
| B. Temporary limits on all three pages, with an expiry | Payment work starts at once | Sign-in stays heavy; three exceptions to chase |
| **C. Hybrid (your choice, and my recommendation)** | Only the map page gets a temporary limit (190 kB). It ends when the tap ships, or before payment merges into checkout | One exception to watch |

Also settled: ADR-0012 (Pochi with staff checks), D-093 (late payments never revive orders), D-082 (deletion in Phase 7), D-090 (live-SMS hardening separate), O-14.

**All of §11.2 and §11.3 was approved as recommended on 2026-12-25 (D-103).** The "Recommendation" column is the decision.

### 11.2 General decisions

| ID | Question | Options | Recommendation |
|---|---|---|---|
| **P7-1** | Approve this scope and PR order? | Yes / change | **Yes** |
| **P7-2** (KI-038) | Pay now while payment is not built | Off now, on again when B1 and F1 are merged / keep on | **Off now.** Admin → Store settings → untick "Allow pay now" → Save. **Done by the owner on 2026-12-25 (his report)** |
| **P7-3** | A code staff cannot find | New 30 minutes to correct it, at most 3 codes per order, then staff cancel / cancel at once | **New 30 minutes, 3 codes.** Typing mistakes are common |
| **P7-4** | How long may an order wait for staff? | No automatic end, alert after 30 minutes / cancel automatically | **No automatic end.** Cancelling could drop an order that was really paid |
| **P7-5** | Money received for an order that cannot go ahead (late, wrong amount, cancelled) | A. "Refund due": you send the money by phone and record it; the customer orders again / B. Also let staff turn a late payment into a new linked order | **A for launch.** Simpler and safer. Phase 6 left both open; B needs a new kind of order and can come later. The system never moves money |
| **P7-6** | Who may verify payments? | Named people with a separate permission / all staff | **Named people.** Only the superuser may change the Pochi number, close a refund, or move a code to another order |
| **P7-7** | Unattended work: may the Coordinator approve the contract when it only carries out this approved plan, and may a branch build on an earlier branch still waiting for your merge? (Your instructions say branches start from the latest `main`, so this needs your clear yes.) | Yes / no, wait for me | **Yes.** Otherwise work stops at the first PR. Such PRs stay drafts until the earlier one is merged |

### 11.3 Decisions for each part

| ID | Question | Recommendation | Blocks |
|---|---|---|---|
| **P7-8** | Pay on delivery: may the rider finish before staff verify? | **Yes, once a code is recorded.** The risk is a fake message at the door; the unpaid order stays on the staff list. Stricter choice: wait for staff on every order, which keeps riders at the door | B3 |
| **P7-9** | Which messages go to customers? | Four: order confirmed, payment problem, on the way, cancelled. Each SMS costs money. **Real SMS stays off** | B2 |
| **P7-10** | What may a rider see? | Name, phone, address, pin, items and amount, only while the delivery is active | B3 |
| **P7-11** | Time to change your mind about deletion | **7 days**, all finished by day 14 | B4 |
| **P7-12** | How long to keep orders without personal details | **7 years**, until an accountant confirms | B4 |
| **P7-13** | Build the Daraja sandbox in Phase 7? | **Yes, last.** It can be dropped without affecting the exit requirements | B5 |

### 11.4 Only you can provide (still open)

| Item | Needed by |
|---|---|
| How staff check a Pochi payment: business phone messages, M-Pesa app or statement | B1 milestone 3 |
| Real Pochi number and name | Phase 9. A clear placeholder is used until then. **Do not send it in chat** |
| Delivery partner | Go-live. A demo partner is used |
| Safaricom sandbox account | A live sandbox try only |
| The 24 December acceptance report | P0, so the record is complete |

## 12. Acceptance and exit

**Exit requirements (roadmap):**
1. A full purchase with Pochi, verified by staff, through the real screens and backend.
2. Pay now and pay on delivery both tested from order to delivered.
3. The payment switch tested in all three settings.

**Also required to close:**
- every test in §6 passes on PostgreSQL;
- no order can become paid without a staff decision;
- the race for the last item still passes;
- every page at or under 170 kB, with no exception left;
- no open Critical or High finding;
- a staff guide for verifying payments, late payments and refunds;
- Real-stack CI runs both payment journeys under production settings;
- your own local acceptance test, with made-up codes and no real money.

## 13. Other risks and deferred work

| Risk | Handling |
|---|---|
| Staff checks take time as orders grow (KI-004) | Queue with oldest first; Pesapal or a Till later |
| The worker may behave differently on Windows | Checked in B2; a one-off "process everything" command is the fallback |
| Demo delivery slots end 30 December 2026 | Re-seed before local tests |
| Checkout and pay pages grow again | CI limit on every page, including the new ones |

**Deferred:** live-SMS hardening (before live SMS), scheduling on a real host (Phase 8), Pillow review (due **2027-01-15**, KI-047), real Maps key with billing (go-live), privacy policy and ODPC registration (go-live), refunds for items refused at the door beyond "refund due" (later).

## 14. While you are away

| Can go on without you | Waits for you |
|---|---|
| Building, tests, reviews, pushing branches, opening PRs | Merging anything |
| Draft PRs built on earlier branches (P7-7) | New packages, scope or contract-meaning changes |
| Small, approved, reversible clicks on your local site through Chrome | Passwords, codes, keys, permissions |
| | Real money, real messages, real keys, deployment |

All decisions in §11 are answered, so the sessions can go through every PR and you merge them in order when you return.

## 15. Chat prompts

One paste-ready prompt per chat, in `docs/phase-7-prompts/`. Each holds the start condition, the shared rules, your Unattended Execution Instructions in full (with your 25 December addition about small tasks in Chrome), the chat's own milestones, and the report format.

**Start order:** Coordinator (running), then Backend with K1. Frontend starts F0 at the same time only if it has its own copy of the project; in one shared folder it starts when Backend has pushed K1. QA starts when contract v0.5.0 is agreed.
