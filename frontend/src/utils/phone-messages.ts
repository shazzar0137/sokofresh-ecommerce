/**
 * Phone wording shared by the form schema (utils/phone.ts) and the sign-in
 * client (allauth.ts). Kept apart from phone.ts, which imports zod, so the
 * Account menu's code doesn't download zod with it (re-review RR3-2).
 */
export const PHONE_ERROR_MESSAGE = "Enter a Kenyan mobile number, for example 0712 345 678.";
