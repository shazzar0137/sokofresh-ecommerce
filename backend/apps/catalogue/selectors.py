"""Read-side queries for the public catalogue API.

Each function returns a queryset with everything the serializer needs loaded
in a fixed number of queries (no query per product). Only active products in
active categories are public.
"""

from contextlib import contextmanager

from django.contrib.postgres.search import TrigramSimilarity, TrigramWordSimilarity
from django.db import connection, transaction
from django.db.models import Case, IntegerField, Prefetch, Q, QuerySet, Value, When
from django.db.models.functions import Greatest

from .models import Category, MealKit, MealKitItem, Product, ProductImage

# Word similarity at or above this counts as a match (pg_trgm's <% operator).
# 0.45 keeps small typos ("sukma" -> Sukuma wiki 0.5, "avocdo" -> avocados 0.57)
# and drops look-alikes ("nyanya" -> "Kenya tea" 0.33, "rice" -> "Ripe bananas"
# 0.40, "chai" -> "Kienyeji chicken" 0.40), measured on the design's names.
SEARCH_SIMILARITY = 0.45
# Typo tolerance only for words of 4+ letters; shorter ones must appear as typed.
FUZZY_MIN_LENGTH = 4
# Staff-only Source columns, never loaded for public lists.
_SOURCE_PRIVATE = ("source__contact_name", "source__contact_phone", "source__contact_notes")

ORDERINGS = {
    "featured": ("category__sort_order", "sort_order", "name_en", "id"),
    "price": ("price_kes", "name_en", "id"),
    "-price": ("-price_kes", "name_en", "id"),
    "name": ("name_en", "id"),
}


def active_categories() -> QuerySet[Category]:
    return Category.objects.filter(is_active=True).order_by("sort_order", "name_en", "id")


def _public_products() -> QuerySet[Product]:
    return Product.objects.filter(is_active=True, category__is_active=True).select_related(
        "category", "source", "stock_level"
    )


def product_list(*, category: str | None, q: str | None, ordering: str) -> QuerySet[Product]:
    """Shop list, category tab and search. With ``q``, run it inside
    ``search_settings()`` so the typo-tolerance threshold applies."""
    products = (
        _public_products()
        .defer("description_en", "description_sw", "source__story", *_SOURCE_PRIVATE)
        .prefetch_related(
            Prefetch("images", queryset=ProductImage.objects.order_by("sort_order", "id"))
        )
    )
    if category:
        products = products.filter(category__slug=category)
    if q:
        # Each condition is a separate indexed lookup, combined with UNION: with OR
        # PostgreSQL misjudges the cost and scans every row (measured: 224 ms vs
        # 7 ms at 30,000 products; reviews PERF-1/DB-1).
        #   UPPER(name) LIKE '%q%'  -> product_name_*_upper_trgm   (icontains)
        #   name %> q (word match)  -> product_name_*_trgm         (typo tolerance)
        lookups = ["name_en__icontains", "name_sw__icontains"]
        if len(q) >= FUZZY_MIN_LENGTH:
            lookups += ["name_en__trigram_word_similar", "name_sw__trigram_word_similar"]
        arms = [Product.objects.filter(**{lookup: q}).values("id") for lookup in lookups]
        matching_ids = arms[0].union(*arms[1:])
        matches = Q(id__in=matching_ids)
        category_ids = list(
            Category.objects.filter(Q(name_en__icontains=q) | Q(name_sw__icontains=q)).values_list(
                "id", flat=True
            )
        )
        if category_ids:
            # product_shop_idx starts with category_id.
            matches |= Q(category_id__in=category_ids)
        products = products.filter(matches).annotate(
            # A product named like the search beats one only in a matching
            # category; a matching category beats a typo match ("nyama" = meat:
            # fish and meat before "Nyanya", tomatoes). Ranking only: the rows
            # found are the same.
            name_hit=Case(
                # FB-4: a word of the name starts with the search ("nya" ->
                # "Nyanya") beats the search inside a word ("Kenya tea").
                When(
                    Q(name_en__istartswith=q)
                    | Q(name_sw__istartswith=q)
                    | Q(name_en__icontains=f" {q}")
                    | Q(name_sw__icontains=f" {q}"),
                    then=Value(3),
                ),
                When(Q(name_en__icontains=q) | Q(name_sw__icontains=q), then=Value(2)),
                When(category_id__in=category_ids or [0], then=Value(1)),
                default=Value(0),
                output_field=IntegerField(),
            ),
            # Ranking only (not filtering): best word match first, then the
            # closest whole name ("kale" before "kale mix").
            search_rank=Greatest(
                TrigramWordSimilarity(q, "name_en"), TrigramWordSimilarity(q, "name_sw")
            ),
            search_closeness=Greatest(
                TrigramSimilarity("name_en", q), TrigramSimilarity("name_sw", q)
            ),
        )
        if ordering == "featured":
            return products.order_by(
                "-name_hit", "-search_rank", "-search_closeness", *ORDERINGS["featured"]
            )
    return products.order_by(*ORDERINGS[ordering])


@contextmanager
def search_settings():
    """Apply the search threshold for this transaction only (SET LOCAL semantics),
    which also works through a transaction-mode connection pooler."""
    with transaction.atomic(), connection.cursor() as cursor:
        cursor.execute(
            "SELECT set_config('pg_trgm.word_similarity_threshold', %s, true)",
            [str(SEARCH_SIMILARITY)],
        )
        yield


def product_detail() -> QuerySet[Product]:
    return (
        _public_products()
        .defer(*_SOURCE_PRIVATE)
        .prefetch_related(
            Prefetch("images", queryset=ProductImage.objects.order_by("sort_order", "id"))
        )
    )


def meal_kits() -> QuerySet[MealKit]:
    items = MealKitItem.objects.select_related(
        "product", "product__category", "product__stock_level"
    ).order_by("sort_order", "id")
    # A kit containing a hidden product (inactive, or in a hidden category) is
    # hidden too, so the kit cannot reveal it (reviews SEC-2, ARC-9, API-3).
    hidden = MealKitItem.objects.filter(
        Q(product__is_active=False) | Q(product__category__is_active=False)
    ).values("meal_kit_id")
    return (
        MealKit.objects.filter(is_active=True, items__isnull=False)
        .exclude(pk__in=hidden)
        .distinct()
        .prefetch_related(Prefetch("items", queryset=items))
        .order_by("sort_order", "name_en", "id")
    )
