"""Read-side queries for the public catalogue API.

Each function returns a queryset with everything the serializer needs loaded
in a fixed number of queries (no query per product). Only active products in
active categories are public.
"""

from django.contrib.postgres.search import TrigramSimilarity, TrigramWordSimilarity
from django.db.models import Prefetch, Q, QuerySet
from django.db.models.functions import Greatest

from .models import Category, MealKit, MealKitItem, Product, ProductImage

# Word similarity at or above this counts as a match. 0.4 keeps small typos
# ("sukma" -> Sukuma wiki 0.5, "avocdo" -> avocados 0.57) and drops look-alikes
# ("nyanya" -> "Kenya tea" 0.33, "mayai" -> "Majani ya chai" 0.33), measured on
# the design's product names with pg_trgm.
SEARCH_SIMILARITY = 0.4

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
    products = _public_products().prefetch_related(
        Prefetch("images", queryset=ProductImage.objects.order_by("sort_order", "id"))
    )
    if category:
        products = products.filter(category__slug=category)
    if q:
        products = products.annotate(
            # Best word match in either name decides whether it matches...
            search_rank=Greatest(
                TrigramWordSimilarity(q, "name_en"), TrigramWordSimilarity(q, "name_sw")
            ),
            # ...and whole-name similarity breaks ties ("kale" before "kale mix").
            search_closeness=Greatest(
                TrigramSimilarity("name_en", q), TrigramSimilarity("name_sw", q)
            ),
        ).filter(
            Q(name_en__icontains=q)
            | Q(name_sw__icontains=q)
            | Q(search_rank__gte=SEARCH_SIMILARITY)
        )
        if ordering == "featured":
            return products.order_by("-search_rank", "-search_closeness", *ORDERINGS["featured"])
    return products.order_by(*ORDERINGS[ordering])


def product_detail() -> QuerySet[Product]:
    return _public_products().prefetch_related(
        Prefetch("images", queryset=ProductImage.objects.order_by("sort_order", "id"))
    )


def meal_kits() -> QuerySet[MealKit]:
    items = MealKitItem.objects.select_related(
        "product", "product__category", "product__stock_level"
    ).order_by("sort_order", "id")
    return (
        MealKit.objects.filter(is_active=True, items__isnull=False)
        .distinct()
        .prefetch_related(Prefetch("items", queryset=items))
        .order_by("sort_order", "name_en", "id")
    )
