"""OpenAPI additions: the shared ProblemDetail error schema on every operation."""

from typing import Any

from .exceptions import PROBLEM_CODES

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
    },
    "required": ["type", "title", "status", "detail", "code", "errors"],
}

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
