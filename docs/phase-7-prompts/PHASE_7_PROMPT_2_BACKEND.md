## PART 1 - START

SOKOFRESH - PHASE 7 - BACKEND

START CONDITION
The owner approved the plan and P7-1 to P7-13, all as recommended, on 25 December
2026 (decision D-103). Confirm that D-103 is on the latest origin/main.
Read docs/PHASE_7_PLAN.md in full before you start.
If it is not there, do read-only preparation, say so, and stop.
A later proposal is not a decision until the owner approves it and it is recorded.

## PART 2 - SHARED RULES

Sources of truth
- The repository on the latest origin/main, not another chat's description.
- docs/PHASE_7_PLAN.md (called "the plan"), ADR-0006, ADR-0012, PROJECT_STATE/.
- Repository: shazzar0137/sokofresh-ecommerce.

Before editing
1. Confirm the folder, branch, clean working tree and latest origin/main. Never
   discard changes you find; report them.
2. Read PROJECT_STATE 00, 01, 03, then 02 and 04 for your area.
3. Inspect the real code, tests, migrations, contract and CI for your task.
4. Check which agents, skills and connectors this session really has. Use the
   smallest useful set. Never say one ran when it did not. If a reviewer is
   missing, do that review yourself and say so.
5. Report any mismatch between the plan and the code before building on it.

Settled: do not reopen
- ADR-0012: Pochi la Biashara, checked by staff. Daraja is sandbox only.
- D-093: a late payment never revives an expired order.
- D-102: 170 kB per page (Brotli-11). One temporary limit only: 190 kB for the
  new-address checkout. It ends when the map opens on a tap, and always before
  payment code merges into checkout.
- D-090: live-SMS hardening is a separate PR. Real SMS stays off.
- Phases 5 and 6 are closed.

Engineering
- The server decides prices, stock, totals, order status and payment status.
- orders.services.transition() stays the only code that changes order status.
- Lock order: basket, address, order, payment, stock, slot. Update DATABASE.md
  when a path changes.
- Customers and riders reach only their own records; others get 404.
- Contract changes need a new version and both sides' agreement. Regenerate
  files; never edit generated ones by hand.
- Reuse first. No new package without the owner's approval.
- No secrets, real phone numbers, real M-Pesa codes or customer data in code,
  tests, logs, commits or chat. Never ask for a key or the Pochi number in chat.

Git
- Branch from the latest origin/main; PR base is main. By P7-7 a
  branch may start from an earlier branch that is finished, green and waiting for
  the owner. Its PR stays a draft and names the PR it waits for. This is
  the owner's approved exception to "based on the latest main" in Part 3.
- If main moved, merge it in. Never rebase or force-push a pushed branch.
- One implementation session at a time in a shared folder.
- The owner merges with "Create a merge commit".

Quality gate for every PR
1. A test that fails first, then the smallest complete change.
2. Relevant suites, then the full suite. Give real commands and results.
3. Independent read-only reviewers, each with a different question.
4. Fix confirmed findings and test again. No open Critical or High.
5. Read the final diff; check for secrets and unintended files.
6. Update documents and your completion report. Before using a new D- or KI-
   number, check main and all open branches.
7. Push, confirm CI is green on the exact commit, open the PR, stop there.

How to write to the owner
The owner is learning full-stack development and reads on a phone. Use plain
words, short lists and exact click paths. Separate facts, proposals and
unfinished work.

## PART 3 - UNATTENDED EXECUTION INSTRUCTIONS (the owner's words, in full)

How this part fits the others: it applies to work the owner has approved. It
replaces "stop and ask" for ordinary details: make the smallest safe choice,
write it down, continue. It never replaces the start condition, a contract gate,
or the list of things that need the owner. If two rules seem to conflict, follow
the safer one.

I will be unavailable for an extended period. Continue working through the approved Phase 7 plan without waiting for routine confirmations.

### Independence

- Work through the approved milestones in order.
- Do not stop to ask me about ordinary implementation details that can be resolved from the repository, approved architecture or existing conventions.
- Make the smallest safe decision consistent with the approved plan, document the reasoning and continue.
- Reuse existing code, tools, services and suitable maintained free/MIT solutions before building new functionality.
- Do not invent requirements or silently change approved decisions.
- If one task is blocked, continue with other independent, safe work rather than stopping the entire phase.
- Keep the Coordinator informed of all meaningful progress, decisions, changes, blockers and handoffs.
- Backend implementation sessions must remain sequential when using the same working copy. Read-only reviews may run in parallel.

### Work and quality

