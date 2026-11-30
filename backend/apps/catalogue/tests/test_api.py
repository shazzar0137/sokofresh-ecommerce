"""Public catalogue API: shapes, rules, search, filters, pagination, errors, queries."""

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.catalogue.tests.factories import (
    CategoryFactory,
    MealKitFactory,
    MealKitItemFactory,
    ProductFactory,
    ProductImageFactory,
    SourceFactory,
)
from apps.inventory import services
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db

API = "/api/v1"


@pytest.fixture
def api(client):
    return client


def _data_queries(context) -> list[str]:
    """Queries other than the rate-limit counter (database cache) bookkeeping."""
    return [
        q["sql"]
        for q in context.captured_queries
        if "sokofresh_cache" not in q["sql"] and "SAVEPOINT" not in q["sql"]
    ]


def _get(api, path, **params):
    response = api.get(f"{API}{path}", params)
    return response, response.json()


# --- Categories --------------------------------------------------------------------


def test_categories_list_active_only_in_order(api):
    CategoryFactory(slug="matunda", name_en="Fruit", name_sw="Matunda", sort_order=2)
    CategoryFactory(slug="mboga", name_en="Vegetables", name_sw="Mboga", sort_order=1)
    CategoryFactory(slug="hidden", is_active=False)
    response, body = _get(api, "/categories")
    assert response.status_code == 200
    assert body == [
        {"slug": "mboga", "name_en": "Vegetables", "name_sw": "Mboga"},
        {"slug": "matunda", "name_en": "Fruit", "name_sw": "Matunda"},
    ]


def test_empty_catalogue(api):
    assert _get(api, "/categories")[1] == []
    response, body = _get(api, "/products")
    assert response.status_code == 200
    assert body == {"count": 0, "next": None, "previous": None, "results": []}
    assert _get(api, "/meal-kits")[1]["results"] == []
    assert _get(api, "/delivery-zones")[1] == []


# --- Products ----------------------------------------------------------------------


def test_product_summary_shape_and_values(api):
    source = SourceFactory(slug="kinangop-farm", name="Kinangop Farm", kind="farm")
    product = ProductFactory(
        slug="sukuma-wiki",
        name_en="Sukuma wiki bunch",
        name_sw="Sukuma wiki",
        origin_label="Kinangop",
        unit_label="bunch",
        price_kes=30,
        compare_at_price_kes=50,
        source=source,
        tile_tone="green",
        category=CategoryFactory(slug="mboga", name_en="Vegetables", name_sw="Mboga"),
    )
    ProductImageFactory(product=product, alt_text="Second", sort_order=2)
    ProductImageFactory(product=product, alt_text="Main", sort_order=1)
    services.set_stock(product, 50)
    item = _get(api, "/products")[1]["results"][0]
    assert item.pop("image")["alt_text"] == "Main"
    assert item == {
        "slug": "sukuma-wiki",
        "name_en": "Sukuma wiki bunch",
        "name_sw": "Sukuma wiki",
        "unit_label": "bunch",
        "origin_label": "Kinangop",
        "price_kes": 30,
        "compare_at_price_kes": 50,
        "discount_percent": 40,
        "category": {"slug": "mboga", "name_en": "Vegetables", "name_sw": "Mboga"},
        "source": {"slug": "kinangop-farm", "name": "Kinangop Farm", "kind": "farm"},
        "stock": {"status": "in_stock", "quantity_left": None},
        "tile_tone": "green",
        "is_demo": False,
    }


def test_image_urls_are_absolute_with_dimensions(api):
    product = ProductFactory()
    ProductImageFactory(product=product)
    image = _get(api, "/products")[1]["results"][0]["image"]
    assert image["url"].startswith("http://testserver/media/products/")
    assert (image["width"], image["height"]) == (40, 30)


def test_blank_optional_texts_are_null(api):
    ProductFactory(name_sw="", origin_label="", tile_tone="")
    item = _get(api, "/products")[1]["results"][0]
    assert item["name_sw"] is None and item["origin_label"] is None and item["tile_tone"] is None
    assert item["image"] is None and item["source"] is None and item["discount_percent"] is None


def test_inactive_products_and_products_in_hidden_categories_are_not_listed(api):
    ProductFactory(slug="visible")
    ProductFactory(slug="inactive", is_active=False)
    ProductFactory(slug="in-hidden", category=CategoryFactory(is_active=False))
    slugs = [p["slug"] for p in _get(api, "/products")[1]["results"]]
    assert slugs == ["visible"]
    for slug in ("inactive", "in-hidden", "missing"):
        response, body = _get(api, f"/products/{slug}")
        assert response.status_code == 404
        assert response["Content-Type"] == "application/problem+json"
        assert body["code"] == "not_found"


def test_inactive_source_is_hidden(api):
    ProductFactory(source=SourceFactory(is_active=False))
    assert _get(api, "/products")[1]["results"][0]["source"] is None


@pytest.mark.parametrize(
    ("quantity", "store_threshold", "own", "expected"),
    [
        (0, 10, None, {"status": "out_of_stock", "quantity_left": None}),
        (9, 10, None, {"status": "low", "quantity_left": 9}),
        (10, 10, None, {"status": "low", "quantity_left": 10}),
        (11, 10, None, {"status": "in_stock", "quantity_left": None}),
        (3, 0, None, {"status": "in_stock", "quantity_left": None}),
        (3, 0, 5, {"status": "low", "quantity_left": 3}),
    ],
)
def test_stock_presentation(api, quantity, store_threshold, own, expected):
    settings_row = StoreSettings.load()
    settings_row.low_stock_threshold = store_threshold
    settings_row.save()
    product = ProductFactory()
    if quantity:
        services.set_stock(product, quantity)
    if own is not None:
        product.stock_level.low_stock_threshold = own
        product.stock_level.save()
    assert _get(api, "/products")[1]["results"][0]["stock"] == expected


def test_out_of_stock_products_are_still_listed(api):
    ProductFactory()
    assert _get(api, "/products")[1]["count"] == 1


def test_exact_stock_is_not_revealed_unless_low(api):
    product = ProductFactory()
    services.set_stock(product, 500)
    body = _get(api, f"/products/{product.slug}")[1]
    assert "500" not in str(body)


def test_price_change_is_visible_immediately(api):
    product = ProductFactory(price_kes=100)
    assert _get(api, f"/products/{product.slug}")[1]["price_kes"] == 100
    product.price_kes = 120
    product.save()
    assert _get(api, f"/products/{product.slug}")[1]["price_kes"] == 120


def test_product_detail_includes_description_images_and_public_source_only(api):
    source = SourceFactory(story="Family farm", location="Kinangop", county="Nyandarua")
    product = ProductFactory(source=source, description_en="Fresh", description_sw="")
    ProductImageFactory(product=product, alt_text="One", sort_order=1)
    ProductImageFactory(product=product, alt_text="Two", sort_order=2)
    response, body = _get(api, f"/products/{product.slug}")
    assert response.status_code == 200
    assert body["description_en"] == "Fresh" and body["description_sw"] is None
    assert [i["alt_text"] for i in body["images"]] == ["One", "Two"]
    assert body["source"] == {
        "slug": source.slug,
        "name": source.name,
        "kind": "farm",
        "location": "Kinangop",
        "county": "Nyandarua",
        "story": "Family farm",
    }
    text = response.content.decode()
    for private in ("Private Contact", "+254700000999", "Staff-only note", "contact"):
        assert private not in text


def test_filter_by_category(api):
    mboga = CategoryFactory(slug="mboga")
    ProductFactory(slug="kale", category=mboga)
    ProductFactory(slug="mango", category=CategoryFactory(slug="matunda"))
    assert [p["slug"] for p in _get(api, "/products", category="mboga")[1]["results"]] == ["kale"]
    assert _get(api, "/products", category="nyama")[1]["results"] == []


@pytest.mark.parametrize(
    "params",
    [
        {"category": "Not A Slug"},
        {"category": "mbogA!"},
        {"category": "mboga-"},
        {"category": "x" * 81},
        {"q": "x" * 101},
        {"q": "kale\x00"},
        {"ordering": "price; DROP TABLE"},
        {"ordering": "id"},
    ],
)
def test_invalid_query_parameters_are_422(api, params):
    response, body = _get(api, "/products", **params)
    assert response.status_code == 422
    assert body["code"] == "validation_error"
    assert body["errors"][0]["field"] in params


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ("sukuma", ["sukuma"]),
        ("SUKUMA", ["sukuma"]),
        ("nyanya", ["tomatoes"]),  # Swahili name
        ("tomato", ["tomatoes"]),  # English name
        ("sukma", ["sukuma"]),  # small spelling difference
        ("tomatos", ["tomatoes"]),
        ("unga", ["maize-flour", "wheat-flour"]),
        ("chapo", ["wheat-flour"]),  # "Unga wa chapati"
        ("  sukuma  ", ["sukuma"]),
        ("zzzzqqq", []),
        ("100%", []),  # LIKE wildcards are escaped
        ("_", []),
    ],
)
def test_search_english_and_swahili(api, query, expected):
    ProductFactory(slug="sukuma", name_en="Sukuma wiki bunch", name_sw="Sukuma wiki")
    ProductFactory(slug="tomatoes", name_en="Tomatoes 1kg", name_sw="Nyanya")
    ProductFactory(slug="maize-flour", name_en="Maize flour 2kg", name_sw="Unga wa ugali")
    ProductFactory(slug="wheat-flour", name_en="Wheat flour 2kg", name_sw="Unga wa chapati")
    slugs = sorted(p["slug"] for p in _get(api, "/products", q=query)[1]["results"])
    assert slugs == sorted(expected)


@pytest.mark.parametrize(("query", "unwanted"), [("nyanya", "tea"), ("mayai", "tea")])
def test_search_does_not_match_look_alike_words(api, query, unwanted):
    ProductFactory(slug="tea", name_en="Kenya tea 250g", name_sw="Majani ya chai")
    assert unwanted not in [p["slug"] for p in _get(api, "/products", q=query)[1]["results"]]


def test_empty_category_and_ordering_mean_the_defaults(api):
    ProductFactory()
    assert _get(api, "/products", category="", ordering="")[1]["count"] == 1


def test_empty_search_returns_everything(api):
    ProductFactory()
    ProductFactory()
    assert _get(api, "/products", q="")[1]["count"] == 2


def test_search_ranks_the_best_match_first(api):
    ProductFactory(
        slug="kale-mix", name_en="Kale and spinach mix", name_sw="Mchanganyiko", sort_order=0
    )
    ProductFactory(slug="kale", name_en="Kale", name_sw="Sukuma", sort_order=9)
    assert _get(api, "/products", q="kale")[1]["results"][0]["slug"] == "kale"


def test_search_and_category_combine(api):
    mboga = CategoryFactory(slug="mboga")
    ProductFactory(slug="kale", name_en="Kale", category=mboga)
    ProductFactory(slug="kale-chips", name_en="Kale chips", category=CategoryFactory(slug="snacks"))
    results = _get(api, "/products", q="kale", category="mboga")[1]["results"]
    assert [p["slug"] for p in results] == ["kale"]


def test_ordering(api):
    ProductFactory(slug="b", name_en="Beta", price_kes=300)
    ProductFactory(slug="a", name_en="Alpha", price_kes=200)
    ProductFactory(slug="c", name_en="Gamma", price_kes=100)
    order = lambda o: [p["slug"] for p in _get(api, "/products", ordering=o)[1]["results"]]  # noqa: E731
    assert order("price") == ["c", "a", "b"]
    assert order("-price") == ["b", "a", "c"]
    assert order("name") == ["a", "b", "c"]


def test_featured_order_follows_category_then_product_sort_order(api):
    first = CategoryFactory(slug="first", sort_order=1)
    second = CategoryFactory(slug="second", sort_order=2)
    ProductFactory(slug="s1", category=second, sort_order=0)
    ProductFactory(slug="f2", category=first, sort_order=2)
    ProductFactory(slug="f1", category=first, sort_order=1)
    assert [p["slug"] for p in _get(api, "/products")[1]["results"]] == ["f1", "f2", "s1"]


def test_pagination(api):
    category = CategoryFactory()
    for i in range(30):
        ProductFactory(slug=f"p{i:02d}", name_en=f"P{i:02d}", category=category)
    body = _get(api, "/products")[1]
    assert body["count"] == 30 and len(body["results"]) == 24 and body["next"]
    body = _get(api, "/products", page=2)[1]
    assert len(body["results"]) == 6 and body["next"] is None and body["previous"]
    assert len(_get(api, "/products", page_size=5)[1]["results"]) == 5
    assert len(_get(api, "/products", page_size=100)[1]["results"]) == 30


@pytest.mark.parametrize("page_size", ["0", "101", "abc", "null", "2.5", ""])
def test_invalid_page_size_is_a_422(api, page_size):
    ProductFactory()
    response, body = _get(api, "/products", page_size=page_size)
    assert response.status_code == 422
    assert body["errors"][0]["field"] == "page_size"


@pytest.mark.parametrize("page", ["3", "0", "abc", "-1"])
def test_invalid_page_is_a_404_problem(api, page):
    ProductFactory()
    response, body = _get(api, "/products", page=page)
    assert response.status_code == 404 and body["code"] == "not_found"


def test_product_list_uses_a_fixed_number_of_queries(api):
    category = CategoryFactory()
    for _i in range(3):
        product = ProductFactory(category=category, source=SourceFactory())
        ProductImageFactory(product=product)
        services.set_stock(product, 5)
    with CaptureQueriesContext(connection) as few:
        api.get(f"{API}/products")
    for _i in range(20):
        product = ProductFactory(category=category, source=SourceFactory())
        ProductImageFactory(product=product)
        services.set_stock(product, 5)
    with CaptureQueriesContext(connection) as many:
        api.get(f"{API}/products")
    assert len(_data_queries(many)) == len(_data_queries(few)) == 4


# --- Meal kits ---------------------------------------------------------------------


def _kit_with_items(price=300, stock=(10, 10), quantities=(1, 2), prices=(100, 150)):
    kit = MealKitFactory(slug="ugali-na-sukuma", name_en="Ugali na sukuma", price_kes=price)
    for index, (qty, stock_qty, unit_price) in enumerate(
        zip(quantities, stock, prices, strict=True)
    ):
        product = ProductFactory(slug=f"item-{index}", price_kes=unit_price)
        services.set_stock(product, stock_qty) if stock_qty else None
        MealKitItemFactory(meal_kit=kit, product=product, quantity=qty, sort_order=index)
    return kit


def test_meal_kit_prices_saving_and_items(api):
    _kit_with_items()  # separate: 100*1 + 150*2 = 400
    kit = _get(api, "/meal-kits")[1]["results"][0]
    assert kit["price_kes"] == 300
    assert kit["separate_total_kes"] == 400
    assert kit["saving_kes"] == 100
    assert kit["is_available"] is True
    assert [(i["product"]["slug"], i["quantity"], i["is_available"]) for i in kit["items"]] == [
        ("item-0", 1, True),
        ("item-1", 2, True),
    ]
    detail = _get(api, "/meal-kits/ugali-na-sukuma")[1]
    assert detail == kit


def test_kit_is_unavailable_when_an_item_is_short_of_stock(api):
    _kit_with_items(stock=(10, 1))  # needs 2 of item-1
    kit = _get(api, "/meal-kits")[1]["results"][0]
    assert kit["is_available"] is False
    assert [i["is_available"] for i in kit["items"]] == [True, False]


def test_kit_is_unavailable_when_an_item_is_inactive(api):
    kit_model = _kit_with_items()
    product = kit_model.items.first().product
    product.is_active = False
    product.save()
    kit = _get(api, "/meal-kits")[1]["results"][0]
    assert kit["is_available"] is False and kit["items"][0]["is_available"] is False


def test_kit_priced_above_separate_total_has_no_saving(api):
    _kit_with_items(price=500)
    assert _get(api, "/meal-kits")[1]["results"][0]["saving_kes"] is None


def test_inactive_and_empty_kits_are_hidden(api):
    MealKitFactory(slug="empty")
    kit = _kit_with_items()
    kit.is_active = False
    kit.save()
    assert _get(api, "/meal-kits")[1]["results"] == []
    assert api.get(f"{API}/meal-kits/empty").status_code == 404
    assert api.get(f"{API}/meal-kits/ugali-na-sukuma").status_code == 404


def test_meal_kit_list_uses_a_fixed_number_of_queries(api):
    _kit_with_items()
    with CaptureQueriesContext(connection) as few:
        api.get(f"{API}/meal-kits")
    for _n in range(5):
        kit = MealKitFactory()
        for _ in range(3):
            MealKitItemFactory(meal_kit=kit)
    with CaptureQueriesContext(connection) as many:
        api.get(f"{API}/meal-kits")
    assert len(_data_queries(many)) == len(_data_queries(few)) == 4


# --- Behaviour shared by every public endpoint ----------------------------------------

PUBLIC = ["/categories", "/products", "/meal-kits", "/store-settings", "/delivery-zones"]


@pytest.mark.parametrize("path", PUBLIC)
def test_public_endpoints_are_cacheable_and_ignore_cookies(api, path):
    response = api.get(f"{API}{path}")
    assert response.status_code == 200
    assert response["Cache-Control"] == "public, max-age=30"
    assert "Cookie" not in response.get("Vary", "")
    assert "Set-Cookie" not in response.headers


@pytest.mark.parametrize("path", PUBLIC)
@pytest.mark.parametrize("method", ["post", "put", "patch", "delete"])
def test_public_endpoints_are_read_only(api, path, method):
    response = getattr(api, method)(f"{API}{path}", {}, content_type="application/json")
    assert response.status_code == 405
    assert response.json()["code"] == "method_not_allowed"
    assert response["Cache-Control"] == "no-store"


def test_errors_are_not_cached(api):
    response = api.get(f"{API}/products/missing")
    assert response["Cache-Control"] == "no-store"


def test_signed_in_staff_get_the_same_public_data(api, admin_login, staff_user):
    product = ProductFactory()
    services.set_stock(product, 500)
    anonymous = api.get(f"{API}/products/{product.slug}").json()
    admin_login(staff_user)
    assert api.get(f"{API}/products/{product.slug}").json() == anonymous


def test_catalogue_throttle_limits_per_ip(api, monkeypatch):
    from rest_framework.throttling import SimpleRateThrottle

    monkeypatch.setattr(
        SimpleRateThrottle,
        "THROTTLE_RATES",
        {**SimpleRateThrottle.THROTTLE_RATES, "catalogue": "3/min"},
    )
    codes = [api.get(f"{API}/categories").status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]
    response = api.get(f"{API}/products")
    assert response.status_code == 429 and response.json()["code"] == "rate_limited"
    assert response["Cache-Control"] == "no-store"
