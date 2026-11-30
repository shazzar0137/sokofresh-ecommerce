"""Django admin for the catalogue (ADR-0008: Django admin is the staff tool).

Made for non-developers: plain labels, search, filters, prices editable in the
list, slugs fixed once saved, and image previews. Products are hidden by
unticking "active", not deleted (orders will keep pointing at them).
"""

from django.contrib import admin
from django.db.models import Count
from django.urls import reverse
from django.utils.html import format_html

from .models import Category, MealKit, MealKitItem, Product, ProductImage, Source


class SlugLockedOnChangeMixin:
    """The slug is typed (or filled from the name) once, then read-only (D-018)."""

    def get_readonly_fields(self, request, obj=None):
        fields = tuple(super().get_readonly_fields(request, obj))
        return (*fields, "slug") if obj is not None else fields

    def get_prepopulated_fields(self, request, obj=None):
        return {} if obj is not None else dict(self.prepopulated_fields)


@admin.register(Category)
class CategoryAdmin(SlugLockedOnChangeMixin, admin.ModelAdmin):
    list_display = ("name_en", "name_sw", "slug", "sort_order", "is_active", "product_count")
    list_editable = ("sort_order", "is_active")
    list_filter = ("is_active",)
    search_fields = ("name_en", "name_sw", "slug")
    prepopulated_fields = {"slug": ("name_sw",)}
    readonly_fields = ("created_at", "updated_at")

    def get_queryset(self, request):
        return super().get_queryset(request).annotate(_product_count=Count("products"))

    @admin.display(description="Products", ordering="_product_count")
    def product_count(self, obj: Category) -> int:
        return obj._product_count

    def has_delete_permission(self, request, obj=None) -> bool:
        # A category with products cannot be deleted (PROTECT); hide it instead.
        if obj is not None and obj.products.exists():
            return False
        return super().has_delete_permission(request, obj)


@admin.register(Source)
class SourceAdmin(SlugLockedOnChangeMixin, admin.ModelAdmin):
    list_display = ("name", "kind", "location", "county", "is_active")
    list_filter = ("kind", "is_active", "county")
    search_fields = ("name", "location", "county", "slug")
    prepopulated_fields = {"slug": ("name",)}
    readonly_fields = ("created_at", "updated_at")
    fieldsets = (
        (None, {"fields": ("name", "slug", "kind", "is_active")}),
        ("Shown to customers", {"fields": ("location", "county", "story")}),
        (
            "Staff only (never shown on the website)",
            {"fields": ("contact_name", "contact_phone", "contact_notes")},
        ),
        ("Dates", {"fields": ("created_at", "updated_at")}),
    )


def _thumbnail(file, alt: str):
    if not file:
        return "—"
    return format_html(
        '<img src="{}" alt="{}" style="max-height:80px;max-width:120px;border-radius:4px">',
        file.url,
        alt,
    )


class ProductImageInline(admin.TabularInline):
    model = ProductImage
    extra = 0
    fields = ("preview", "image", "alt_text", "sort_order")
    readonly_fields = ("preview",)

    @admin.display(description="Preview")
    def preview(self, obj: ProductImage):
        return _thumbnail(obj.image, obj.alt_text)


@admin.register(Product)
class ProductAdmin(SlugLockedOnChangeMixin, admin.ModelAdmin):
    list_display = (
        "name_en",
        "name_sw",
        "category",
        "unit_label",
        "price_kes",
        "compare_at_price_kes",
        "discount",
        "stock",
        "is_active",
        "is_demo",
    )
    list_display_links = ("name_en",)
    # Prices change during the day (B-7): edit them straight from the list.
    list_editable = ("price_kes", "compare_at_price_kes", "is_active")
    list_filter = ("is_active", "category", "is_demo", "source")
    list_select_related = ("category", "stock_level")
    search_fields = ("name_en", "name_sw", "slug", "origin_label")
    autocomplete_fields = ("source",)
    prepopulated_fields = {"slug": ("name_en",)}
    readonly_fields = ("discount", "stock", "is_demo", "created_at", "updated_at")
    inlines = (ProductImageInline,)
    list_per_page = 50
    fieldsets = (
        (None, {"fields": ("name_en", "name_sw", "slug", "category", "is_active")}),
        ("Price (whole shillings)", {"fields": ("price_kes", "compare_at_price_kes", "discount")}),
        (
            "Details",
            {"fields": ("unit_label", "origin_label", "source", "tile_tone", "sort_order")},
        ),
        ("Description", {"fields": ("description_en", "description_sw"), "classes": ("collapse",)}),
        ("Stock", {"fields": ("stock",)}),
        ("Record", {"fields": ("is_demo", "created_at", "updated_at")}),
    )

    @admin.display(description="Save %")
    def discount(self, obj: Product) -> str:
        percent = obj.discount_percent
        return f"{percent}%" if percent else "—"

    @admin.display(description="Stock")
    def stock(self, obj: Product):
        level = getattr(obj, "stock_level", None)
        if level is None or obj.pk is None:
            return "—"
        url = reverse("admin:inventory_stocklevel_change", args=[level.pk])
        return format_html('<a href="{}">{} (adjust)</a>', url, level.quantity_available)

    def has_delete_permission(self, request, obj=None) -> bool:
        # Untick "active" instead; deletion would break history (PROTECT).
        return False


class MealKitItemInline(admin.TabularInline):
    model = MealKitItem
    extra = 1
    autocomplete_fields = ("product",)
    fields = ("product", "quantity", "sort_order")


@admin.register(MealKit)
class MealKitAdmin(SlugLockedOnChangeMixin, admin.ModelAdmin):
    list_display = ("name_en", "price_kes", "separate_total", "saving", "is_active", "is_demo")
    list_editable = ("price_kes", "is_active")
    list_filter = ("is_active", "is_demo")
    search_fields = ("name_en", "name_sw", "slug")
    prepopulated_fields = {"slug": ("name_en",)}
    readonly_fields = (
        "image_preview",
        "separate_total",
        "saving",
        "is_demo",
        "created_at",
        "updated_at",
    )
    inlines = (MealKitItemInline,)
    fieldsets = (
        (None, {"fields": ("name_en", "name_sw", "slug", "is_active")}),
        ("Price (whole shillings)", {"fields": ("price_kes", "separate_total", "saving")}),
        ("Image", {"fields": ("image_preview", "image", "image_alt_text", "tile_tone")}),
        ("Description", {"fields": ("description_en", "description_sw"), "classes": ("collapse",)}),
        ("Record", {"fields": ("sort_order", "is_demo", "created_at", "updated_at")}),
    )

    def get_queryset(self, request):
        return super().get_queryset(request).prefetch_related("items__product")

    @admin.display(description="Separate total (KES)")
    def separate_total(self, obj: MealKit) -> int | str:
        if obj.pk is None:
            return "—"
        return sum(item.product.price_kes * item.quantity for item in obj.items.all())

    @admin.display(description="Saving (KES)")
    def saving(self, obj: MealKit) -> int | str:
        total = self.separate_total(obj)
        if not isinstance(total, int):
            return total
        return total - obj.price_kes

    @admin.display(description="Preview")
    def image_preview(self, obj: MealKit):
        return _thumbnail(obj.image, obj.image_alt_text)
