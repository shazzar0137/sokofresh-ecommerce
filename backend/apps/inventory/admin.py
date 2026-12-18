"""Django admin for stock (B-7: staff adjust stock at any time of day).

Staff never type over the stock number. The stock page has two optional boxes,
"Counted on the shelf" (after a count; items held by open orders are subtracted)
and "Add or remove" (e.g. -3 for spoiled items), plus a reason. Saving goes
through ``apps.inventory.services``, which locks the row and writes the history.
History rows are read-only.
"""

from django import forms
from django.contrib import admin, messages
from django.db.models import Subquery, Value
from django.db.models.functions import Coalesce
from django.http import HttpResponseRedirect
from django.utils import timezone
from django.utils.html import format_html_join

from apps.store.models import StoreSettings

from . import services
from .models import StockLevel, StockMovement


class StockLevelForm(forms.ModelForm):
    set_to = forms.IntegerField(
        label="Counted on the shelf",
        required=False,
        min_value=0,
        max_value=services.MAX_STOCK,
        help_text=(
            "Count before packing. Type everything on the shelf, including items kept for "
            "open orders. Sellable stock = this count minus the held items."
        ),
    )
    change_by = forms.IntegerField(
        label="Add or remove",
        required=False,
        min_value=-services.MAX_STOCK,
        max_value=services.MAX_STOCK,
        help_text="e.g. 20 for a delivery, -3 for spoiled items.",
    )
    note = forms.CharField(
        label="Reason",
        required=False,
        max_length=200,
        help_text="Required when stock changes, e.g. “Morning count” or “3 spoiled”.",
    )

    class Meta:
        model = StockLevel
        fields = ("low_stock_threshold",)

    def clean(self):
        data = super().clean()
        set_to, change_by = data.get("set_to"), data.get("change_by")
        if set_to is not None and change_by is not None:
            raise forms.ValidationError(
                "Use either “Counted on the shelf” or “Add or remove”, not both."
            )
        if change_by == 0:
            self.add_error("change_by", "Enter a number other than 0.")
        if (set_to is not None or change_by) and not (data.get("note") or "").strip():
            self.add_error("note", "Give a reason for the change.")
        current = self.instance.quantity_available if self.instance.pk else 0
        if change_by and current + change_by < 0:
            self.add_error("change_by", f"Only {current} in stock; you cannot remove {-change_by}.")
        return data


