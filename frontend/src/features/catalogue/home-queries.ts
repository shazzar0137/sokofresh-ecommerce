import type { MealKitListQuery, ProductListQuery } from "./server/catalogue-api";

/**
 * The home page's requests. Shared with the demo-data banner so both use the
 * same cache entries (one Django call, not two).
 */
export const HOME_PRODUCT_QUERY = { page_size: 15 } satisfies ProductListQuery;
export const HOME_MEAL_KIT_QUERY = { page_size: 3 } satisfies MealKitListQuery;
