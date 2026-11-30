"""Page-number pagination for list endpoints (API conventions, backend analysis §4.1).

Query: ?page=2&page_size=24 (page_size 1 to 100).
Response: {"count", "next", "previous", "results"}.

An invalid ``page_size`` (not a whole number, below 1 or above 100) is a 422
validation error rather than being silently replaced, so clients learn about
the mistake (found by the Schemathesis contract tests, Phase 4). A page number
past the end is a 404 (DRF behaviour).
"""

from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination as DRFPageNumberPagination


class PageNumberPagination(DRFPageNumberPagination):
    page_size = 24
    page_size_query_param = "page_size"
    max_page_size = 100

    def get_page_size(self, request):
        raw = request.query_params.get(self.page_size_query_param)
        if raw is None:
            return self.page_size
        try:
            value = int(raw, 10)
        except ValueError:
            value = None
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
