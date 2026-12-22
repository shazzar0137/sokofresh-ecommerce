"""OpenAPI additions: the shared ProblemDetail error schema on every operation."""

from typing import Any

from .exceptions import _TITLES, PROBLEM_CODES

PROBLEM_DETAIL_SCHEMA: dict[str, Any] = {
    "type": "object",
    "description": "RFC 9457 problem details. Returned for every error response.",
    "properties": {
        "type": {"type": "string", "example": "about:blank"},
        "title": {"type": "string", "example": "Validation failed"},
        "status": {"type": "integer", "example": 422},
        "detail": {"type": "string", "example": "One or more fields are invalid."},
        "code": {
            "type": "string",
            "enum": list(PROBLEM_CODES),
            "description": "Stable machine-readable error code (switch on this, not on title).",
            "example": "validation_error",
        },
        "errors": {
            "type": "array",
            "items": {"$ref": "#/components/schemas/FieldError"},
        },
        "max_quantity": {
            "type": "integer",
            "minimum": 0,
            "description": (
                "Only on `quantity_limit` (always) and `insufficient_stock` (basket): the "
                "most this line can hold now. On `insufficient_stock` it is given only when "
                "every product involved is sold out or at/below its low-stock number "
                "(D-079); otherwise absent. Absent on other errors."
            ),
            "example": 3,
        },
        # Checkout (Phase 6, v0.4.0). Absent on other errors.
        "totals": {
            "type": "object",
            "properties": {
                "subtotal_kes": {"type": "integer", "minimum": 0},
                "kit_savings_kes": {"type": "integer", "minimum": 0},
                "delivery_fee_kes": {"type": "integer", "minimum": 0, "nullable": True},
                "total_kes": {"type": "integer", "minimum": 0, "nullable": True},
            },
            "required": ["subtotal_kes", "kit_savings_kes", "delivery_fee_kes", "total_kes"],
            "description": (
                "On every 409 from `POST /orders`: the totals recalculated now from the "
                "basket, today's prices and the delivery fee. `delivery_fee_kes` and "
                "`total_kes` are null on `zone_unavailable`, and on `too_many_open_orders` "
                "when the zone is not available (no fee can be worked out)."
            ),
        },
        "lines": {
            "type": "array",
            "items": {"$ref": "#/components/schemas/OutOfStockLine"},
            "description": (
                "Only on `out_of_stock`: every basket line that cannot be supplied in full."
            ),
        },
        "limit": {
            "type": "integer",
            "minimum": 1,
            "description": (
                "Only on `too_many_open_orders`: the most open orders one customer may have "
                "(store setting)."
            ),
            "example": 5,
        },
        "open_orders": {
            "type": "integer",
            "minimum": 0,
            "description": (
                "Only on `too_many_open_orders`: the customer's open orders now (waiting for "
                "payment and not yet overdue, confirmed, being prepared, out for delivery)."
            ),
            "example": 5,
        },
        "pin_county": {
            "type": "string",
            "enum": ["nairobi", "kiambu", "kajiado", "machakos"],
            "nullable": True,
            "description": (
                "Only on `address_outside_zone`: the county the pin is in (one we deliver to), "
                "so the zone list can be narrowed; null when the pin is outside our counties."
            ),
        },
    },
    "required": ["type", "title", "status", "detail", "code", "errors"],
}

# Schema of one `ProblemDetail.lines` entry (out_of_stock).
OUT_OF_STOCK_LINE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "line_id": {"type": "string", "format": "uuid", "description": "Basket line id."},
        "kind": {"type": "string", "enum": ["product", "meal_kit"]},
        "slug": {"type": "string"},
        "name_en": {"type": "string"},
        "name_sw": {"type": "string", "nullable": True},
        "requested_quantity": {"type": "integer", "minimum": 1},
        "available_quantity": {
            "type": "integer",
            "minimum": 0,
            "nullable": True,
            "description": (
                "How many can be supplied now, after the basket lines before it. Exact only "
                "where the catalogue shows exact stock (sold out, or at/below the low-stock "
                "number, D-079); otherwise null."
            ),
        },
    },
    "required": [
        "line_id",
        "kind",
        "slug",
        "name_en",
        "name_sw",
        "requested_quantity",
        "available_quantity",
    ],
}


