"""Orders in Django admin (plan §5.4–5.5): read-only screens; status changes only
through actions that call ``orders.services.transition()``.

- List with filters (status, payment, delivery mode, zone, date) and search by
  reference.
- Each order shows its lines, the address as placed with an "Open in Google
  Maps" link (a plain link, no API cost), and its full status history.
- Actions: "Start preparing", "Out for delivery", "Mark delivered" (permission
  ``advance_order``) and "Cancel…" (``cancel_order``, a reason from a fixed list
  and an optional note). Each order is changed on its own; an order that cannot
  make the change (for example another staff member moved it first) is listed
  in a clear message and left as it is.
- Nobody adds, edits or deletes orders here. Payments are decided in the
  payment queue (Payments → Payments, Phase 7); each order lists its codes.
- Each change is in the order's status history (who, when, why) and in the
  admin's change log for that order.
"""

from __future__ import annotations

from django import forms
from django.contrib import admin, messages
from django.contrib.admin import helpers
from django.template.response import TemplateResponse
from django.utils import timezone
from django.utils.html import format_html

from apps.payments.models import Payment

from . import services
from .models import Order, OrderLine, OrderStatusEvent
from .services import Actor, TransitionError

S = Order.Status


class _ReadOnlyInline(admin.TabularInline):
    extra = 0
    can_delete = False
    show_change_link = False

    def has_add_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


class OrderLineInline(_ReadOnlyInline):
    model = OrderLine
    fields = ("position", "kind", "name_en", "unit_price_kes", "quantity", "line_total_kes", "kit")
    readonly_fields = fields

    @admin.display(description="Kit parts (per kit)")
    def kit(self, line: OrderLine) -> str:
        return ", ".join(f"{p['quantity']} × {p['name_en']}" for p in line.parts) or "—"


class OrderStatusEventInline(_ReadOnlyInline):
    model = OrderStatusEvent
    verbose_name_plural = "Status history (oldest first)"
    fields = ("changed_at", "from_status", "to_status", "who", "source", "reason", "note")
    readonly_fields = fields
    ordering = ("id",)

    def get_queryset(self, request):
        return super().get_queryset(request).select_related("actor")  # no query per row

    @admin.display(description="Who")
    def who(self, event: OrderStatusEvent) -> str:
        if event.actor_kind == "system":
            return "System"
        return f"{event.get_actor_kind_display()}: {event.actor}" if event.actor else "—"


class PaymentInline(_ReadOnlyInline):
    """The order's M-Pesa codes; decided in the payment queue (Phase 7)."""

    model = Payment
    fields = ("mpesa_code", "status", "late", "amount_received_kes", "source", "submitted_at")
    readonly_fields = fields
    ordering = ("submitted_at",)
    verbose_name_plural = "payments (decide them in Payments → Payments)"


class CancelForm(forms.Form):
    reason = forms.ChoiceField(choices=services.CANCEL_REASONS, label="Why")
    note = forms.CharField(
        required=False,
        max_length=500,
        widget=forms.Textarea(attrs={"rows": 3}),
        help_text="Staff only; customers never see it. Required for “Other”.",
    )

    def clean(self):
        data = super().clean()
        if data.get("reason") == "other" and not (data.get("note") or "").strip():
            self.add_error("note", "Say why in the note when the reason is “Other”.")
        return data


