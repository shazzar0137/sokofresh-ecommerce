import type { KeyboardEvent } from "react";

/**
 * A held-down Enter key repeats "click" on a button. After Add, focus moves to
 * "+", so a long press would add several: only the first press counts (review FR-8).
 */
export function ignoreKeyRepeat(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
}
