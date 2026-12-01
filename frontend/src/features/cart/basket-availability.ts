/**
 * Whether customers can add items to the basket yet.
 *
 * The basket lives on the server (owner decision, amendment A-1) and its API
 * arrives in Phase 5. Until then this is false, and every Add control says
 * so instead of pretending to add something: there is no temporary browser
 * basket that would later disagree with the server's.
 */
export const BASKET_AVAILABLE = false;

export const BASKET_UNAVAILABLE_MESSAGE = "Online ordering opens soon. For now you can browse today’s products and prices.";