@admin.register(Order)
class OrderAdmin(admin.ModelAdmin):
    list_display = (
        "reference",
        "placed_at",
        "status",
        "payment_timing",
        "delivery_mode",
        "zone",
        "when",
        "total_kes",
    )
    list_filter = (
        "status",
        "payment_timing",
        "delivery_mode",
        "zone",
        ("placed_at", admin.DateFieldListFilter),
    )
    search_fields = ("reference",)
    date_hierarchy = "placed_at"
    list_select_related = ("zone",)
    inlines = (OrderLineInline, PaymentInline, OrderStatusEventInline)
    actions = ("start_preparing", "send_out", "mark_delivered", "cancel")
    fieldsets = (
        (
            None,
            {
                "fields": (
                    "reference",
                    "status",
                    "payment_timing",
                    "reserved_until",
                    "placed_at",
                    "customer_display",
                )
            },
        ),
        (
            "Delivery",
            {
                "fields": (
                    "zone",
                    "delivery_mode",
                    "when",
                    "address_label",
                    "address_text",
                    "address_landmark",
                    "map_link",
                )
            },
        ),
        (
            "Totals (KES)",
            {"fields": ("subtotal_kes", "kit_savings_kes", "delivery_fee_kes", "total_kes")},
        ),
    )
    readonly_fields = (
        "reference",
        "status",
        "payment_timing",
        "reserved_until",
        "placed_at",
        "customer_display",
        "zone",
        "delivery_mode",
        "when",
        "address_label",
        "address_text",
        "address_landmark",
        "map_link",
        "subtotal_kes",
        "kit_savings_kes",
        "delivery_fee_kes",
        "total_kes",
    )

    # Read-only: no add, no edit, no delete (status only through actions).
    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def has_advance_permission(self, request):
        return request.user.has_perm("orders.advance_order")

    def has_cancel_permission(self, request):
        return request.user.has_perm("orders.cancel_order")

    @admin.display(description="Customer")
    def customer_display(self, order: Order) -> str:
        # The user's own text form: full name or a masked phone, never the full number.
        return str(order.customer)

    @admin.display(description="Delivery time")
    def when(self, order: Order) -> str:
        if order.slot_starts_at is not None:
            start = timezone.localtime(order.slot_starts_at)
            end = timezone.localtime(order.slot_ends_at)
            return f"{start:%a %d %b, %H:%M}–{end:%H:%M}"
        if order.eta_min_minutes is not None:
            return f"Fast: {order.eta_min_minutes}–{order.eta_max_minutes} min"
        return "Fast"

    @admin.display(description="Map")
    def map_link(self, order: Order) -> str:
        return format_html(
            '<a href="https://www.google.com/maps/search/?api=1&amp;query={},{}" '
            'target="_blank" rel="noopener noreferrer">Open in Google Maps</a>',
            order.latitude,
            order.longitude,
        )

    # --- Actions ------------------------------------------------------------------------

    def _apply(self, request, queryset, to_status, *, reason="", note=""):
        actor = Actor("staff", request.user, "admin")
        done, refused = [], []
        for order in queryset.order_by("id"):
            try:
                services.transition(order.pk, to_status, actor, reason=reason, note=note)
            except TransitionError as exc:
                refused.append(f"{order.reference} ({exc})")
                continue
            done.append(order.reference)
            label = S(to_status).label
            self.log_change(
                request, order, f"Status changed to {label}" + (f" ({reason})" if reason else "")
            )
        if done:
            self.message_user(
                request,
                f"{len(done)} order(s) now {S(to_status).label.lower()}: " + ", ".join(done),
            )
        if refused:
            self.message_user(
                request,
                "Not changed (the order was not in a state that allows it; another staff "
                "member may have changed it first): " + "; ".join(refused),
                level=messages.WARNING,
            )

    @admin.action(description="Start preparing (confirmed orders)", permissions=["advance"])
    def start_preparing(self, request, queryset):
        self._apply(request, queryset, S.PREPARING)

    @admin.action(description="Out for delivery (orders being prepared)", permissions=["advance"])
    def send_out(self, request, queryset):
        self._apply(request, queryset, S.OUT_FOR_DELIVERY)

    @admin.action(description="Mark delivered (orders out for delivery)", permissions=["advance"])
    def mark_delivered(self, request, queryset):
        self._apply(request, queryset, S.DELIVERED)

    @admin.action(description="Cancel… (choose a reason; stock comes back)", permissions=["cancel"])
    def cancel(self, request, queryset):
        if "confirm" in request.POST:
            form = CancelForm(request.POST)
            if form.is_valid():
                self._apply(
                    request,
                    queryset,
                    S.CANCELLED,
                    reason=form.cleaned_data["reason"],
                    note=form.cleaned_data["note"].strip(),
                )
                return None
        else:
            form = CancelForm()
        context = {
            **self.admin_site.each_context(request),
            "title": "Cancel orders",
            "orders": queryset.order_by("id"),
            "form": form,
            "action_checkbox_name": helpers.ACTION_CHECKBOX_NAME,
            "opts": self.model._meta,
        }
        return TemplateResponse(request, "admin/orders/order/cancel.html", context)
