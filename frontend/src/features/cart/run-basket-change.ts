import { announceBasket } from "./basket-notice";

export const loadBasketActions = () => import("./basket-actions");
export type BasketActions = Awaited<ReturnType<typeof loadBasketActions>>;

/**
 * Runs one basket change with the change code loaded on demand. The change
 * functions announce their own result; this catches the case where the code
 * itself cannot load (connection lost) so the customer is still told (review
 * ARC-13). Resolves to true when the change succeeded.
 */
export async function runBasketChange(itemName: string, change: (actions: BasketActions) => Promise<boolean>): Promise<boolean> {
  let actions: BasketActions;
  try {
    actions = await loadBasketActions();
  } catch {
    announceBasket(`${itemName}: not changed. We couldn't reach SokoFresh. Check your connection and try again.`, "error");
    return false;
  }
  return change(actions);
}
