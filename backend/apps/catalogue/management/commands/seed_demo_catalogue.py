"""Load a clearly labelled demo catalogue for development and staging.

    uv run python manage.py seed_demo_catalogue
    uv run python manage.py seed_demo_catalogue --with-store-settings
    uv run python manage.py seed_demo_catalogue --remove

Safe to run again: it creates what is missing and resets demo rows (is_demo)
to their demo values. It never changes a row that staff created (is_demo is
false), even if the slug matches: that row is skipped with a warning. Refused
unless DJANGO_ALLOW_DEMO_SEED is true (default in development and tests; set
it on a server only for staging, never for the live shop).
"""

from datetime import datetime, timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.catalogue import demo_data
from apps.catalogue.models import Category, MealKit, MealKitItem, Product
from apps.delivery.models import DeliverySlot, DeliveryZone
from apps.inventory import services
from apps.store.models import StoreSettings


class Command(BaseCommand):
    help = "Create or reset the demo catalogue (sample prices, stock and zones)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--with-store-settings",
            action="store_true",
            help="Also fill store settings that are still empty with demo values.",
        )
        parser.add_argument(
            "--remove",
            action="store_true",
            help="Hide demo products, kits and zones and undo demo store settings "
            "(real data is untouched).",
        )

    def handle(self, *args, **options):
        if not getattr(settings, "DEMO_SEED_ALLOWED", False):
            raise CommandError(
                "Demo data is not allowed here. Set DJANGO_ALLOW_DEMO_SEED=true "
                "(development or staging only)."
            )
        with transaction.atomic():
            if options["remove"]:
                self._remove()
            else:
                self._seed(with_store_settings=options["with_store_settings"])

    # --- seeding -------------------------------------------------------------------

    def _seed(self, *, with_store_settings: bool) -> None:
        categories = self._categories()
        products = self._products(categories)
        self._meal_kits(products)
        self._zones()
        self._slots()
        if with_store_settings:
            self._store_settings()
        self.stdout.write(
            self.style.SUCCESS("Demo catalogue ready (all prices and stock are samples).")
        )

    def _categories(self) -> dict[str, Category]:
        result, created = {}, 0
        for order, slug, name_en, name_sw in demo_data.CATEGORIES:
            category, was_created = Category.objects.get_or_create(
                slug=slug, defaults={"name_en": name_en, "name_sw": name_sw, "sort_order": order}
            )
            created += was_created
            result[slug] = category
        self.stdout.write(f"Categories: {created} created, {len(result) - created} already there.")
        return result

    def _products(self, categories: dict[str, Category]) -> dict[str, Product]:
        result, counts = {}, {"created": 0, "reset": 0, "skipped": 0}
        for index, row in enumerate(demo_data.PRODUCTS):
            slug, name_en, name_sw, cat, origin, unit, price, was, stock, tone = row
            values = {
                "name_en": name_en,
                "name_sw": name_sw,
                "category": categories[cat],
                "origin_label": origin,
                "unit_label": unit,
                "price_kes": price,
                "compare_at_price_kes": was,
                "tile_tone": tone,
                "description_en": demo_data.DEMO_NOTE,
                "sort_order": index,
                "is_active": True,
            }
            product = Product.objects.filter(slug=slug).first()
            if product is not None and not product.is_demo:
                counts["skipped"] += 1
                self.stderr.write(
                    self.style.WARNING(f"Skipped {slug}: a real product uses this slug.")
                )
                continue
            if product is None:
                product = Product.objects.create(slug=slug, is_demo=True, **values)
                counts["created"] += 1
            else:
                for field, value in values.items():
                    setattr(product, field, value)
                product.save()
                counts["reset"] += 1
            services.set_stock(product, stock, note="Demo seed (sample stock)")
            result[slug] = product
        self.stdout.write(
            "Products: {created} created, {reset} reset, {skipped} skipped.".format(**counts)
        )
        return result

    def _meal_kits(self, products: dict[str, Product]) -> None:
        done = 0
        for index, (slug, name_en, name_sw, price, tone, items) in enumerate(demo_data.MEAL_KITS):
            kit = MealKit.objects.filter(slug=slug).first()
            if kit is not None and not kit.is_demo:
                self.stderr.write(
                    self.style.WARNING(f"Skipped kit {slug}: a real kit uses this slug.")
                )
                continue
            if any(product_slug not in products for product_slug, _ in items):
                self.stderr.write(self.style.WARNING(f"Skipped kit {slug}: a product is missing."))
                continue
            values = {
                "name_en": name_en,
                "name_sw": name_sw,
                "price_kes": price,
                "tile_tone": tone,
                "description_en": demo_data.DEMO_NOTE.replace("product", "meal kit"),
                "sort_order": index,
                "is_active": True,
            }
            if kit is None:
                kit = MealKit.objects.create(slug=slug, is_demo=True, **values)
            else:
                MealKit.objects.filter(pk=kit.pk).update(**values)
                kit.items.all().delete()
            MealKitItem.objects.bulk_create(
                MealKitItem(meal_kit=kit, product=products[p], quantity=q, sort_order=i)
                for i, (p, q) in enumerate(items)
            )
            done += 1
        self.stdout.write(f"Meal kits: {done} ready.")

    def _zones(self) -> None:
        done = 0
        for index, (slug, name, county, coverage, mode, fee, eta_min, eta_max) in enumerate(
            demo_data.ZONES
        ):
            zone = DeliveryZone.objects.filter(slug=slug).first()
            if zone is not None and not zone.is_demo:
                self.stderr.write(
                    self.style.WARNING(f"Skipped zone {slug}: a real zone uses this slug.")
                )
                continue
            values = {
                "name": name,
                "county": county,
                "coverage_description": coverage,
                "mode": mode,
                "fee_kes": fee,
                "free_delivery_threshold_kes": None,
                "eta_min_minutes": eta_min,
                "eta_max_minutes": eta_max,
                "sort_order": index,
                "is_active": True,
            }
            if zone is None:
                DeliveryZone.objects.create(slug=slug, is_demo=True, **values)
            else:
                DeliveryZone.objects.filter(pk=zone.pk).update(**values)
            done += 1
        self.stdout.write(f"Delivery zones: {done} ready (sample fees).")

    def _slots(self) -> None:
        """Demo slots for the next days in each demo slot zone (Q-6). Existing
        slots (demo or real) at the same start are left alone."""
        today = timezone.localdate()
        created = 0
        zones = DeliveryZone.objects.filter(is_demo=True, is_active=True, mode="slots")
        for zone in zones:
            for day in range(demo_data.SLOT_DAYS):
                date = today + timedelta(days=day)
                for start_hour, end_hour in demo_data.SLOT_TIMES:
                    starts_at = timezone.make_aware(
                        datetime(date.year, date.month, date.day, start_hour)
                    )
                    if starts_at <= timezone.now():
                        continue
                    _slot, made = DeliverySlot.objects.get_or_create(
                        zone=zone,
                        starts_at=starts_at,
                        defaults={
                            "ends_at": starts_at + timedelta(hours=end_hour - start_hour),
                            "cutoff_at": starts_at - timedelta(hours=demo_data.SLOT_CUTOFF_HOURS),
                            "capacity": demo_data.SLOT_CAPACITY,
                            "is_demo": True,
                        },
                    )
                    created += made
        self.stdout.write(f"Delivery slots: {created} created (demo slot zones, next days).")

    def _store_settings(self) -> None:
        row = StoreSettings.load()
        changed = []
        if row.free_delivery_threshold_kes is None:
            row.free_delivery_threshold_kes = demo_data.STORE_SETTINGS[
                "free_delivery_threshold_kes"
            ]
            changed.append("free_delivery_threshold_kes")
        if row.low_stock_threshold == 0:
            row.low_stock_threshold = demo_data.STORE_SETTINGS["low_stock_threshold"]
            changed.append("low_stock_threshold")
        if row.dispatch_latitude is None and row.dispatch_longitude is None:
            row.dispatch_latitude, row.dispatch_longitude = map(Decimal, demo_data.DISPATCH_POINT)
            changed += ["dispatch_latitude", "dispatch_longitude"]
        # No announcement: the storefront shows its own demo notice from
        # store-settings.has_demo_data (FB-2/FB-3). --remove still clears the old
        # demo announcement left by earlier versions of this command.
        if changed:
            row.save(update_fields=[*changed, "updated_at"])
        self.stdout.write(
            f"Store settings: filled {', '.join(changed) or 'nothing (already set)'}."
        )

    # --- removal -------------------------------------------------------------------

    def _remove(self) -> None:
        # Hidden, not deleted: products keep their append-only stock history, and
        # orders will point at kits and zones from Phase 6 (review ARC-7).
        hidden = {
            "products": Product.objects.filter(is_demo=True, is_active=True).update(
                is_active=False
            ),
            "kits": MealKit.objects.filter(is_demo=True, is_active=True).update(is_active=False),
            "zones": DeliveryZone.objects.filter(is_demo=True, is_active=True).update(
                is_active=False
            ),
            "slots": DeliverySlot.objects.filter(is_demo=True, is_active=True).update(
                is_active=False
            ),
        }
        # Store settings: undo only values that are still exactly the demo values.
        row = StoreSettings.load()
        demo = demo_data.STORE_SETTINGS
        changed = []
        if row.free_delivery_threshold_kes == demo["free_delivery_threshold_kes"]:
            row.free_delivery_threshold_kes = None
            changed.append("free_delivery_threshold_kes")
        if row.low_stock_threshold == demo["low_stock_threshold"]:
            row.low_stock_threshold = 0
            changed.append("low_stock_threshold")
        if (row.dispatch_latitude, row.dispatch_longitude) == tuple(
            map(Decimal, demo_data.DISPATCH_POINT)
        ):
            row.dispatch_latitude = row.dispatch_longitude = None
            changed += ["dispatch_latitude", "dispatch_longitude"]
        if row.announcement_text == demo["announcement_text"]:
            row.announcement_text = ""
            row.announcement_is_active = False
            changed += ["announcement_text", "announcement_is_active"]
        if changed:
            row.save(update_fields=[*changed, "updated_at"])
        self.stdout.write(
            self.style.SUCCESS(
                "Hid {products} demo products, {kits} kits, {zones} zones "
                "and {slots} slots.".format(**hidden)
                + f" Store settings reset: {', '.join(changed) or 'none'}."
            )
        )