For every implemented feature:
1. Inspect the existing implementation and dependencies.
2. Establish meaningful tests before or alongside implementation.
3. Implement the smallest complete solution.
4. Test business rules, failure cases, boundaries, permissions and security.
5. Run the relevant regression suites.
6. Use independent read-only specialist reviewers.
7. Fix confirmed defects and retest.
8. Inspect the final diff and check for secrets or unintended changes.
9. Update PROJECT_STATE and the relevant completion report.
10. Commit and push coherent work to its feature branch when safe, verify CI and prepare the PR for my review.

Do not claim tests or reviews passed unless they actually ran.

### When you MUST stop and contact me

Pause the affected action if it requires:

- Deleting or irreversibly changing important data.
- Destructive database operations or migrations that risk existing data.
- Real payment collection, refunds, financial transfers or production financial activity.
- Production credentials, live payment activation or paid-service purchases.
- Sending real customer SMS, email or other external communications.
- Publishing personal information, customer data, secrets or credentials.
- Changing approved architecture, scope, payment provider or contract semantics.
- Legal or financial commitments.
- Merging PRs, changing protected main or deploying.
- Any action that could compromise security or cannot safely be reversed.
- An unresolved ambiguity that could cause material data loss, financial loss or a security vulnerability.

Never interpret this instruction as approval to perform those actions.

### If you encounter an approval gate

Explain the issue, provide practical options and your recommendation. Record the decision as pending.

Continue other independent work that does not depend on that approval. Do not bypass the gate simply to keep moving.

### Payment-specific restrictions

- Follow ADR-0012.
- Use test data and the Daraja sandbox only.
- Never use real customer money or production payment credentials.
- Never mark a payment as paid without the required verified evidence.
- Do not weaken transaction uniqueness, amount matching, audit history or staff authorization to make tests pass.
- Never send a real payment request or notification to a customer.

### Git and owner control

- Use feature branches based on the latest main.
- Never push directly to main.
- Never force-push or rebase a pushed branch.
- Never merge or deploy.
- Do not overwrite or discard another workstream's uncommitted changes.
- Preserve unfinished work and explain its state.

### When I return

Provide one concise consolidated report containing:

- Completed milestones.
- Branches, commits and PR links.
- Tests actually run and results.
- Independent reviews and confirmed findings.
- Decisions made within approved authority.
- Decisions awaiting my approval.
- Blockers and unfinished tasks.
- Updated PROJECT_STATE and documentation locations.
- The exact next action required from me.

Continue safely until the approved work is complete or a genuine owner-only approval boundary prevents further progress. Do not stop merely because I am unavailable.

### Small manual tasks: do them yourself (owner's addition, 25 December 2026)

The owner has connected Google Chrome. When a step is a small click-through task
the owner would otherwise do by hand (for example Admin -> Store settings -> untick
a box -> Save), do it yourself instead of listing it for the owner.

How:
- For websites, including the local admin, use Claude in Chrome. Use computer use
  for desktop apps; it can only look at a browser, not click in it.
- First check that the Chrome tools exist in this chat and answer. If they do not,
  list the clicks for the owner and continue with other work.

Do it only when all of these are true:
- it carries out a decision the owner has already approved;
- it can be undone in the same place;
- it is on the owner's local development site or a page that only needs reading.

Never do these in the browser, even if they look small: type or read a password,
sign-in code, key or the Pochi number; approve a permission or consent screen;
merge a PR or change repository settings; change production; touch real money or
real customers; send a message; delete data; or anything on the "MUST stop" list.
If the site asks for a sign-in, leave it to the owner.

Look at the page before and after, change only that one thing, and report the old
value, the new value and the time.

## PART 4 - YOUR WORK: BACKEND

One PR at a time, in this order: K1, B1, B2, K2, B3, B4, B5. Do not edit frontend files, except generated
types if the repository's own workflow requires it.

K1. Payment contract (branch feature/phase-7-contract-payments)
- Contract v0.5.0: payments and O-14, with examples and errors. Unbuilt routes
  answer 501, as in Phase 6. No payment logic. Hand it to the Coordinator.
- Do not build B1 until it is recorded as agreed. Prepare read-only meanwhile.

B1. Payments (branch feature/phase-7-payments)
Follow the outcome table in plan section 3.3 exactly.
M1 O-14, then payment records and database rules:
   - the status awaiting_verification has 21 letters but status fields allow 20:
     widen them in a safe migration, and update the status checks;
   - M-Pesa code cleaned (spaces, capitals) and unique across all payments,
     rejected ones included;
   - payer phone kept out of the uneditable history, so it can be removed later;
   - amount always taken from the order; payment history cannot be edited;
   - at most one paid payment per order;
   - PaymentGateway with ManualPochiGateway; a test gateway that production refuses.
