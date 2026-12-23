"""Public store settings (no staff-only values such as the dispatch point)."""

from rest_framework import serializers

from apps.core.serializers import PublicModelSerializer

from .models import StoreSettings


def _none_if_blank(value: str) -> str | None:
    return value or None


class StoreSettingsSerializer(PublicModelSerializer):
    tagline = serializers.SerializerMethodField()
    support_phone = serializers.SerializerMethodField()
    whatsapp_phone = serializers.SerializerMethodField()
    support_email = serializers.SerializerMethodField()
    opening_hours = serializers.SerializerMethodField()
    announcement = serializers.SerializerMethodField(
        help_text="Text for the top announcement bar, or null when switched off."
    )
    hero_heading = serializers.SerializerMethodField()
    hero_subheading = serializers.SerializerMethodField()
    has_demo_data = serializers.SerializerMethodField(
        help_text=(
            "True while sample records from the demo seed are on sale (products, meal kits "
            "or delivery areas). The storefront shows its demo notice when true (FB-2)."
        )
    )

    payment_hold_minutes = serializers.IntegerField(
        read_only=True,
        min_value=10,
        max_value=120,
        help_text="Pay now: minutes an unpaid order holds its stock (A-1, default 30). "
        "Pay-on-delivery orders hold stock until delivered or cancelled.",
    )

    class Meta:
        model = StoreSettings
        fields = (
            "store_name",
            "tagline",
            "support_phone",
            "whatsapp_phone",
            "support_email",
            "opening_hours",
            "announcement",
            "hero_heading",
            "hero_subheading",
            "free_delivery_threshold_kes",
            "allow_pay_now",
            "allow_pay_on_delivery",
            "payment_hold_minutes",
            "has_demo_data",
        )

    def get_tagline(self, obj) -> str | None:
        return _none_if_blank(obj.tagline)

    def get_support_phone(self, obj) -> str | None:
        return _none_if_blank(obj.support_phone)

    def get_whatsapp_phone(self, obj) -> str | None:
        return _none_if_blank(obj.whatsapp_phone)

    def get_support_email(self, obj) -> str | None:
        return _none_if_blank(obj.support_email)

    def get_opening_hours(self, obj) -> str | None:
        return _none_if_blank(obj.opening_hours)

    def get_announcement(self, obj) -> str | None:
        return (
            obj.announcement_text if obj.announcement_is_active and obj.announcement_text else None
        )

    def get_hero_heading(self, obj) -> str | None:
        return _none_if_blank(obj.hero_heading)

    def get_hero_subheading(self, obj) -> str | None:
        return _none_if_blank(obj.hero_subheading)

    def get_has_demo_data(self, obj) -> bool:
        # True only when a visitor can actually see demo data: the same visibility
        # rules as the public catalogue (a product in a hidden category, or a kit
        # that is empty or contains a hidden product, does not count). Phase 5
        # review §18 (Graphify comment on PR #8).
        from apps.catalogue import selectors
        from apps.delivery.models import DeliveryZone

        public_products = selectors.product_list(category=None, q=None, ordering="name")
        return (
            public_products.filter(is_demo=True).exists()
            or selectors.meal_kits().filter(is_demo=True).exists()
            or DeliveryZone.objects.filter(is_demo=True, is_active=True).exists()
        )
