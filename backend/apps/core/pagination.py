"""Page-number pagination for list endpoints (API conventions, backend analysis §4.1).

Query: ?page=2&page_size=24 (page_size 1 to 100).
Response: {"count", "next", "previous", "results"}.

An invalid ``page`` or ``page_size`` (not a plain whole number, or out of
range) is a 422 validation error rather than being silently replaced, so
clients learn about the mistake (Schemathesis, review API-7). A page number
past the end is a 404 (DRF behaviour).

``next`` and ``previous`` are **relative** links (``/api/v1/products?page=3``):
behind the Next.js rewrite Django sees its internal host name, which must not
reach browsers (review API-10).
"""

from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination as DRFPageNumberPagination
from rest_framework.utils.urls import remove_query_param, replace_query_param


def _whole_number(raw: str) -> int | None:
    """Plain ASCII digits only: no sign, spaces, decimals or other numerals."""
    if not raw.isascii() or not raw.isdigit():
        return None
    return int(raw)


class PageNumberPagination(DRFPageNumberPagination):
    page_size = 24
    page_size_query_param = "page_size"
    max_page_size = 100
    last_page_strings = ()  # "?page=last" is not part of the contract

    def get_page_number(self, request, paginator):
        raw = request.query_params.get(self.page_query_param)
        if raw is None:
            return 1
        value = _whole_number(raw)
        if value is None or value < 1:
            raise ValidationError({self.page_query_param: ["Use a whole number from 1."]})
        return value

    def _relative(self, url_query_change) -> str:
        path = self.request.get_full_path()
        return url_query_change(path)

    def get_next_link(self):
        if not self.page.has_next():
            return None
        number = self.page.next_page_number()
        return self._relative(lambda u: replace_query_param(u, self.page_query_param, number))

    def get_previous_link(self):
        if not self.page.has_previous():
            return None
        number = self.page.previous_page_number()
        if number == 1:
            return self._relative(lambda u: remove_query_param(u, self.page_query_param))
        return self._relative(lambda u: replace_query_param(u, self.page_query_param, number))

    def get_paginated_response_schema(self, schema):
        result = super().get_paginated_response_schema(schema)
        for key in ("next", "previous"):
            result["properties"][key] = {
                "type": "string",
                "nullable": True,
                "description": "Relative link to the next/previous page, or null.",
                "example": "/api/v1/products?page=2",
            }
        result["required"] = ["count", "next", "previous", "results"]
        return result

    def get_page_size(self, request):
        raw = request.query_params.get(self.page_size_query_param)
        if raw is None:
            return self.page_size
        value = _whole_number(raw)
        if value is None or not 1 <= value <= self.max_page_size:
            raise ValidationError(
                {
                    self.page_size_query_param: [
                        f"Use a whole number from 1 to {self.max_page_size}."
                    ]
                }
            )
        return value

    def get_schema_operation_parameters(self, view):
        parameters = super().get_schema_operation_parameters(view)
        for parameter in parameters:
            if parameter["name"] == self.page_size_query_param:
                parameter["schema"] = {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": self.max_page_size,
                    "default": self.page_size,
                }
                parameter["description"] = f"Results per page (1–{self.max_page_size})."
            elif parameter["name"] == self.page_query_param:
                parameter["schema"] = {"type": "integer", "minimum": 1}
                parameter["description"] = "Page number, from 1. A page past the end is 404."
        return parameters
