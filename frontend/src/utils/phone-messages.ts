/**
 * Phone wording shared by the field check (utils/phone.ts) and the sign-in
 * client (allauth.ts). Kept in its own small module so the Account menu's code
 * downloads only this wording (re-review RR3-2; zod itself was removed in F0).
 */
export const PHONE_ERROR_MESSAGE = "Enter a Kenyan mobile number, for example 0712 345 678.";
