"""A provider backend under another name, for the RR-5 production-settings test."""

from apps.notifications.sms import AfricasTalkingSmsBackend


class RenamedProviderBackend(AfricasTalkingSmsBackend):
    pass
