# Africa's Talking SMS (Phase 5, B-3)

SokoFresh sends sign-in codes by SMS through Africa's Talking (ADR-0011 item 11,
D-065). The backend calls the Africa's Talking HTTP API directly with `httpx`
(no SDK), through `outbound_client()` (HTTPS only, host allow-list, timeouts,
no redirects).

Code: `backend/apps/notifications/sms.py` (`AfricasTalkingSmsBackend`).
Owner check: `uv run python manage.py send_test_sms <number>`.

## How it works

| Item | Value |
| --- | --- |
| Endpoint | `POST /version1/messaging` (form fields `username`, `to`, `message`, optional `from`) |
| Sandbox host | `https://api.sandbox.africastalking.com` (no real SMS; messages appear in the online simulator) |
| Live host | `https://api.africastalking.com` |
| Authentication | `apiKey` request header |
| Accepted | recipient `statusCode` 100 (Processed), 101 (Sent) or 102 (Queued) |
| Timeout | `AFRICASTALKING_TIMEOUT_SECONDS` (default 10) |
| Retry | once, only if the connection could not be opened (nothing was sent). Never after a timeout or an answer: the SMS may already be on its way. |

Before any message is sent, the **daily SMS budget** (`SMS_DAILY_BUDGET`, per
calendar day in Nairobi time) is checked and spent atomically. A failed send
still counts (it may have cost money). When the budget is used up, code
requests answer `503 sms_unavailable` and a warning is logged once.

Logs never contain the message (it may hold a code), the full phone number
(always masked, e.g. `+2547*****678`) or the API key.

## Settings

All are environment variables; see `backend/.env.example`.

| Variable | Meaning |
| --- | --- |
| `SMS_BACKEND` | `apps.notifications.sms.AfricasTalkingSmsBackend` to use Africa's Talking |
| `AFRICASTALKING_USERNAME` | `sandbox` in the sandbox; your app username when live |
| `AFRICASTALKING_API_KEY` | secret: set only in your shell or on the host, never in a file |
| `AFRICASTALKING_SANDBOX` | `true` (default) or `false` |
| `AFRICASTALKING_SENDER_ID` | optional approved sender ID; live only |
| `SMS_DAILY_BUDGET` | most SMS per day (default 500; owner to confirm) |

Production (`config/settings/prod.py`) refuses to start with Africa's Talking
configured in sandbox mode or without a username and key, and refuses
Cloudflare's Turnstile test keys. No live SMS is switched on by this phase.

## Owner: test the sandbox on your own computer

You do this yourself; Claude never sees or handles the key. Automated tests
never call Africa's Talking (they use `respx` stubs).

> The dashboard labels below were correct when written; if a label differs,
> look for the nearest match (Africa's Talking changes its dashboard now and then).

1. **Get a sandbox key.** Sign in at <https://account.africastalking.com>, open
   **Sandbox** (top bar: *Go To Sandbox App*), then **Settings → API Key**.
   Enter your password and click **Generate**. Copy the key.
2. **Open the simulator** so you can see the message arrive: in the sandbox,
   click **Launch Simulator**, enter the phone number you will test with
   (e.g. `0712345678` in international form `+254712345678`) and click
   **Launch**.
3. **Open a terminal** in `backend/` and set the variables **for this terminal
   only** (they disappear when you close it; nothing is written to a file).

   macOS / Linux / WSL:

   ```bash
   export SMS_BACKEND=apps.notifications.sms.AfricasTalkingSmsBackend
   export AFRICASTALKING_USERNAME=sandbox
   export AFRICASTALKING_SANDBOX=true
   read -s AFRICASTALKING_API_KEY && export AFRICASTALKING_API_KEY
   ```

   After the `read -s` line, paste the key and press **Enter** (nothing is
   shown, and it is not kept in your shell history).

   Windows PowerShell:

   ```powershell
   $env:SMS_BACKEND = "apps.notifications.sms.AfricasTalkingSmsBackend"
   $env:AFRICASTALKING_USERNAME = "sandbox"
   $env:AFRICASTALKING_SANDBOX = "true"
   $env:AFRICASTALKING_API_KEY = Read-Host "Paste key"
   ```

4. **Send the test message:**

   ```bash
   uv run python manage.py send_test_sms 0712345678
   ```

   Expected output:

   ```text
   Mode: SANDBOX (no real SMS; see the simulator)
   To:   +2547*****678
   Accepted by Africa's Talking.
   ```

   The simulator shows "SokoFresh test message. No action needed."
5. **Try a real sign-in (optional).** With the same terminal, run the backend
   (`uv run python manage.py runserver`) and the storefront, sign in with the
   simulator's number, and read the code in the simulator.
6. **Close the terminal** when done, so the key is gone.

If it fails, the command prints a safe reason, for example
"Africa's Talking refused the credentials." (wrong key or username) or
"Africa's Talking did not answer in time.".

The command refuses to run unless `SMS_BACKEND` is Africa's Talking, and
refuses live (paid) mode unless you add `--live`.
