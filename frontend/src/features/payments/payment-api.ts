import { api, unwrap } from "@/api/client";
import type { Order } from "@/features/checkout/checkout-api";

import type { PaymentAttempt } from "./payment-attempt";

/** P-1 (contract v0.5.0): send the M-Pesa code for an order. The answer is the order as it is now. */
export function submitPayment(attempt: PaymentAttempt): Promise<Order> {
  return unwrap(
    api.POST("/api/v1/orders/{reference}/payments", {
      params: { path: { reference: attempt.reference }, header: { "Idempotency-Key": attempt.key } },
      body: { mpesa_code: attempt.code },
    }),
  );
}
