"""Read-only basket view for staff (support questions). Staff cannot edit baskets."""

from django.contrib import admin

from .models import Basket, BasketLine


class BasketLineInline(admin.TabularInline):
    model = BasketLine
    fields = ("product", "meal_kit", "quantity", "price_seen_kes", "updated_at")
    readonly_fields = fields
    extra = 0
    can_delete = False

    def has_add_permission(self, request, obj=None) -> bool:
        return False


@admin.register(Basket)
class BasketAdmin(admin.ModelAdmin):
    list_display = ("public_id", "owner", "zone", "updated_at")
    list_filter = ("zone",)
    list_select_related = ("user", "zone")
    # Search by the internal id only: no phone-number search on baskets.
    search_fields = ("public_id",)
    fields = ("public_id", "user", "zone", "created_at", "updated_at")
    readonly_fields = fields
    inlines = [BasketLineInline]
    ordering = ("-updated_at",)

    @admin.display(description="Owner")
    def owner(self, obj: Basket) -> str:
        return "Customer" if obj.user_id else "Guest"

    def has_add_permission(self, request) -> bool:
        return False

    def has_change_permission(self, request, obj=None) -> bool:
        return False

    def has_delete_permission(self, request, obj=None) -> bool:
        return False
