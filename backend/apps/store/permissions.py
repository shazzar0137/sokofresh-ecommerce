"""Django admin permissions for the Staff and Admin role groups (Phase 4 models).

Applied after every ``migrate`` (post_migrate), because Django creates model
permissions only after the migrations have run. It adds missing permissions,
so anything the owner grants by hand in admin is kept, with one exception:
``REVOKED`` permissions (today only ``delivery.view_address``, D-098) are taken
back from both role groups on every run. Address audit entries stay visible to
anyone who can view the audit log (they hold only actor, time and the id).

- Staff: manage products, images, meal kits, categories, farms/suppliers and
  stock; view store settings, zones, stock history and the audit log.
- Admin: the same plus editing store settings, delivery zones and slots.
- Phase 6: both may view delivery slots. Customers' saved addresses have no
  admin page (D-098, KI-045): staff see the address copied onto each order.
- Both may view customers' baskets (Phase 5); nobody can change them in admin.
- Phase 6 orders: both may view orders and move them along or cancel them,
  only through admin actions (``advance_order``, ``cancel_order``); nobody can
  add, edit or delete an order in admin.
Superusers have every permission anyway. Nobody can change or delete stock
history (the admin and a database trigger refuse it).
"""

STAFF_PERMISSIONS = {
    "catalogue": {
        "category": ("view", "add", "change"),
        "source": ("view", "add", "change"),
        "product": ("view", "add", "change"),
        "productimage": ("view", "add", "change", "delete"),
        "mealkit": ("view", "add", "change"),
        "mealkititem": ("view", "add", "change", "delete"),
    },
    "inventory": {"stocklevel": ("view", "change"), "stockmovement": ("view",)},
    "store": {"storesettings": ("view",)},
    "delivery": {"deliveryzone": ("view",), "deliveryslot": ("view",)},
    "auditlog": {"logentry": ("view",)},
    # Phase 5: baskets are read-only for everyone (support questions).
    "basket": {"basket": ("view",), "basketline": ("view",)},
    # Phase 6: orders are read-only in admin; status changes only through actions.
    "orders": {
        "order": ("view", "advance", "cancel"),
        "orderline": ("view",),
        "orderstatusevent": ("view",),
    },
}

ADMIN_EXTRA = {
    "catalogue": {"category": ("delete",), "source": ("delete",), "mealkit": ("delete",)},
    "store": {"storesettings": ("change",)},
    # Slots are never deleted once orders use them: switch them off instead.
    "delivery": {"deliveryzone": ("add", "change", "delete"), "deliveryslot": ("add", "change")},
}


def _codenames(spec: dict) -> list[tuple[str, str]]:
    return [
        (app_label, f"{action}_{model}")
        for app_label, models in spec.items()
        for model, actions in models.items()
        for action in actions
    ]


def _grant(group_name: str, pairs: list[tuple[str, str]]) -> None:
    from django.contrib.auth.models import Group, Permission

    group = Group.objects.filter(name=group_name).first()
    if group is None:
        return
    for app_label, codename in pairs:
        permission = Permission.objects.filter(
            content_type__app_label=app_label, codename=codename
        ).first()
        if permission is not None:
            group.permissions.add(permission)


# Taken back from both roles (granted by earlier versions; D-098, KI-045).
REVOKED = [("delivery", "view_address")]


def _revoke(group_name: str, pairs: list[tuple[str, str]]) -> None:
    from django.contrib.auth.models import Group, Permission

    group = Group.objects.filter(name=group_name).first()
    if group is None:
        return
    for app_label, codename in pairs:
        group.permissions.remove(
            *Permission.objects.filter(content_type__app_label=app_label, codename=codename)
        )


def sync_role_permissions(sender=None, **kwargs) -> None:
    staff = _codenames(STAFF_PERMISSIONS)
    _grant("Staff", staff)
    _grant("Admin", staff + _codenames(ADMIN_EXTRA))
    for role in ("Staff", "Admin"):
        _revoke(role, REVOKED)
