"""The staff payment queue in Django admin (Phase 7 B1 M3; plan §3.3, §5; D-107).

- **Payments**: oldest first. Read-only: decisions only through the actions
  below, one payment at a time, each recorded in the payment's history (who,
  when, why; the database refuses edits).
  - "Mark paid…": the amount received (must equal the order total) and the
    D-107 check: the code, the exact amount and the **sender's name** match the
    customer; if the name differs, contact the customer first.
  - "Found, wrong amount…": refund due (the amount received); an open order is
    cancelled.
  - "Not found (reject)…": the order gets a new payment time; the third
    rejected code cancels it.
  - "Reopen (rejected too early)…".
  - Superuser only: "Move to another order…", "Record refund sent…" (D-107:
    confirm the payer's number with the customer and check its M-Pesa name).
- **Refused codes**: every code the website refused, so a real payment is not lost.

Deciding needs the separate ``payments.verify_payment`` permission ("Payment
checkers" group, P7-6). Staff see a warning when the Pochi number changed
recently or a payment was made to a different number (plan §5).
"""

from __future__ import annotations

from datetime import timedelta

from django import forms
from django.contrib import admin, messages
from django.contrib.admin import helpers
from django.db.models import Exists, OuterRef, Subquery
from django.template.response import TemplateResponse
from django.urls import reverse
from django.utils import timezone
from django.utils.html import format_html

from apps.orders.models import Order
from apps.orders.services import TransitionError
from apps.store.models import StoreSettings

from . import services
from .models import Payment, PaymentEvent, PaymentRefusal
from .services import PaymentError

P = Payment.Status
ALERT_AFTER = timedelta(minutes=30)  # P7-4: no automatic end, an alert after 30 minutes
POCHI_CHANGED_RECENTLY = timedelta(days=7)


class NoteField(forms.CharField):
    def __init__(self, *, required=False, **kwargs):
        super().__init__(
            required=required,
            max_length=500,
            widget=forms.Textarea(attrs={"rows": 3}),
            help_text="Staff only, kept for good: never write personal details here.",
            **kwargs,
        )


class MarkPaidForm(forms.Form):
    amount_received_kes = forms.IntegerField(
        min_value=1, label="Amount received (KES), as on the M-Pesa statement"
    )
    name_checked = forms.BooleanField(
        required=False,
        label="The code, the exact amount and the sender's name match this customer "
        "(if the name was different, I contacted the customer first)",
    )
    note = NoteField()


class WrongAmountForm(forms.Form):
    amount_received_kes = forms.IntegerField(
        min_value=1, label="Amount received (KES), as on the M-Pesa statement"
    )
    note = NoteField()


class RejectForm(forms.Form):
    note = NoteField()


class ReopenForm(forms.Form):
    note = NoteField(required=True, label="Why reopen it")


class MoveForm(forms.Form):
    reference = forms.CharField(max_length=20, label="Move to order (reference, e.g. SF-7K3M9QX2)")
    note = NoteField(required=True, label="Why move it")

    def clean_reference(self):
        reference = self.cleaned_data["reference"].strip().upper()
        order = Order.objects.filter(reference=reference).first()
        if order is None:
            raise forms.ValidationError("No order has that reference.")
        return order


class RefundSentForm(forms.Form):
    payer_phone = forms.CharField(
        max_length=20,
        label="The payer's number you confirmed with the customer (10 digits)",
        help_text="Kept only on this payment and removed if the customer deletes their account.",
    )
    name_checked = forms.BooleanField(
        required=False,
        label="I checked that the M-Pesa name for this number matches the payment",
    )
    statement_checked = forms.BooleanField(
        required=False,
        label="I found the amount received for this code on the business statement myself",
    )
    note = NoteField(required=True, label="How the refund was sent")


ACTIONS = {
    # action name: (title, form, permission, service call)
    "mark_paid": ("Mark paid", MarkPaidForm, "verify"),
    "wrong_amount": ("Found, wrong amount (refund due)", WrongAmountForm, "verify"),
    "reject": ("Not found (reject)", RejectForm, "verify"),
    "reopen": ("Reopen a code rejected too early", ReopenForm, "verify"),
    "move": ("Move to another order (superuser)", MoveForm, "superuser"),
    "refund_sent": ("Record refund sent (superuser)", RefundSentForm, "superuser"),
}


