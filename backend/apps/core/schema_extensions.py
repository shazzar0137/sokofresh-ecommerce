"""drf-spectacular: describe the session-cookie sign-in in the contract."""

from drf_spectacular.extensions import OpenApiAuthenticationExtension


class SessionCookieScheme(OpenApiAuthenticationExtension):
    target_class = "apps.core.authentication.SessionAuthentication"
    name = "sessionCookie"

    def get_security_definition(self, auto_schema):
        return {
            "type": "apiKey",
            "in": "cookie",
            "name": "sessionid",
            "description": (
                "Django session cookie set by allauth headless sign-in (HttpOnly). Writes "
                "also need the `X-CSRFToken` header (value of the `csrftoken` cookie)."
            ),
        }
