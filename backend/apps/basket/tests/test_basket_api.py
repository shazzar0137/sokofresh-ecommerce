"""Basket API (Phase 5, B-4 to B-7): guests, signed-in customers, stock, merge.

Real PostgreSQL, real views. Prices always come from the catalogue; the
basket never reserves stock (Phase 5 rule).
"""

import threading

import pytest
from django.db import connection
from django.test import Client

from apps.accounts.tests.factories import UserFactory
from apps.basket.models import MAX_LINES, MAX_QUANTITY, Basket, BasketLine
from apps.basket.services import GUEST_TOKEN_SESSION_KEY
from apps.catalogue.tests.factories import (
    DeliveryZoneFactory,
    MealKitFactory,
    MealKitItemFactory,
    ProductFactory,
)
from apps.inventory.models import StockLevel
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db

BASKET = "/api/v1/basket"
LINES = f"{BASKET}/lines"


def product(stock=10, low=None, **kwargs):
    """A product with ``stock`` units; ``low``: its low-stock number (D-079)."""
    item = ProductFactory(**kwargs)
    StockLevel.objects.update_or_create(
        product=item, defaults={"quantity_available": stock, "low_stock_threshold": low}
    )
    return item


def kit(price=300, parts=((2, 10), (1, 10)), low=None):
    """A kit made of (units per kit, stock) parts."""
    meal_kit = MealKitFactory(price_kes=price)
    for per_kit, stock in parts:
        MealKitItemFactory(
            meal_kit=meal_kit, product=product(stock=stock, low=low), quantity=per_kit
        )
    return meal_kit


def add(client, item, quantity=1):
    key = "product" if hasattr(item, "category_id") else "meal_kit"
    return client.post(
        LINES, {key: item.slug, "quantity": quantity}, content_type="application/json"
    )


def patch(client, line_id, quantity):
    return client.patch(
        f"{LINES}/{line_id}", {"quantity": quantity}, content_type="application/json"
    )


def error(response):
    return response.json()["code"]


# --- Reading ---------------------------------------------------------------------------


def test_empty_basket_read_creates_nothing():
    client = Client()
    response = client.get(BASKET)
    assert response.status_code == 200
    body = response.json()
    assert body["lines"] == [] and body["item_count"] == 0 and body["subtotal_kes"] == 0
    assert body["zone"] is None and body["delivery"] is None and body["total_kes"] is None
    assert response["Cache-Control"] == "private, no-store"
    assert not Basket.objects.exists()


def test_guest_adds_a_product_and_reads_it_back():
    client = Client()
    item = product(price_kes=120)
    response = add(client, item, 2)
    assert response.status_code in (200, 201)
    body = client.get(BASKET).json()
    (line,) = body["lines"]
    assert line["kind"] == "product" and line["product"]["slug"] == item.slug
    assert line["quantity"] == 2 and line["unit_price_kes"] == 120
    assert line["line_total_kes"] == 240 and body["subtotal_kes"] == 240
    assert body["item_count"] == 2
    assert line["warnings"] == []


def test_adding_the_same_item_again_adds_to_the_line():
    client = Client()
    item = product()
    add(client, item, 2)
    add(client, item, 3)
    (line,) = client.get(BASKET).json()["lines"]
    assert line["quantity"] == 5
    assert BasketLine.objects.count() == 1


def test_baskets_are_private_to_each_visitor():
    first, second = Client(), Client()
    add(first, product())
    assert second.get(BASKET).json()["lines"] == []


def test_prices_come_from_the_catalogue_not_the_client():
    client = Client()
    item = product(price_kes=100)
    client.post(
        LINES,
        {"product": item.slug, "quantity": 1, "price_kes": 1, "unit_price_kes": 1},
        content_type="application/json",
    )
    assert client.get(BASKET).json()["subtotal_kes"] == 100


def test_price_change_is_shown_and_can_be_acknowledged():
    client = Client()
    item = product(price_kes=100)
    add(client, item)
    item.price_kes = 130
    item.save()
    line = client.get(BASKET).json()["lines"][0]
    assert line["unit_price_kes"] == 130
    assert {w["code"] for w in line["warnings"]} == {"price_changed"}
    assert client.post(f"{BASKET}/review").status_code == 200
    assert client.get(BASKET).json()["lines"][0]["warnings"] == []


# --- Validation ------------------------------------------------------------------------


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"quantity": 1},
        {"product": "a", "meal_kit": "b"},
        {"product": "x", "quantity": 0},
        {"product": "x", "quantity": -1},
        {"product": "x", "quantity": 100},
        {"product": "x", "quantity": 1.5},
        {"product": "../../etc", "quantity": 1},
        {"product": "x" * 300, "quantity": 1},
    ],
)
def test_bad_add_requests_are_rejected(payload):
    client = Client()
    response = client.post(LINES, payload, content_type="application/json")
    assert response.status_code in (400, 422)
    assert not BasketLine.objects.exists()


def test_unknown_and_hidden_items_are_unavailable():
    client = Client()
    hidden = product(is_active=False)
    assert error(add(client, hidden)) == "item_unavailable"
    unknown = client.post(LINES, {"product": "no-such-item"}, content_type="application/json")
    assert unknown.status_code == 409 and error(unknown) == "item_unavailable"


def test_kit_with_a_hidden_product_is_unavailable():
    meal_kit = kit()
    part = meal_kit.items.first().product
    part.is_active = False
    part.save()
    assert error(add(Client(), meal_kit)) == "item_unavailable"


def test_quantity_limit_is_99_per_line():
    client = Client()
    item = product(stock=500)
    assert add(client, item, MAX_QUANTITY).status_code in (200, 201)
    response = add(client, item, 1)
    assert response.status_code == 409
    assert error(response) == "quantity_limit"
    assert response.json()["max_quantity"] == MAX_QUANTITY


def test_basket_holds_at_most_50_lines():
    client = Client()
    for _ in range(MAX_LINES):
        assert add(client, product()).status_code in (200, 201)
    response = add(client, product())
    assert response.status_code == 409 and error(response) == "basket_full"
    assert BasketLine.objects.count() == MAX_LINES


def test_database_refuses_a_51st_line_even_without_the_api():
    from django.db import IntegrityError, transaction

    basket = Basket.objects.create(guest_token="00000000-0000-0000-0000-000000000001")
    for _ in range(MAX_LINES):
        BasketLine.objects.create(basket=basket, product=product(), quantity=1, price_seen_kes=1)
    extra = product()
    with pytest.raises(IntegrityError), transaction.atomic():
        BasketLine.objects.create(basket=basket, product=extra, quantity=1, price_seen_kes=1)


# --- Stock -----------------------------------------------------------------------------