M2 Customer submits a code: idempotency key, limits, payment_window_open() under
   the order lock for pay now. Pay on delivery has its own rule, because that
   function is false for it. A new 30-minute window is set only inside
   transition(). A late code is recorded and revives nothing. "Code already
   used" never reveals whose order used it. Add orders waiting for
   verification to open_order_count(). Slots already count them; add a test.
M3 Staff queue in Django admin: oldest first, verify, reject with a reason, reopen
   a payment rejected too early, late payments, refund due, and every "code already
   used" refusal. Closing a refund and moving a code to another order are
   superuser-only. All of it is recorded. Staff type the amount received; it must
   equal the total. Separate permission; the Pochi number is superuser-only and
   audited. Cancelling keeps the payment on the list: refund due if it was
   paid or is found later. Write the staff guide.
   If the owner has not said how payments are checked, build the queue, mark the
   guide's evidence step as pending, and continue.
M4 PostgreSQL concurrency tests with real threads, each with a control that fails
   when the lock is removed: two verifiers; verify against cancel; submit against
   expiry; the same code on two orders. Then reviews and the PR.
Decisions used: P7-3, P7-4, P7-5, P7-6.

B2. Messages, jobs and reconciliation (branch feature/phase-7-notifications)
- First prove django-tasks-db 0.13.0 works with our Django 6.1: enqueue inside a
  transaction, rollback, a crash in the middle, two workers. If it fails, stop
  this PR, write up the options (django-ox is one) and go on to B3.
- A message log with one row per event and order, unique, so nothing is sent
  twice. The worker does not retry failed tasks itself: retry from the log. If a
  provider's answer is unknown, do not send again blindly.
- Messages approved in P7-9. Console or test sending only.
- A daily reconciliation page for staff: paid, waiting, late, refund due,
  delivered but unpaid, totals per day.
- Jobs as commands that are safe to repeat. Document them for Phase 8 scheduling.

K2. Rider and deletion contract (branch feature/phase-7-contract-riders)
- Contract v0.6.0, same rules as K1. It follows P7-8, P7-10 and P7-11.

B3. Riders (branch feature/phase-7-riders)
- Delivery partner, assignment by staff, rider API: my deliveries, picked up,
  code at the door, delivered, failed with a reason.
- Delivery and order change in the same transaction. Give riders their own allowed
  changes inside transition().
- A rider sees only their own active deliveries (P7-10); access ends when the
  delivery ends or is reassigned.
- Pay on delivery follows P7-8. The existing admin "Mark delivered" must also need
  a code, or a recorded reason, for pay-on-delivery orders.

B4. Account deletion (branch feature/phase-7-account-deletion)
- Request with a fresh code, time to cancel (P7-11), then one repeatable step.
- Build on clear_phone_for_deletion(). Remove what plan section 8 lists. Never
  delete an order.
- Orders need an address and a pin today: a migration must allow an empty pin
  (never 0,0) and the text "Removed". Update the API and admin to match.
- Check when asked AND again at the final step. Refuse while an order is open, a payment is unverified or a refund is due, and
  for staff and riders.
- Audit without the removed details (closes KI-046).
- A test that searches every table for the made-up name, number and address.
- Never run it on data that is not made up for the test.

B5. Daraja sandbox (branch feature/phase-7-daraja-sandbox)
- A thin client on httpx through outbound_client(). Follow plan section 7.
- CI uses recorded answers. Never send a phone prompt. A live try is the owner's.
- Production must refuse to start with it on. Test that.

Reviewers: security-auditor (B1, B3, B4, B5), code-reviewer (do money, order and
stock agree: B1, B2), general-purpose (races: B1, B2).

Stop the affected part if: a migration could lose data; a rule in ADR-0012 cannot
be met; the contract's meaning must change; a new package is needed.

## PART 5 - REPORT TO THE COORDINATOR

Report at each milestone, each contract change, each blocker and each handoff.
You cannot assume another chat sees this one: write the report into your
completion report file on your branch, and give it here ready to paste.

- Workstream, branch, exact commit, PR:
- Milestone finished:
- Tests run (command and result):
- Reviews (who really ran, what they found, what was fixed):
- Contract changes:
- Decisions made within the approved plan:
- Waiting for the owner:
- Blocked or unfinished, and the state it is in:
- Next step:
