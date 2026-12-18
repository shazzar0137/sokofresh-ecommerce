#!/usr/bin/env python3
# ruff: noqa: T201, S310, S603, S607 - a CI script: it prints its checks, opens only
# the local storefront URL and runs only this repository's manage.py.
"""Race for the last item over real HTTP (Phase 6 plan §5.3, second check).

Real-stack CI only: the real Next.js server (`next start`) in front of Django
with **production settings**. Ten customers sign in through the real code flow
(the CI-only simulated SMS file), each puts the same product in the basket,
saves an address and gets a quote. The product's stock is then set to 1, and
all ten press "Place order" at the same moment (one thread and one connection
each). Exactly one order must be placed; the other nine must get
409 `out_of_stock`; stock must end at 0 with one reservation movement and a
stock history that adds up.

Standard library only. Nothing is printed that could be a secret: sign-in codes
are read from the simulated SMS file and never shown; phone numbers are test
numbers and are not printed either.

Environment (set by .github/workflows/real-stack-ci.yml):
  STOREFRONT_URL, SITE_ORIGIN, SMS_CI_OUTBOX_FILE, and the Django settings the
  backend uses (for the two `manage.py shell` calls, run with development
  settings against the same throw-away CI database, as the demo seed is).
"""

from __future__ import annotations

import http.cookiejar
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

STOREFRONT = os.environ["STOREFRONT_URL"].rstrip("/")
SITE_ORIGIN = os.environ["SITE_ORIGIN"].rstrip("/")
OUTBOX = Path(os.environ["SMS_CI_OUTBOX_FILE"])
BACKEND_DIR = Path(__file__).resolve().parents[2] / "backend"
CUSTOMERS = 10
# Test numbers in the range the smoke script already uses (never real customers).
PHONES = [f"+2547990008{n:02d}" for n in range(CUSTOMERS)]
PIN = {"latitude": "-1.292100", "longitude": "36.787600"}  # Kilimani, Nairobi county
TIMEOUT = 30
FAILURES: list[str] = []


def check(label: str, ok: bool) -> None:
    print(("PASS  " if ok else "FAIL  ") + label)
    if not ok:
        FAILURES.append(label)


class LocalEdgePolicy(http.cookiejar.DefaultCookiePolicy):
    """Production marks cookies Secure. In CI the TLS edge is simulated with
    X-Forwarded-Proto over plain HTTP to 127.0.0.1, so Secure cookies are sent to
    that local storefront only (as curl does for the smoke script)."""

    def return_ok_secure(self, cookie, request):
        return request.host.split(":")[0] in {"127.0.0.1", "localhost"} or super().return_ok_secure(
            cookie, request
        )


class Shopper:
    def __init__(self, phone: str) -> None:
        self.phone = phone
        self.jar = http.cookiejar.CookieJar(policy=LocalEdgePolicy())
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def _token(self) -> str:
        return next((c.value for c in self.jar if c.name == "csrftoken"), "")

    def call(self, method: str, path: str, body=None, headers=None) -> tuple[int, dict]:
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(f"{STOREFRONT}{path}", data=data, method=method)
        request.add_header("X-Forwarded-Proto", "https")  # the edge terminates TLS
        request.add_header("Origin", SITE_ORIGIN)
        request.add_header("Referer", f"{SITE_ORIGIN}/checkout")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        if method != "GET":
            request.add_header("X-CSRFToken", self._token())
        for name, value in (headers or {}).items():
            request.add_header(name, value)
        try:
            with self.opener.open(request, timeout=TIMEOUT) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else {}
        except urllib.error.HTTPError as error:
            raw = error.read()
            try:
                return error.code, json.loads(raw) if raw else {}
            except ValueError:
                return error.code, {}

    def sign_in(self) -> bool:
        self.call("GET", "/_allauth/browser/v1/config")  # CSRF cookie
        before = OUTBOX.read_text().count("\n") if OUTBOX.exists() else 0
        status, _ = self.call(
            "POST",
            "/_allauth/browser/v1/auth/code/request",
            {"phone": self.phone},
            {"X-Turnstile-Token": "XXXX.DUMMY.TOKEN.XXXX"},  # Cloudflare's CI test key
        )
        if status != 401:
            return False
        new_lines = OUTBOX.read_text().splitlines()[before:]
        codes = re.findall(r"code is (\d{6})", "\n".join(new_lines))
        if not codes:
            return False
        status, body = self.call(
            "POST", "/_allauth/browser/v1/auth/code/confirm", {"code": codes[-1]}
        )
        return status == 200 and body.get("meta", {}).get("is_authenticated") is True


def shell(code: str) -> str:
    """Run Python in Django (development settings, same throw-away CI database)."""
    env = {**os.environ, "DJANGO_SETTINGS_MODULE": "config.settings.dev"}
    result = subprocess.run(
        ["uv", "run", "python", "manage.py", "shell", "-c", code],
        cwd=BACKEND_DIR,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    return result.stdout.strip().splitlines()[-1]


def main() -> int:
    probe = Shopper("+254799000899")
    status, zones = probe.call("GET", "/api/v1/delivery-zones")
    # Any Nairobi zone: the pin below is in Nairobi county. Fast zones need no
    # slot; slot zones use the first available slot from the quote.
    zone = next((z for z in zones if z["county"] == "nairobi"), None) if status == 200 else None
    check("a Nairobi delivery zone is offered", zone is not None)
    status, page = probe.call("GET", "/api/v1/products?ordering=price&page_size=1")
    product = page["results"][0]["slug"] if status == 200 and page.get("results") else None
    check("a product to race for", product is not None)
    if FAILURES:
        return 1
    shell(
        "from apps.catalogue.models import Product; from apps.inventory import services as s;"
        f"p=Product.objects.get(slug={product!r}); s.ensure_stock_level(p); s.set_stock(p, 50);"
        "print('ok')"
    )

    shoppers = [Shopper(phone) for phone in PHONES]
    ready = []
    for shopper in shoppers:
        if not shopper.sign_in():
            continue
        status, _ = shopper.call(
            "POST", "/api/v1/basket/lines", {"product": product, "quantity": 1}
        )
        status_a, address = shopper.call(
            "POST",
            "/api/v1/addresses",
            {
                "label": "Home",
                "address_text": "Argwings Kodhek Road, Kilimani",
                "zone": zone["slug"],
                **PIN,
                "pin_confirmed": True,
            },
        )
        if status not in (200, 201) or status_a != 201:
            continue
        status, quote = shopper.call("POST", "/api/v1/delivery/quote", {"address": address["id"]})
        slot = next((s for s in quote.get("slots", []) if s["is_available"]), None)
        if status != 200 or (quote["mode"] == "slots" and slot is None):
            continue
        shopper.body = {
            "address": address["id"],
            "payment_timing": "pay_now",
            "slot": slot["id"] if slot else None,
            "expected_total_kes": quote["total_kes"],
        }
        ready.append(shopper)
    check(
        f"{CUSTOMERS} customers signed in with a basket, an address and a quote",
        len(ready) == CUSTOMERS,
    )
    if FAILURES:
        return 1

    # The last unit: stock 1 (a real movement), then everyone presses at once.
    shell(
        "from apps.catalogue.models import Product; from apps.inventory import services as s;"
        f"s.set_stock(Product.objects.get(slug={product!r}), 1); print('ok')"
    )
    barrier = threading.Barrier(CUSTOMERS)
    results: list = [None] * CUSTOMERS
    spans: list = [None] * CUSTOMERS  # (sent, answered) per request

    def press(index: int, shopper: Shopper) -> None:
        try:
            barrier.wait(timeout=TIMEOUT)
            sent = time.monotonic()
            results[index] = shopper.call(
                "POST", "/api/v1/orders", shopper.body, {"Idempotency-Key": str(uuid.uuid4())}
            )
            spans[index] = (sent, time.monotonic())
        except Exception as error:  # noqa: BLE001 - reported as a failure below
            results[index] = (0, {"error": type(error).__name__})

    started = time.monotonic()
    threads = [threading.Thread(target=press, args=(i, s)) for i, s in enumerate(ready)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=TIMEOUT * 2)
    elapsed = time.monotonic() - started
    answers = [(status, body.get("code")) for status, body in results]
    print(
        f"INFO  {CUSTOMERS} parallel orders answered in {elapsed:.2f} s: "
        f"{sorted(str(a) for a in answers)}"
    )
    # Evidence the requests really overlapped (QA review M4): the most requests
    # in flight at one moment. 1 would mean the server took them one by one.
    points = sorted(
        [(start, 1) for start, _end in filter(None, spans)]
        + [(end, -1) for _start, end in filter(None, spans)],
        key=lambda point: (point[0], point[1]),
    )
    in_flight = busiest = 0
    for _moment, change in points:
        in_flight += change
        busiest = max(busiest, in_flight)
    print(f"INFO  at most {busiest} of {CUSTOMERS} orders were in flight at the same moment")
    check("the orders really overlapped (at least 2 in flight at once)", busiest >= 2)
    winners = [body for status, body in results if status == 201]
    check("exactly one order placed (201)", len(winners) == 1)
    check(
        f"the other {CUSTOMERS - 1} got 409 out_of_stock",
        answers.count((409, "out_of_stock")) == CUSTOMERS - 1,
    )
    if winners:
        winner = ready[[status for status, _ in results].index(201)]
        status, order = winner.call("GET", f"/api/v1/orders/{winners[0]['reference'].lower()}")
        check(
            "the winner can read the order back",
            status == 200 and order["status"] == "awaiting_payment",
        )
    facts = json.loads(
        shell(
            "import json; from apps.catalogue.models import Product;"
            "from apps.inventory.models import StockLevel, StockMovement;"
            "from apps.orders.models import Order;"
            f"p=Product.objects.get(slug={product!r});"
            "m=list(StockMovement.objects.filter(product=p).order_by('id'));"
            "ok=all(b.quantity_after==a.quantity_after+b.change for a,b in zip(m,m[1:]));"
            "print(json.dumps({'stock':StockLevel.objects.get(product=p).quantity_available,"
            "'reserved':StockMovement.objects.filter(product=p,reason='order_reserved').count(),"
            "'orders':Order.objects.filter(lines__product=p).count(),"
            "'unheld':Order.objects.filter(reservations__isnull=True).count(),'history_ok':ok}))"
        )
    )
    check("stock is 0", facts["stock"] == 0)
    check("one order_reserved movement", facts["reserved"] == 1)
    check("one order for the product", facts["orders"] == 1)
    check("no order without its reservation", facts["unheld"] == 0)
    check("stock history adds up", facts["history_ok"] is True)
    if FAILURES:
        print(f"{len(FAILURES)} check(s) failed")
        return 1
    print("Race for the last item over HTTP: passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