def test_cannot_add_more_than_stock():
    client = Client()
    item = product(stock=3, low=5)
    response = add(client, item, 4)
    assert response.status_code == 409
    assert error(response) == "insufficient_stock"
    assert response.json()["max_quantity"] == 3
    assert add(client, item, 3).status_code in (200, 201)


def test_sold_out_item_says_zero():
    response = add(Client(), product(stock=0))
    assert error(response) == "insufficient_stock" and response.json()["max_quantity"] == 0


def test_kit_and_product_share_the_same_stock():
    """A kit's parts count against the product's own stock (aggregate demand)."""
    client = Client()
    meal_kit = kit(parts=((2, 5),), low=5)  # 2 units per kit, 5 in stock (low)
    part = meal_kit.items.first().product
    add(client, meal_kit, 2)  # uses 4
    response = add(client, part, 2)
    assert error(response) == "insufficient_stock"
    assert response.json()["max_quantity"] == 1


def test_lowering_is_always_allowed_even_when_short_of_stock():
    client = Client()
    item = product(stock=5)
    add(client, item, 5)
    StockLevel.objects.filter(product=item).update(quantity_available=1)
    line = client.get(BASKET).json()["lines"][0]
    assert {w["code"] for w in line["warnings"]} == {"limited_stock"}
    assert line["counted_quantity"] == 1 and line["line_total_kes"] == item.price_kes
    assert patch(client, line["id"], 4).status_code == 200
    assert patch(client, line["id"], 5).status_code == 409


def test_unavailable_line_is_kept_but_not_counted():
    client = Client()
    item = product()
    add(client, item, 2)
    item.is_active = False
    item.save()
    body = client.get(BASKET).json()
    line = body["lines"][0]
    assert line["is_available"] is False
    assert line["warnings"][0] == {**line["warnings"][0], "code": "unavailable"}
    assert body["subtotal_kes"] == 0
    assert patch(client, line["id"], 1).status_code == 200  # lowering still allowed
    assert patch(client, line["id"], 2).status_code == 409


def test_stock_is_not_reserved():
    add(Client(), product(stock=2), 2)
    assert StockLevel.objects.get().quantity_available == 2


# --- Lines -----------------------------------------------------------------------------


def test_remove_line_and_unknown_line_ids():
    client = Client()
    add(client, product())
    line_id = client.get(BASKET).json()["lines"][0]["id"]
    assert client.delete(f"{LINES}/{line_id}").status_code == 200
    assert client.get(BASKET).json()["lines"] == []
    assert client.delete(f"{LINES}/{line_id}").status_code == 404
    assert patch(client, "8b0b0b0b-0000-4000-8000-000000000000", 1).status_code == 404
    assert client.patch(f"{LINES}/not-a-uuid", {"quantity": 1}).status_code == 404


def test_another_visitors_line_cannot_be_changed():
    owner, other = Client(), Client()
    add(owner, product())
    add(other, product())
    line_id = owner.get(BASKET).json()["lines"][0]["id"]
    assert patch(other, line_id, 2).status_code == 404
    assert other.delete(f"{LINES}/{line_id}").status_code == 404
    assert owner.get(BASKET).json()["lines"][0]["quantity"] == 1


# --- Delivery zone ---------------------------------------------------------------------


def test_zone_fee_and_free_delivery_threshold():
    StoreSettings.current()
    client = Client()
    zone = DeliveryZoneFactory(fee_kes=150, free_delivery_threshold_kes=1000)
    add(client, product(price_kes=400, stock=50), 2)
    body = client.put(f"{BASKET}/zone", {"zone": zone.slug}, content_type="application/json").json()
    assert body["zone"]["slug"] == zone.slug
    assert body["delivery"]["fee_kes"] == 150
    assert body["delivery"]["amount_to_free_delivery_kes"] == 200
    assert body["total_kes"] == 950
    line_id = body["lines"][0]["id"]
    body = patch(client, line_id, 3).json()
    assert body["delivery"]["fee_kes"] == 0 and body["total_kes"] == 1200


@pytest.mark.parametrize("slug", ["no-such-zone", "inactive"])
def test_only_active_zones_can_be_chosen(slug):
    DeliveryZoneFactory(slug="inactive", is_active=False)
    response = Client().put(f"{BASKET}/zone", {"zone": slug}, content_type="application/json")
    assert response.status_code == 422


def test_zone_that_closes_later_is_reported_and_not_charged():
    client = Client()
    zone = DeliveryZoneFactory()
    add(client, product())
    client.put(f"{BASKET}/zone", {"zone": zone.slug}, content_type="application/json")
    zone.is_active = False
    zone.save()
    body = client.get(BASKET).json()
    assert body["zone"] is None and body["delivery"] is None
    assert {w["code"] for w in body["warnings"]} == {"zone_unavailable"}


def test_zone_can_be_cleared():
    client = Client()
    zone = DeliveryZoneFactory()
    client.put(f"{BASKET}/zone", {"zone": zone.slug}, content_type="application/json")
    body = client.put(f"{BASKET}/zone", {"zone": None}, content_type="application/json").json()
    assert body["zone"] is None


# --- CSRF and methods ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("method", "path"),
    [("post", LINES), ("put", f"{BASKET}/zone"), ("post", f"{BASKET}/review")],
)
def test_writes_need_the_csrf_token_even_for_guests(method, path):
    client = Client(enforce_csrf_checks=True)
    item = product()
    response = getattr(client, method)(
        path, {"product": item.slug}, content_type="application/json"
    )
    assert response.status_code == 403
    assert response.json()["code"] == "csrf_failed"
    assert not BasketLine.objects.exists()


def test_writes_pass_with_the_csrf_token():
    client = Client(enforce_csrf_checks=True)
    client.get("/_allauth/browser/v1/config")
    token = client.cookies["csrftoken"].value
    response = client.post(
        LINES,
        {"product": product().slug},
        content_type="application/json",
        headers={"X-CSRFToken": token},
    )
    assert response.status_code in (200, 201)


def test_reads_do_not_need_csrf():
    assert Client(enforce_csrf_checks=True).get(BASKET).status_code == 200


def test_unsupported_method_is_405():
    assert Client().delete(BASKET).status_code == 405


# --- Signed in and merge on sign-in ----------------------------------------------------


def test_signed_in_basket_follows_the_customer_across_devices():
    user = UserFactory()
    phone, laptop = Client(), Client()
    phone.force_login(user)
    laptop.force_login(user)
    add(phone, product(), 2)
    assert laptop.get(BASKET).json()["item_count"] == 2


def test_sign_in_merges_the_guest_basket_into_the_account():
    user = UserFactory()
    shared, guest_only, account_only = product(stock=20), product(), product()
    other = Client()
    other.force_login(user)
    add(other, shared, 2)
    add(other, account_only, 1)

    client = Client()
    add(client, shared, 3)
    add(client, guest_only, 1)
    client.force_login(user)

    body = client.get(BASKET).json()
    quantities = {ln["product"]["slug"]: ln["quantity"] for ln in body["lines"]}
    assert quantities == {shared.slug: 5, guest_only.slug: 1, account_only.slug: 1}
    (notice,) = [w for w in body["warnings"] if w["code"] == "basket_merged"]
    assert notice["lines_added"] == 1 and notice["lines_combined"] == 1
    assert Basket.objects.count() == 1
    assert GUEST_TOKEN_SESSION_KEY not in client.session
    # The notice is shown once.
    assert not [w for w in client.get(BASKET).json()["warnings"] if w["code"] == "basket_merged"]


def test_merge_caps_combined_quantities_at_stock():
    user = UserFactory()
    item = product(stock=4)
    account = Client()
    account.force_login(user)
    add(account, item, 3)
    client = Client()
    add(client, item, 3)
    client.force_login(user)
    body = client.get(BASKET).json()
    assert body["lines"][0]["quantity"] == 4
    (notice,) = [w for w in body["warnings"] if w["code"] == "basket_merged"]
    assert notice["quantity_capped"] == 1


def test_merge_keeps_sold_out_lines_instead_of_dropping_them():
    user = UserFactory()
    item = product(stock=5)
    account = Client()
    account.force_login(user)
    add(account, item, 2)
    client = Client()
    add(client, item, 3)
    StockLevel.objects.filter(product=item).update(quantity_available=0)
    client.force_login(user)
    (line,) = client.get(BASKET).json()["lines"]
    assert line["quantity"] == 3 and line["is_available"] is False


def test_merge_into_a_full_account_basket_reports_what_did_not_fit():
    user = UserFactory()
    account = Client()
    account.force_login(user)
    for _ in range(MAX_LINES):
        add(account, product())
    client = Client()
    add(client, product())
    client.force_login(user)
    body = client.get(BASKET).json()
    assert len(body["lines"]) == MAX_LINES
    (notice,) = [w for w in body["warnings"] if w["code"] == "basket_merged"]
    assert notice["lines_not_merged"] == 1


def test_merge_into_a_full_account_basket_combines_shared_lines_and_names_the_rest():
    """The full-basket case in detail (review §18, R18-1), the same scenario as the
    frontend mock test: a shared line is still combined, guest-only lines that do
    not fit are named in order, and an empty Swahili name is sent as null."""
    user = UserFactory()
    account = Client()
    account.force_login(user)
    items = [product(name_en=f"Item {i}") for i in range(MAX_LINES)]
    for item in items:
        add(account, item)
    extra = product(name_en="Item 50", name_sw="Kitu 50")
    nameless = product(name_en="Item 51", name_sw="")
    client = Client()
    add(client, items[0], 2)  # shared
    add(client, extra, 3)  # does not fit
    add(client, nameless)  # does not fit
    client.force_login(user)
    body = client.get(BASKET).json()
    assert len(body["lines"]) == MAX_LINES
    shared = next(line for line in body["lines"] if line["product"]["slug"] == items[0].slug)
    assert shared["quantity"] == 3
    (notice,) = [w for w in body["warnings"] if w["code"] == "basket_merged"]
    assert notice["lines_combined"] == 1
    assert notice["lines_added"] == 0
    assert notice["lines_not_merged"] == 2
    assert notice["quantity_capped"] == 0
    assert notice["items_not_merged"] == [
        # O-14 (v0.5.0): the guest's quantity, for "3 × Item 50".
        {
            "kind": "product",
            "slug": extra.slug,
            "name_en": "Item 50",
            "name_sw": "Kitu 50",
            "quantity": 3,
        },
        {
            "kind": "product",
            "slug": nameless.slug,
            "name_en": "Item 51",
            "name_sw": None,
            "quantity": 1,
        },
    ]


def test_guest_zone_wins_when_it_was_chosen_last():
    user = UserFactory()
    old_zone, new_zone = DeliveryZoneFactory(), DeliveryZoneFactory()
    account = Client()
    account.force_login(user)
    account.put(f"{BASKET}/zone", {"zone": old_zone.slug}, content_type="application/json")
    client = Client()
    client.put(f"{BASKET}/zone", {"zone": new_zone.slug}, content_type="application/json")
    client.force_login(user)
    assert client.get(BASKET).json()["zone"]["slug"] == new_zone.slug


def test_account_zone_is_kept_when_the_guest_chose_none():
    user = UserFactory()
    zone = DeliveryZoneFactory()
    client = Client()
    add(client, product())
    account = Client()
    account.force_login(user)
    account.put(f"{BASKET}/zone", {"zone": zone.slug}, content_type="application/json")
    client.force_login(user)
    assert client.get(BASKET).json()["zone"]["slug"] == zone.slug


def test_first_sign_in_without_an_account_basket_moves_the_guest_basket():
    user = UserFactory()
    zone = DeliveryZoneFactory()
    client = Client()
    add(client, product(), 2)
    client.put(f"{BASKET}/zone", {"zone": zone.slug}, content_type="application/json")
    client.force_login(user)
    body = client.get(BASKET).json()
    assert body["item_count"] == 2 and body["zone"]["slug"] == zone.slug
    assert Basket.objects.get().user == user


def test_signing_in_again_merges_nothing_twice():
    user = UserFactory()
    client = Client()
    add(client, product(), 2)
    client.force_login(user)
    client.logout()
    client.force_login(user)
    assert client.get(BASKET).json()["item_count"] == 2


def test_sign_out_leaves_the_account_basket_and_starts_an_empty_guest_basket():
    user = UserFactory()
    client = Client()
    client.force_login(user)
    add(client, product(), 2)
    client.logout()
    assert client.get(BASKET).json()["lines"] == []
    assert Basket.objects.get(user=user).lines.count() == 1


def test_sign_in_with_no_guest_basket_changes_nothing():
    user = UserFactory()
    account = Client()
    account.force_login(user)
    add(account, product(), 1)
    fresh = Client()
    fresh.force_login(user)
    body = fresh.get(BASKET).json()
    assert body["item_count"] == 1
    assert not [w for w in body["warnings"] if w["code"] == "basket_merged"]


# --- Two tabs at once ------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_tabs_cannot_add_more_than_stock_together():
    user = UserFactory()
    item = product(stock=5)
    tabs = [Client(), Client()]
    for tab in tabs:
        tab.force_login(user)
    tabs[0].get(BASKET)  # both tabs exist before the race
    add(tabs[0], product())  # the basket row exists, so both requests lock it
    statuses = []
    barrier = threading.Barrier(2)

    def worker(tab):
        try:
            barrier.wait()
            statuses.append(add(tab, item, 3).status_code)
        finally:
            connection.close()

    threads = [threading.Thread(target=worker, args=(tab,)) for tab in tabs]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(statuses)[1] == 409
    assert BasketLine.objects.get(product=item).quantity == 3


