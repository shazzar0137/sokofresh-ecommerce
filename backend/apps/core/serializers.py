"""Base serializer for public, output-only API shapes."""

from rest_framework import serializers


class PublicModelSerializer(serializers.ModelSerializer):
    # Not a docstring: drf-spectacular would publish it in the contract.
    # Output-only ModelSerializer for public endpoints.
    #
    # - Every field is read-only, so the generated contract marks every field as
    # always present (no optional ``?:`` in the TypeScript types, review API-1)
    # and drops database limits (``maximum: 2147483647``) from responses.
    # - Labels and help texts written for staff in Django admin are not copied
    # into the public contract (review API-6); add public wording explicitly
    # with ``extra_kwargs`` or a declared field.
    #

    def get_extra_kwargs(self):
        # read_only via extra kwargs (not set afterwards), so DRF also drops the
        # model's numeric limits and validators from these output-only fields.
        extra = super().get_extra_kwargs()
        for name in self.Meta.fields:
            extra.setdefault(name, {})["read_only"] = True
        return extra

    def get_fields(self):
        fields = super().get_fields()
        public_help = getattr(self.Meta, "public_help_texts", {})
        for name, field in fields.items():
            field.read_only = True
            if name not in self._declared_fields:
                field.help_text = public_help.get(name)
                field.label = None
        return fields