def x_errors(*items: tuple[int, str, list[tuple[str, str, dict]]]) -> dict:
    """The "x-errors" extension read by add_problem_details_responses:
    each item is (status, description, [(code, detail, extra fields), ...])."""
    result = {}
    for status, description, examples in items:
        result[str(status)] = {
            "description": description,
            "examples": {
                code: {
                    "value": {
                        "type": "about:blank",
                        "title": _TITLES.get(code, code.replace("_", " ").capitalize()),
                        "status": status,
                        "detail": detail,
                        "code": code,
                        "errors": [],
                        **extra,
                    }
                }
                for code, detail, extra in examples
            },
        }
    return {"x-errors": result}


FIELD_ERROR_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "field": {
            "type": "string",
            "nullable": True,
            "description": "Dotted path of the field, or null for whole-request errors.",
            "example": "phone",
        },
        "code": {"type": "string", "example": "invalid"},
        "message": {"type": "string", "example": "Enter a valid Kenyan mobile number."},
    },
    "required": ["field", "code", "message"],
}

_PROBLEM_REF = {
    "content": {
        "application/problem+json": {"schema": {"$ref": "#/components/schemas/ProblemDetail"}}
    }
}


# FB-1 (Phase 4 frontend request): lower bounds of read-only money fields, which
# drf-spectacular does not take from the model. Each value matches a database
# CHECK constraint or the rule that computes it. A missing schema or field fails
# schema generation, so this table cannot drift silently.
KES_MINIMUMS: dict[str, dict[str, int]] = {
    "ProductSummary": {"price_kes": 1, "compare_at_price_kes": 2},  # compare_at > price
    "ProductDetail": {"price_kes": 1, "compare_at_price_kes": 2},
    "MealKitProduct": {"price_kes": 1},
    "MealKit": {"price_kes": 1, "separate_total_kes": 0, "saving_kes": 1},  # saving: >0 or null
    "DeliveryZone": {"fee_kes": 0, "free_delivery_threshold_kes": 1},
    "StoreSettings": {"free_delivery_threshold_kes": 1},
}


def _add_kes_minimums(schemas: dict[str, Any]) -> None:
    for schema_name, fields in KES_MINIMUMS.items():
        properties = schemas[schema_name]["properties"]
        for field, minimum in fields.items():
            properties[field]["minimum"] = minimum


def add_problem_details_responses(
    result: dict[str, Any], generator, request, public
) -> dict[str, Any]:
    """drf-spectacular postprocessing hook (SPECTACULAR_SETTINGS["POSTPROCESSING_HOOKS"])."""
    schemas = result.setdefault("components", {}).setdefault("schemas", {})
    schemas["ProblemDetail"] = PROBLEM_DETAIL_SCHEMA
    schemas["FieldError"] = FIELD_ERROR_SCHEMA
    schemas["OutOfStockLine"] = OUT_OF_STOCK_LINE_SCHEMA
    _add_kes_minimums(schemas)

    for path_item in result.get("paths", {}).values():
        for method, operation in path_item.items():
            if method not in {"get", "post", "put", "patch", "delete"}:
                continue
            responses = operation.setdefault("responses", {})
            # Operations list their specific error statuses (with examples) in the
            # "x-errors" extension, set with @extend_schema(extensions=...).
            for status_code, spec in operation.pop("x-errors", {}).items():
                responses[str(status_code)] = {
                    "description": spec["description"],
                    "content": {
                        "application/problem+json": {
                            "schema": {"$ref": "#/components/schemas/ProblemDetail"},
                            "examples": spec.get("examples", {}),
                        }
                    },
                }
            responses.setdefault("4XX", {"description": "Client error", **_PROBLEM_REF})
            responses.setdefault("5XX", {"description": "Server error", **_PROBLEM_REF})
    return result