@pytest.mark.django_db(transaction=True)
def test_parallel_first_writes_create_one_account_basket():
    user = UserFactory()
    tabs = [Client() for _ in range(4)]
    for tab in tabs:
        tab.force_login(user)
    items = [product() for _ in tabs]
    barrier = threading.Barrier(len(tabs))

    def worker(tab, item):
        try:
            barrier.wait()
            add(tab, item)
        finally:
            connection.close()

    threads = [threading.Thread(target=worker, args=pair) for pair in zip(tabs, items, strict=True)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert Basket.objects.filter(user=user).count() == 1
    assert BasketLine.objects.count() == len(tabs)


# --- Phase 5 review fixes (M1-M4) ------------------------------------------------------


def test_adding_more_or_lowering_does_not_hide_a_price_change():
    """M1: only the review step accepts a new price."""
    client = Client()
    item = product(price_kes=100)
    add(client, item, 2)
    item.price_kes = 130
    item.save()
    body = add(client, item, 1).json()
    assert {w["code"] for w in body["lines"][0]["warnings"]} == {"price_changed"}
    body = patch(client, body["lines"][0]["id"], 1).json()
    assert {w["code"] for w in body["lines"][0]["warnings"]} == {"price_changed"}


def test_shared_stock_is_counted_once_in_the_totals():
    """M4: a product line and a kit using the same product share its stock."""
    client = Client()
    meal_kit = kit(price=300, parts=((2, 6),))
    part = meal_kit.items.first().product
    add(client, part, 5)
    StockLevel.objects.filter(product=part).update(quantity_available=6)
    BasketLine.objects.create(
        basket=Basket.objects.get(), meal_kit=meal_kit, quantity=3, price_seen_kes=300
    )
    body = client.get(BASKET).json()
    counted = [line["counted_quantity"] for line in body["lines"]]
    assert counted == [5, 0]  # the 6th unit cannot make a 2-unit kit
    assert body["subtotal_kes"] == 5 * part.price_kes


def test_a_merge_failure_never_blocks_sign_in(monkeypatch, caplog):
    """M3: the customer is signed in even if merging the basket fails."""
    from apps.basket import signals

    def broken(request, user):
        raise RuntimeError("boom")

    monkeypatch.setattr(signals, "merge_guest_basket", broken)
    client = Client()
    add(client, product())
    client.force_login(UserFactory())
    assert "_auth_user_id" in client.session
    assert "Guest basket merge failed" in caplog.text


@pytest.mark.django_db(transaction=True)
def test_two_tabs_of_one_guest_session_share_one_basket():
    """M2: the first writes of two tabs that already share a session."""
    first = Client()
    session = first.session
    session["visited"] = True
    session.save()
    cookie = first.cookies[__import__("django.conf").conf.settings.SESSION_COOKIE_NAME].value
    tabs = []
    for _ in range(2):
        tab = Client()
        tab.cookies[__import__("django.conf").conf.settings.SESSION_COOKIE_NAME] = cookie
        tabs.append(tab)
    items = [product(), product()]
    barrier = threading.Barrier(2)

    def worker(tab, item):
        try:
            barrier.wait()
            add(tab, item)
        finally:
            connection.close()

    threads = [threading.Thread(target=worker, args=pair) for pair in zip(tabs, items, strict=True)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert Basket.objects.count() == 1
    assert BasketLine.objects.count() == 2


def test_merge_reports_the_99_cap():
    """QA-4: account 60 + guest 60 = 99, reported as capped."""
    user = UserFactory()
    item = product(stock=500)
    account = Client()
    account.force_login(user)
    add(account, item, 60)
    client = Client()
    add(client, item, 60)
    client.force_login(user)
    body = client.get(BASKET).json()
    assert body["lines"][0]["quantity"] == 99
    (notice,) = [w for w in body["warnings"] if w["code"] == "basket_merged"]
    assert notice["quantity_capped"] == 1


def test_merge_through_the_real_code_sign_in():
    """QA-5: sign in with an SMS code (allauth), not force_login."""
    import re

    from apps.notifications import sms

    UserFactory(phone="+254712345678")
    client = Client()
    add(client, product(), 2)
    client.post(
        "/_allauth/browser/v1/auth/code/request",
        {"phone": "+254712345678"},
        content_type="application/json",
        headers={"X-Turnstile-Token": "t"},
    )
    code = re.search(r"\b(\d{6})\b", sms.outbox[-1].body).group(1)
    wrong = "000000" if code != "000000" else "111111"
    client.post(
        "/_allauth/browser/v1/auth/code/confirm", {"code": wrong}, content_type="application/json"
    )
    assert Basket.objects.get().user is None  # a failed attempt merges nothing
    response = client.post(
        "/_allauth/browser/v1/auth/code/confirm", {"code": code}, content_type="application/json"
    )
    assert response.status_code == 200
    basket = Basket.objects.get()
    assert basket.user is not None and basket.lines.get().quantity == 2


def test_basket_writes_are_rate_limited(settings):
    """QA-6: BasketWriteThrottle; reads are not counted."""
    from rest_framework.throttling import SimpleRateThrottle

    rates = {**settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"], "basket": "2/min"}
    settings.REST_FRAMEWORK = {**settings.REST_FRAMEWORK, "DEFAULT_THROTTLE_RATES": rates}
    original = SimpleRateThrottle.THROTTLE_RATES
    SimpleRateThrottle.THROTTLE_RATES = rates
    try:
        client = Client()
        item = product()
        assert [add(client, item).status_code for _ in range(3)][2] == 429
        assert add(Client(), item).status_code == 429  # same IP, new session
        assert client.get(BASKET).status_code == 200
    finally:
        SimpleRateThrottle.THROTTLE_RATES = original


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_line_changes_need_csrf_too(method):
    owner = Client()
    add(owner, product())
    line_id = owner.get(BASKET).json()["lines"][0]["id"]
    strict = Client(enforce_csrf_checks=True)
    strict.cookies = owner.cookies
    response = getattr(strict, method)(
        f"{LINES}/{line_id}", {"quantity": 2}, content_type="application/json"
    )
    assert response.status_code == 403


def test_account_zone_wins_when_the_account_changed_last():
    user = UserFactory()
    guest_zone, account_zone = DeliveryZoneFactory(), DeliveryZoneFactory()
    client = Client()
    client.put(f"{BASKET}/zone", {"zone": guest_zone.slug}, content_type="application/json")
    account = Client()
    account.force_login(user)
    account.put(f"{BASKET}/zone", {"zone": account_zone.slug}, content_type="application/json")
    client.force_login(user)
    assert client.get(BASKET).json()["zone"]["slug"] == account_zone.slug


def test_limited_stock_warning_uses_the_same_allocation_as_the_totals():
    """RR-4 / L-2: the line whose stock earlier lines use shows limited_stock 0
    (not "out of stock"), stays available, and still shows a price change."""
    client = Client()
    meal_kit = kit(price=300, parts=((2, 6),), low=6)
    part = meal_kit.items.first().product
    add(client, part, 5)
    BasketLine.objects.create(
        basket=Basket.objects.get(), meal_kit=meal_kit, quantity=3, price_seen_kes=200
    )
    first, second = client.get(BASKET).json()["lines"]
    assert first["warnings"] == [] and first["counted_quantity"] == 5
    assert second["is_available"] is True and second["counted_quantity"] == 0
    codes = {w["code"]: w for w in second["warnings"]}
    assert codes["limited_stock"]["available_quantity"] == 0
    assert codes["price_changed"]["previous_price_kes"] == 200


@pytest.mark.django_db(transaction=True)
def test_two_tabs_after_a_failed_first_add_still_share_one_basket():
    """RR-2: a token left by a rolled-back first add still goes through the lock."""
    from django.conf import settings

    first = Client()
    assert add(first, product(stock=0)).status_code == 409  # rolled back
    cookie = first.cookies[settings.SESSION_COOKIE_NAME].value
    tabs = []
    for _ in range(2):
        tab = Client()
        tab.cookies[settings.SESSION_COOKIE_NAME] = cookie
        tabs.append(tab)
    items = [product(), product()]
    barrier = threading.Barrier(2)

    def worker(tab, item):
        try:
            barrier.wait()
            add(tab, item)
        finally:
            connection.close()

    threads = [threading.Thread(target=worker, args=pair) for pair in zip(tabs, items, strict=True)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert Basket.objects.count() == 1
    assert BasketLine.objects.count() == 2


def test_failed_merge_is_retried_at_the_next_basket_request(monkeypatch):
    """RR-6: guest items are not hidden after a failed merge at sign-in."""
    from apps.basket import services, signals

    real = services.merge_guest_basket
    calls = {"n": 0}

    def flaky(request, user):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("boom")
        return real(request, user)

    monkeypatch.setattr(signals, "merge_guest_basket", flaky)
    client = Client()
    add(client, product(), 2)
    client.force_login(UserFactory())
    assert client.get(BASKET).json()["item_count"] == 2
    assert GUEST_TOKEN_SESSION_KEY not in client.session


def test_a_merge_that_keeps_failing_is_retried_at_most_three_times(monkeypatch, caplog):
    """L-3: no retry (and no error log) on every request forever."""
    from apps.basket import signals

    def broken(request, user):
        raise RuntimeError("boom")

    monkeypatch.setattr(signals, "merge_guest_basket", broken)
    client = Client()
    add(client, product())
    client.force_login(UserFactory())
    for _ in range(6):
        assert client.get(BASKET).status_code == 200
    assert caplog.text.count("Guest basket merge failed") == 1 + 3


def test_forged_posts_do_not_use_up_the_basket_write_allowance(settings):
    """ADV-7: CSRF is checked before the throttle."""
    from rest_framework.throttling import SimpleRateThrottle

    rates = {**settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"], "basket": "2/min"}
    original = SimpleRateThrottle.THROTTLE_RATES
    SimpleRateThrottle.THROTTLE_RATES = rates
    try:
        item = product()
        forger = Client(enforce_csrf_checks=True)
        for _ in range(5):
            response = forger.post(LINES, {"product": item.slug}, content_type="application/json")
            assert response.status_code == 403
        assert add(Client(), item).status_code == 200
    finally:
        SimpleRateThrottle.THROTTLE_RATES = original


def test_merge_names_the_items_that_did_not_fit():
    """ADV-10: unmerged guest items are named, not just counted."""
    user = UserFactory()
    account = Client()
    account.force_login(user)
    for _ in range(MAX_LINES):
        add(account, product())
    client = Client()
    left_out = product()
    add(client, left_out)
    client.force_login(user)
    (notice,) = [w for w in client.get(BASKET).json()["warnings"] if w["code"] == "basket_merged"]
    assert notice["items_not_merged"] == [
        {
            "kind": "product",
            "slug": left_out.slug,
            "name_en": left_out.name_en,
            "name_sw": left_out.name_sw or None,
            "quantity": 1,
        }
    ]


def test_a_notice_stored_before_v050_counts_each_left_out_item_as_one():
    """O-14: a merge notice saved in the session before contract v0.5.0 has no
    quantity; it is still answered in the v0.5.0 shape, never without the field."""
    from apps.basket.services import MERGE_NOTICE_SESSION_KEY

    client = Client()
    client.force_login(UserFactory())
    session = client.session
    session[MERGE_NOTICE_SESSION_KEY] = {
        "lines_combined": 0,
        "lines_added": 0,
        "lines_not_merged": 2,
        "quantity_capped": 0,
        "items_not_merged": [
            {"kind": "product", "slug": "old-shape", "name_en": "Old", "name_sw": None},
            "bare-slug",
        ],
    }
    session.save()
    (notice,) = [w for w in client.get(BASKET).json()["warnings"] if w["code"] == "basket_merged"]
    assert [entry["quantity"] for entry in notice["items_not_merged"]] == [1, 1]


@pytest.mark.django_db(transaction=True)
def test_database_trigger_holds_under_parallel_inserts():
    """ADV-9: two transactions that skip the service cannot pass 50 lines."""
    from django.db import IntegrityError, transaction

    basket = Basket.objects.create(guest_token="00000000-0000-0000-0000-0000000000ad")
    products = [product() for _ in range(60)]
    barrier = threading.Barrier(2)
    created = []

    def worker(chunk):
        try:
            with transaction.atomic():
                barrier.wait()
                for item in chunk:
                    BasketLine.objects.create(
                        basket=basket, product=item, quantity=1, price_seen_kes=1
                    )
                created.append(len(chunk))
        except IntegrityError:
            pass
        finally:
            connection.close()

    threads = [threading.Thread(target=worker, args=(products[i::2],)) for i in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert BasketLine.objects.filter(basket=basket).count() <= MAX_LINES


# --- Stage A BE-2 (D-078): 30 days since the last basket change ---------------------------


def _session_row(client):
    from django.contrib.sessions.models import Session

    return Session.objects.get(session_key=client.session.session_key)


def test_guest_write_gives_the_session_30_days(settings):
    from datetime import timedelta

    from django.utils import timezone

    client = Client()
    response = add(client, product())
    assert (
        30 * 86_400 - 60 < response.cookies[settings.SESSION_COOKIE_NAME]["max-age"] <= 30 * 86_400
    )
    expiry = _session_row(client).expire_date
    assert abs(expiry - (timezone.now() + timedelta(days=30))) < timedelta(minutes=1)


def test_an_active_guest_basket_outlives_14_and_30_days_from_creation(monkeypatch):
    """Each change restarts the 30 days; a basket in use is never lost."""
    from datetime import timedelta

    from django.utils import timezone

    start = timezone.now()
    client = Client()
    add(client, product())
    monkeypatch.setattr(timezone, "now", lambda: start + timedelta(days=20))
    add(client, product())  # a change on day 20
    monkeypatch.setattr(timezone, "now", lambda: start + timedelta(days=45))
    body = client.get(BASKET).json()  # day 45: 25 days after the last change
    assert len(body["lines"]) == 2
    expiry = _session_row(client).expire_date
    assert abs(expiry - (start + timedelta(days=50))) < timedelta(minutes=1)


def test_reads_do_not_extend_a_guest_session():
    client = Client()
    add(client, product())
    before = _session_row(client).expire_date
    client.get(BASKET)
    assert _session_row(client).expire_date == before


def test_idle_guest_basket_is_gone_after_30_days(monkeypatch):
    from datetime import timedelta

    from django.core.management import call_command
    from django.utils import timezone

    start = timezone.now()
    client = Client()
    add(client, product())
    monkeypatch.setattr(timezone, "now", lambda: start + timedelta(days=31))
    call_command("purge_guest_baskets")
    assert not Basket.objects.exists()
    assert client.get(BASKET).json()["lines"] == []
    assert _session_row_expired(client, start + timedelta(days=31))


def _session_row_expired(client, moment):
    from django.contrib.sessions.models import Session

    return not Session.objects.filter(
        session_key=client.cookies[settings_module().SESSION_COOKIE_NAME].value,
        expire_date__gt=moment,
    ).exists()


def settings_module():
    from django.conf import settings

    return settings


def test_sign_in_returns_the_session_to_the_signed_in_lifetime(settings):
    client = Client()
    add(client, product())
    client.force_login(UserFactory())
    assert "_session_expiry" not in client.session
    assert client.session.get_expiry_age() == settings.SESSION_COOKIE_AGE


# --- Stage A BE-3 (D-079): exact numbers only at or below the low-stock number -------------


@pytest.mark.parametrize(("stock", "exact"), [(4, True), (5, True), (6, False)])
def test_insufficient_stock_names_a_number_only_when_stock_is_low(stock, exact):
    client = Client()
    item = product(stock=stock, low=5)
    response = add(client, item, stock + 1)
    assert response.status_code == 409 and error(response) == "insufficient_stock"
    body = response.json()
    if exact:
        assert body["max_quantity"] == stock
    else:
        assert "max_quantity" not in body
        assert str(stock) not in body["detail"]


def test_store_default_low_stock_number_applies_when_the_product_has_none():
    from apps.store.models import StoreSettings

    settings_row = StoreSettings.current()
    settings_row.low_stock_threshold = 5
    settings_row.save()
    response = add(Client(), product(stock=5), 6)
    assert response.json()["max_quantity"] == 5


def test_sold_out_is_still_said_with_zero():
    response = add(Client(), product(stock=0, low=5))
    assert response.json()["max_quantity"] == 0


@pytest.mark.parametrize(("stock", "shown"), [(5, 5), (6, None)])
def test_limited_stock_warning_names_a_number_only_when_stock_is_low(stock, shown):
    client = Client()
    item = product(stock=10, low=5)
    add(client, item, 10)
    StockLevel.objects.filter(product=item).update(quantity_available=stock)
    (warning,) = client.get(BASKET).json()["lines"][0]["warnings"]
    assert warning == {**warning, "code": "limited_stock", "available_quantity": shown}


def test_kit_names_a_number_only_when_every_part_is_low():
    client = Client()
    meal_kit = kit(parts=((1, 3), (1, 20)), low=5)  # one part plentiful
    response = add(client, meal_kit, 4)
    assert error(response) == "insufficient_stock" and "max_quantity" not in response.json()


def test_a_failed_write_does_not_extend_the_guest_session():
    """Re-review SA-1: only successful writes restart the 30 days."""
    client = Client()
    add(client, product())
    before = _session_row(client).expire_date
    assert add(client, product(stock=0)).status_code == 409
    assert _session_row(client).expire_date == before


# --- Stage B R-1: merge never goes above the stock left (kits included) -------------------


def _guest_with(lines):
    """A guest client whose basket holds ``lines`` [(item, qty)], set directly so
    quantities above stock (stock fell after adding) are possible."""
    client = Client()
    add(client, product(stock=99))  # creates the guest basket and session
    basket = Basket.objects.get(user__isnull=True)
    basket.lines.all().delete()
    for item, quantity in lines:
        key = "product" if hasattr(item, "category_id") else "meal_kit"
        BasketLine.objects.create(
            basket=basket, quantity=quantity, price_seen_kes=item.price_kes, **{key: item}
        )
    return client


def _account_with(user, lines):
    basket, _ = Basket.objects.get_or_create(user=user)
    for item, quantity in lines:
        key = "product" if hasattr(item, "category_id") else "meal_kit"
        BasketLine.objects.create(
            basket=basket, quantity=quantity, price_seen_kes=item.price_kes, **{key: item}
        )


def _merged(client, user):
    client.force_login(user)
    body = client.get(BASKET).json()
    notice = next((w for w in body["warnings"] if w["code"] == "basket_merged"), None)
    return body, notice


def test_r1_combined_line_is_capped_at_stock():
    """(a) account 10 + guest 5 at stock 3 -> 3, reported as capped."""
    user = UserFactory()
    item = product(stock=3)
    _account_with(user, [(item, 10)])
    body, notice = _merged(_guest_with([(item, 5)]), user)
    (line,) = body["lines"]
    assert line["quantity"] == 3 and line["warnings"] == []
    assert notice["lines_combined"] == 1 and notice["quantity_capped"] == 1


def test_r1_guest_only_line_above_stock_is_capped():
    """(b) a guest line above stock moves across at the stock level."""
    user = UserFactory()
    item = product(stock=5)
    body, notice = _merged(_guest_with([(item, 8)]), user)
    (line,) = body["lines"]
    assert line["quantity"] == 5
    assert notice["lines_added"] == 1 and notice["quantity_capped"] == 1


def test_r1_kit_and_product_overlap_never_above_stock():
    """(c) the account's kit uses the product's stock; merged lines never exceed it."""
    user = UserFactory()
    meal_kit = kit(parts=((2, 6),))  # 2 units of one product per kit, 6 in stock
    part = meal_kit.items.first().product
    _account_with(user, [(meal_kit, 2), (part, 1)])  # demand 5 of 6
    body, notice = _merged(_guest_with([(part, 3)]), user)
    quantities = {ln["kind"]: ln["quantity"] for ln in body["lines"]}
    assert quantities == {"meal_kit": 2, "product": 2}  # 1 + 3 capped to 6 - 4
    demand = 2 * quantities["meal_kit"] + quantities["product"]
    assert demand <= 6
    assert notice["quantity_capped"] == 1


def test_r1_moved_line_counts_the_account_kits():
    user = UserFactory()
    meal_kit = kit(parts=((2, 6),))
    part = meal_kit.items.first().product
    _account_with(user, [(meal_kit, 2)])  # demand 4 of 6
    body, _ = _merged(_guest_with([(part, 5)]), user)
    product_line = next(ln for ln in body["lines"] if ln["kind"] == "product")
    assert product_line["quantity"] == 2


def test_r1_sold_out_line_is_kept_flagged_and_not_counted():
    """(d) sold out: the line stays (larger quantity), is unavailable and counts 0."""
    user = UserFactory()
    gone = product(stock=0)
    both = product(stock=0)
    _account_with(user, [(both, 2)])
    body, notice = _merged(_guest_with([(gone, 3), (both, 4)]), user)
    by_slug = {ln["product"]["slug"]: ln for ln in body["lines"]}
    assert by_slug[gone.slug]["quantity"] == 3
    assert by_slug[both.slug]["quantity"] == 4
    for line in by_slug.values():
        assert line["is_available"] is False and line["counted_quantity"] == 0
    assert body["subtotal_kes"] == 0


def test_r1_capped_is_not_reported_when_nothing_was_lowered():
    user = UserFactory()
    item = product(stock=20)
    _account_with(user, [(item, 2)])
    _, notice = _merged(_guest_with([(item, 3)]), user)
    assert notice["quantity_capped"] == 0 and notice["lines_combined"] == 1


# --- Stage B R-2 / R-3: every kind of change restarts the 30 days -------------------------


@pytest.mark.parametrize("change", ["add", "patch", "remove", "zone", "review"])
def test_r2_basket_changed_on_day_20_survives_a_purge_on_day_45(monkeypatch, change):
    from datetime import timedelta

    from django.core.management import call_command
    from django.utils import timezone

    start = timezone.now()
    client = Client()
    keep, other = product(stock=50), product(stock=50)
    add(client, keep, 2)
    add(client, other, 1)
    zone = DeliveryZoneFactory()
    line_id = next(
        ln["id"] for ln in client.get(BASKET).json()["lines"] if ln["product"]["slug"] == other.slug
    )
    monkeypatch.setattr(timezone, "now", lambda: start + timedelta(days=20))
    response = {
        "add": lambda: add(client, keep, 1),
        "patch": lambda: patch(client, line_id, 3),
        "remove": lambda: client.delete(f"{LINES}/{line_id}"),
        "zone": lambda: client.put(
            f"{BASKET}/zone", {"zone": zone.slug}, content_type="application/json"
        ),
        "review": lambda: client.post(f"{BASKET}/review"),
    }[change]()
    assert response.status_code == 200
    monkeypatch.setattr(timezone, "now", lambda: start + timedelta(days=45))
    call_command("purge_guest_baskets")
    body = client.get(BASKET).json()  # session still valid on day 45
    assert any(ln["product"]["slug"] == keep.slug for ln in body["lines"])
    assert Basket.objects.filter(user__isnull=True).count() == 1


def test_r3_a_later_session_save_does_not_move_the_guest_expiry(monkeypatch):
    """R-3: e.g. a sign-in code request on day 10 saves the session but is not a
    basket change: the absolute expiry set on day 0 stays."""
    from datetime import timedelta

    from django.utils import timezone

    start = timezone.now()
    client = Client()
    add(client, product())
    before = _session_row(client).expire_date
    monkeypatch.setattr(timezone, "now", lambda: start + timedelta(days=10))
    response = client.post(
        "/_allauth/browser/v1/auth/code/request",
        {"phone": "+254799000123"},
        content_type="application/json",
        headers={"X-Turnstile-Token": "t"},
    )
    assert response.status_code == 401  # a code is pending: the session was saved
    assert _session_row(client).expire_date == before


# --- Stage B re-review SB-1: in stock, but the customer's other lines use it all ----------


def _demand_of(body, part_slug):
    total = 0
    for ln in body["lines"]:
        if ln["kind"] == "product" and ln["product"]["slug"] == part_slug:
            total += ln["quantity"]
        elif ln["kind"] == "meal_kit":
            total += ln["quantity"] * sum(
                it["quantity"]
                for it in ln["meal_kit"]["items"]
                if it["product"]["slug"] == part_slug
            )
    return total


@pytest.mark.parametrize("per_kit", [1, 2])
def test_sb1_guest_kit_is_not_moved_when_the_account_uses_all_stock(per_kit):
    """S10/S1: account P 40 at stock 40 + guest kit using P: the kit is listed as
    not merged, the basket never asks for more than 40."""
    user = UserFactory()
    meal_kit = kit(parts=((per_kit, 40),))
    part = meal_kit.items.first().product
    _account_with(user, [(part, 40)])
    body, notice = _merged(_guest_with([(meal_kit, 5)]), user)
    assert _demand_of(body, part.slug) == 40
    assert notice["lines_not_merged"] == 1
    assert notice["items_not_merged"][0]["slug"] == meal_kit.slug
    (line,) = body["lines"]
    assert line["counted_quantity"] == 40 and line["warnings"] == []


def test_sb1_combined_line_is_never_raised_when_other_lines_use_the_stock():
    """S2: account kit uses all 6 + account P 1 + guest P 20 -> P stays 1, capped."""
    user = UserFactory()
    meal_kit = kit(parts=((2, 6),))
    part = meal_kit.items.first().product
    _account_with(user, [(meal_kit, 3), (part, 1)])
    body, notice = _merged(_guest_with([(part, 20)]), user)
    product_line = next(ln for ln in body["lines"] if ln["kind"] == "product")
    assert product_line["quantity"] == 1
    assert notice["quantity_capped"] == 1


def test_sb1_competing_guest_kits_stay_within_stock():
    """S6: two guest kits competing for one product never exceed its stock."""
    user = UserFactory()
    first = kit(parts=((2, 6),))
    part = first.items.first().product
    second = MealKitFactory(price_kes=250)
    MealKitItemFactory(meal_kit=second, product=part, quantity=2)
    body, notice = _merged(_guest_with([(first, 3), (second, 3)]), user)
    assert _demand_of(body, part.slug) <= 6
    assert notice["lines_not_merged"] == 1


def test_sb1_older_guest_line_never_takes_stock_from_the_customer():
    """S12: the customer's own line keeps all it can count after the merge."""
    user = UserFactory()
    meal_kit = kit(parts=((1, 40),))
    part = meal_kit.items.first().product
    client = _guest_with([(meal_kit, 5)])  # created before the account line
    _account_with(user, [(part, 40)])
    body, notice = _merged(client, user)
    (line,) = body["lines"]
    assert line["kind"] == "product" and line["counted_quantity"] == 40
    assert notice["lines_not_merged"] == 1


# --- Phase 6 RB-1 / RB-2: merged lines never take the customer's own stock ---------
# The basket counts stock line by line, oldest first. A guest line keeps its
# own (older) created_at when it moves, so without RB-1 it is counted before
# the customer's lines and can take their stock later (restock, stock count).


def _rb1_setup(user, guest_lines, account_lines):
    """Guest lines are created first, so they are older than the account's."""
    guest = _guest_with(guest_lines)
    _account_with(user, account_lines)
    return guest


def _line(body, kind):
    return next(ln for ln in body["lines"] if ln["kind"] == kind)


def test_rb1_restocked_kit_part_does_not_take_the_customers_stock():
    """Review RB-1 exactly: kit with a sold-out part moves (unavailable); after
    that part is restocked, the customer's own line still keeps its units."""
    user = UserFactory()
    meal_kit = kit(parts=((1, 2), (1, 0)))  # shared part: 2 in stock; other part sold out
    shared, sold_out = (ki.product for ki in meal_kit.items.order_by("id"))
    client = _rb1_setup(user, [(meal_kit, 1)], [(shared, 2)])
    body, _notice = _merged(client, user)
    assert _line(body, "meal_kit")["is_available"] is False
    StockLevel.objects.filter(product=sold_out).update(quantity_available=5)
    body = client.get(BASKET).json()
    mine = _line(body, "product")
    assert mine["counted_quantity"] == 2 and mine["warnings"] == []
    moved = _line(body, "meal_kit")
    assert moved["counted_quantity"] == 0
    assert [w["code"] for w in moved["warnings"]] == ["limited_stock"]


def test_rb1_stock_falling_after_the_merge_shortens_the_moved_line_not_the_customers():
    """Same class without a sold-out part: the moved kit took the 1 unit left;
    when a stock count lowers the shared part, the moved line loses, not the
    customer's older line. (A per-part check at merge time alone misses this.)"""
    user = UserFactory()
    meal_kit = kit(parts=((1, 3), (1, 5)))
    shared = meal_kit.items.order_by("id").first().product
    client = _rb1_setup(user, [(meal_kit, 1)], [(shared, 2)])
    body, notice = _merged(client, user)
    assert notice["lines_added"] == 1 and _line(body, "meal_kit")["counted_quantity"] == 1
    StockLevel.objects.filter(product=shared).update(quantity_available=2)
    body = client.get(BASKET).json()
    assert _line(body, "product")["counted_quantity"] == 2
    assert _line(body, "meal_kit")["counted_quantity"] == 0


def test_rb1_moved_lines_come_after_the_customers_lines_in_their_own_order():
    user = UserFactory()
    first, second, own = product(stock=9), product(stock=9), product(stock=9)
    client = _rb1_setup(user, [(first, 1), (second, 1)], [(own, 1)])
    body, _notice = _merged(client, user)
    slugs = [ln["product"]["slug"] for ln in body["lines"]]
    assert slugs == [own.slug, first.slug, second.slug]


def test_rb1_a_combined_line_keeps_the_customers_place():
    user = UserFactory()
    own, shared = product(stock=9), product(stock=9)
    client = _rb1_setup(user, [(shared, 1)], [(shared, 1), (own, 1)])
    body, notice = _merged(client, user)
    assert notice["lines_combined"] == 1
    assert [ln["product"]["slug"] for ln in body["lines"]] == [shared.slug, own.slug]


@pytest.mark.parametrize(("guest_quantity", "capped"), [(4, False), (5, True)])
def test_rb2_moved_line_at_stock_and_stock_plus_one(guest_quantity, capped):
    """RB-2: a guest-only line of exactly stock moves whole; stock + 1 moves at stock."""
    user = UserFactory()
    item = product(stock=4)
    body, notice = _merged(_guest_with([(item, guest_quantity)]), user)
    (line,) = body["lines"]
    assert line["quantity"] == 4 and line["counted_quantity"] == 4
    assert line["warnings"] == []
    assert notice["lines_added"] == 1
    assert notice["quantity_capped"] == (1 if capped else 0)


def test_rb2_moved_line_stock_plus_one_after_the_customers_kit():
    """Stock + 1 of what the customer's kit leaves: capped to what is left."""
    user = UserFactory()
    meal_kit = kit(parts=((2, 7),))
    part = meal_kit.items.first().product
    client = _rb1_setup(user, [(part, 4)], [(meal_kit, 2)])  # kit uses 4 of 7, 3 left
    body, notice = _merged(client, user)
    moved = _line(body, "product")
    assert moved["quantity"] == 3 and moved["counted_quantity"] == 3
    assert _line(body, "meal_kit")["counted_quantity"] == 2
    assert notice["quantity_capped"] == 1


def test_rb1_moved_line_goes_last_even_if_the_customers_line_looks_newer():
    """A customer line stamped ahead (another server's clock) still comes before
    the moved line, and keeps its units when stock falls."""
    from datetime import timedelta

    from django.utils import timezone

    user = UserFactory()
    meal_kit = kit(parts=((1, 3), (1, 5)))
    shared = meal_kit.items.order_by("id").first().product
    client = _rb1_setup(user, [(meal_kit, 1)], [(shared, 2)])
    BasketLine.objects.filter(basket__user=user).update(
        created_at=timezone.now() + timedelta(minutes=5)
    )
    body, _notice = _merged(client, user)
    assert [ln["kind"] for ln in body["lines"]] == ["product", "meal_kit"]
    StockLevel.objects.filter(product=shared).update(quantity_available=2)
    body = client.get(BASKET).json()
    assert _line(body, "product")["counted_quantity"] == 2
    assert _line(body, "meal_kit")["counted_quantity"] == 0


def test_rb1_restocked_moved_product_line_does_not_take_the_customers_kit_units():
    """Sold-out plain product moves (kept, unavailable); after restock it counts
    only what the customer's kit leaves."""
    user = UserFactory()
    meal_kit = kit(parts=((2, 0),))
    part = meal_kit.items.first().product
    client = _rb1_setup(user, [(part, 3)], [(meal_kit, 1)])
    body, _notice = _merged(client, user)
    StockLevel.objects.filter(product=part).update(quantity_available=4)
    body = client.get(BASKET).json()
    assert _line(body, "meal_kit")["counted_quantity"] == 1
    assert _line(body, "product")["counted_quantity"] == 2