def _run(name: str, payment: Payment, user, data: dict) -> None:
    note = (data.get("note") or "").strip()
    if name == "mark_paid":
        services.verify(
            payment.pk,
            user,
            amount_received_kes=data["amount_received_kes"],
            name_checked=data["name_checked"],
            note=note,
        )
    elif name == "wrong_amount":
        services.found_wrong_amount(
            payment.pk, user, amount_received_kes=data["amount_received_kes"], note=note
        )
    elif name == "reject":
        services.reject(payment.pk, user, note=note)
    elif name == "reopen":
        services.reopen(payment.pk, user, note=note)
    elif name == "move":
        services.move(payment.pk, user, to_order=data["reference"], note=note)
    elif name == "refund_sent":
        services.close_refund(
            payment.pk,
            user,
            payer_phone=data["payer_phone"],
            name_checked=data["name_checked"],
            statement_checked=data["statement_checked"],
            note=note,
        )


class WaitingFilter(admin.SimpleListFilter):
    title = "to check"
    parameter_name = "queue"

    def lookups(self, request, model_admin):
        return (
            ("waiting", "Waiting for a check"),
            ("refund_due", "Refund due"),
            ("delivered_unpaid", "Delivered but unpaid"),
        )

    def queryset(self, request, queryset):
        if self.value() == "waiting":
            return queryset.filter(status__in=(P.AWAITING_VERIFICATION, P.LATE))
        if self.value() == "refund_due":
            return queryset.filter(status=P.REFUND_DUE)
        if self.value() == "delivered_unpaid":
            paid = Payment.objects.filter(order=OuterRef("order"), status=P.PAID)
            return queryset.filter(
                order__payment_timing=Order.PaymentTiming.PAY_ON_DELIVERY,
                order__status=Order.Status.DELIVERED,
            ).exclude(Exists(paid))
        return queryset