@admin.register(StockLevel)
class StockLevelAdmin(admin.ModelAdmin):
    form = StockLevelForm
    list_display = (
        "product",
        "category",
        "quantity_available",
        "low_stock_threshold",
        "status",
        "updated_at",
    )
    list_filter = ("product__category", "product__is_active")
    list_select_related = ("product", "product__category")
    search_fields = ("product__name_en", "product__name_sw", "product__slug")
    ordering = ("product__category__sort_order", "product__name_en")
    readonly_fields = (
        "product",
        "quantity_available",
        "held_by_orders",
        "updated_at",
        "recent_history",
    )
    fieldsets = (
        (None, {"fields": ("product", "quantity_available", "held_by_orders", "updated_at")}),
        ("Change stock", {"fields": ("set_to", "change_by", "note")}),
        ("Low-stock note", {"fields": ("low_stock_threshold",)}),
        ("Recent changes", {"fields": ("recent_history",)}),
    )

    def get_queryset(self, request):
        # The store default threshold, once per query rather than once per row.
        default = StoreSettings.objects.values("low_stock_threshold")[:1]
        return (
            super()
            .get_queryset(request)
            .annotate(_store_threshold=Coalesce(Subquery(default), Value(0)))
        )

    def has_add_permission(self, request) -> bool:
        return False  # Created automatically with each product.

    def has_delete_permission(self, request, obj=None) -> bool:
        return False

    @admin.display(description="Category", ordering="product__category__sort_order")
    def category(self, obj: StockLevel):
        return obj.product.category

    @admin.display(description="Status")
    def status(self, obj: StockLevel) -> str:
        threshold = getattr(obj, "_store_threshold", None)
        if threshold is None:
            threshold = StoreSettings.load().low_stock_threshold
        view = services.stock_view(obj, threshold)
        if not view.in_stock:
            return "Out of stock"
        return "Low" if view.is_low else "OK"

    @admin.display(description="Held by open orders")
    def held_by_orders(self, obj: StockLevel) -> str:
        breakdown = services.held_breakdown(obj.product)
        held = sum(breakdown.values())
        if not held:
            return "0"
        labels = {
            "awaiting_payment": "waiting for payment",
            "confirmed": "confirmed",
            "preparing": "being packed",
            "out_for_delivery": "on the way",
        }
        # Every status is shown: one without staff wording (a later phase's new
        # status) falls back to the order's own label (review M4).
        from apps.orders.models import Order

        order = [*labels, *sorted(set(breakdown) - set(labels))]
        parts = ", ".join(
            f"{breakdown[status]} {labels.get(status) or Order.Status(status).label.lower()}"
            for status in order
            if status in breakdown
        )
        text = f"{held} ({parts}). On the shelf = {obj.quantity_available} sellable + {held} held."
        packing = sum(breakdown.get(status, 0) for status in services.PACKING_STATUSES)
        if packing:
            text += (
                f" Warning: {packing} belong to orders being packed or on the way and may "
                "already be off the shelf. Count before packing, or add those items to your "
                "count."
            )
        return text

    @admin.display(description="Last 10 changes")
    def recent_history(self, obj: StockLevel):
        movements = StockMovement.objects.filter(product_id=obj.product_id).select_related("actor")[
            :10
        ]
        if not movements:
            return "No changes yet."
        return format_html_join(
            "\n",
            "<div>{} · {} → {} · {} · {} {}</div>",
            (
                (
                    timezone.localtime(m.created_at).strftime("%d %b %H:%M"),
                    f"{m.change:+d}",
                    m.quantity_after,
                    m.get_reason_display(),
                    m.actor or "system",
                    f"· {m.note}" if m.note else "",
                )
                for m in movements
            ),
        )

    def save_model(self, request, obj: StockLevel, form, change: bool) -> None:
        # Quantity changes go through the service (row lock + history). If the
        # stock changed since the form was opened (someone else sold or removed
        # items), nothing is saved and staff see why (reviews QA-4, SEC-12).
        data = form.cleaned_data
        note = (data.get("note") or "").strip()
        try:
            if data.get("set_to") is not None:
                services.set_stock_from_count(
                    obj.product, data["set_to"], actor=request.user, note=note
                )
            elif data.get("change_by"):
                services.adjust_stock(obj.product, data["change_by"], actor=request.user, note=note)
        except services.StockError as exc:
            request._stock_error = str(exc)
            obj.refresh_from_db()
            return
        super().save_model(request, obj, form, change)  # the low-stock number
        obj.refresh_from_db()

    def log_change(self, request, obj, message):
        if getattr(request, "_stock_error", None) is not None:
            return None  # nothing was saved, so nothing to record (RR-7)
        return super().log_change(request, obj, message)

    def response_change(self, request, obj):
        error = getattr(request, "_stock_error", None)
        if error is None:
            return super().response_change(request, obj)
        self.message_user(
            request, f"Nothing was saved. {error} Check the number and try again.", messages.ERROR
        )
        return HttpResponseRedirect(request.path)


@admin.register(StockMovement)
class StockMovementAdmin(admin.ModelAdmin):
    list_display = ("created_at", "product", "change", "quantity_after", "reason", "actor", "note")
    list_filter = ("reason", "created_at")
    list_select_related = ("product", "actor")
    search_fields = ("product__name_en", "product__slug", "note")
    date_hierarchy = "created_at"

    def has_add_permission(self, request) -> bool:
        return False

    def has_change_permission(self, request, obj=None) -> bool:
        return False

    def has_delete_permission(self, request, obj=None) -> bool:
        return False