class PaymentEventInline(admin.TabularInline):
    model = PaymentEvent
    fields = (
        "changed_at",
        "action",
        "from_status",
        "to_status",
        "actor",
        "amount_received_kes",
        "reason",
        "note",
        "other_order",
    )
    readonly_fields = fields
    extra = 0
    can_delete = False

    def has_add_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = (
        "mpesa_code",
        "order_link",
        "status",
        "amount_expected_kes",
        "waited",
        "source",
        "late",
        "pochi_warning",
        "submitted_at",
    )
    list_filter = (WaitingFilter, "status", "late", "source")
    search_fields = ("mpesa_code", "order__reference")
    list_select_related = ("order", "order__customer")
    ordering = ("submitted_at", "id")  # oldest first
    inlines = (PaymentEventInline,)
    actions = tuple(ACTIONS)
    fields = (
        "mpesa_code",
        "order_link",
        "customer_display",
        "status",
        "late",
        "amount_expected_kes",
        "amount_received_kes",
        "source",
        "submitted_at",
        "decided_at",
        "decided_by",
        "pochi_number_shown",
        "pochi_warning",
    )
    readonly_fields = fields

    def get_queryset(self, request):
        # The current Pochi number once per query, not once per row.
        current = StoreSettings.objects.values("pochi_number")[:1]
        return super().get_queryset(request).annotate(current_pochi=Subquery(current))

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False  # decisions only through the actions

    def has_delete_permission(self, request, obj=None):
        return False

    def has_verify_permission(self, request):
        return request.user.has_perm("payments.verify_payment")

    def has_superuser_permission(self, request):
        return request.user.is_active and request.user.is_superuser

    def changelist_view(self, request, extra_context=None):
        store = StoreSettings.current()
        if (
            store.pochi_changed_at
            and timezone.now() - store.pochi_changed_at < POCHI_CHANGED_RECENTLY
        ):
            self.message_user(
                request,
                "The Pochi number changed on "
                f"{timezone.localtime(store.pochi_changed_at):%d %b %Y %H:%M}. Check each payment "
                "went to the number shown on its order.",
                level=messages.WARNING,
            )
        return super().changelist_view(request, extra_context)

    @admin.display(description="Order", ordering="order__reference")
    def order_link(self, payment: Payment) -> str:
        url = reverse("admin:orders_order_change", args=[payment.order_id])
        return format_html('<a href="{}">{}</a>', url, payment.order.reference)

    @admin.display(description="Customer")
    def customer_display(self, payment: Payment) -> str:
        return str(payment.order.customer)  # full name or a masked phone

    @admin.display(description="Waiting")
    def waited(self, payment: Payment) -> str:
        if payment.status not in (P.AWAITING_VERIFICATION, P.LATE):
            return "—"
        age = timezone.now() - payment.submitted_at
        minutes = int(age.total_seconds() // 60)
        text = f"{minutes // 60} h {minutes % 60} min" if minutes >= 60 else f"{minutes} min"
        if age >= ALERT_AFTER:
            return format_html('<strong style="color:#ba2121">⚠ {}</strong>', text)
        return text

    @admin.display(description="Pochi number")
    def pochi_warning(self, payment: Payment) -> str:
        current = getattr(payment, "current_pochi", None)
        if payment.pochi_number_shown and current and payment.pochi_number_shown != current:
            return format_html(
                '<strong style="color:#ba2121">⚠ {}</strong>', "order showed a different number"
            )
        return "—"

    # --- Actions: one payment at a time, through a form ---------------------------------

    def _action(self, name: str, request, queryset):
        title, form_class, _ = ACTIONS[name]
        if queryset.count() != 1:
            self.message_user(request, "Choose exactly one payment.", level=messages.WARNING)
            return None
        payment = queryset.get()
        if "confirm" in request.POST:
            form = form_class(request.POST)
            if form.is_valid():
                try:
                    _run(name, payment, request.user, form.cleaned_data)
                except (PaymentError, TransitionError) as exc:
                    self.message_user(request, f"Not done: {exc}", level=messages.ERROR)
                    return None
                self.log_change(request, payment, title)
                payment.refresh_from_db()
                self.message_user(
                    request,
                    f"{payment.mpesa_code} ({payment.order.reference}): "
                    f"{payment.get_status_display()}.",
                )
                return None
        else:
            form = form_class()
        context = {
            **self.admin_site.each_context(request),
            "title": title,
            "payment": payment,
            "customer": str(payment.order.customer),
            "claimed_elsewhere": services.claimed_by_others(payment),
            "form": form,
            "action": name,
            "action_checkbox_name": helpers.ACTION_CHECKBOX_NAME,
            "opts": self.model._meta,
        }
        return TemplateResponse(request, "admin/payments/payment/decide.html", context)

    @admin.action(description="Mark paid…", permissions=["verify"])
    def mark_paid(self, request, queryset):
        return self._action("mark_paid", request, queryset)

    @admin.action(description="Found, wrong amount (refund due)…", permissions=["verify"])
    def wrong_amount(self, request, queryset):
        return self._action("wrong_amount", request, queryset)

    @admin.action(description="Not found (reject)…", permissions=["verify"])
    def reject(self, request, queryset):
        return self._action("reject", request, queryset)

    @admin.action(description="Reopen (rejected too early)…", permissions=["verify"])
    def reopen(self, request, queryset):
        return self._action("reopen", request, queryset)

    @admin.action(description="Move to another order… (superuser)", permissions=["superuser"])
    def move(self, request, queryset):
        return self._action("move", request, queryset)

    @admin.action(description="Record refund sent… (superuser)", permissions=["superuser"])
    def refund_sent(self, request, queryset):
        return self._action("refund_sent", request, queryset)


@admin.register(PaymentRefusal)
class PaymentRefusalAdmin(admin.ModelAdmin):
    list_display = (
        "mpesa_code",
        "reason",
        "order_link",
        "customer_display",
        "times",
        "first_at",
        "last_at",
        "checked_at",
    )
    list_filter = (("checked_at", admin.EmptyFieldListFilter), "reason")
    search_fields = ("mpesa_code", "order__reference")
    list_select_related = ("order", "customer")
    ordering = ("-checked_at", "first_at")
    actions = ("mark_checked",)
    fields = list_display + ("checked_by",)
    readonly_fields = fields

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def has_verify_permission(self, request):
        return request.user.has_perm("payments.verify_payment")

    @admin.display(description="Order")
    def order_link(self, refusal: PaymentRefusal) -> str:
        url = reverse("admin:orders_order_change", args=[refusal.order_id])
        return format_html('<a href="{}">{}</a>', url, refusal.order.reference)

    @admin.display(description="Customer")
    def customer_display(self, refusal: PaymentRefusal) -> str:
        return str(refusal.customer)

    @admin.action(description="Mark checked against the statement", permissions=["verify"])
    def mark_checked(self, request, queryset):
        count = queryset.filter(checked_at__isnull=True).update(
            checked_at=timezone.now(), checked_by=request.user
        )
        for refusal in queryset:
            self.log_change(request, refusal, "Checked against the statement")
        self.message_user(request, f"{count} refused code(s) marked checked.")
