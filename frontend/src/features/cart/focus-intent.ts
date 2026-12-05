/**
 * Where keyboard focus should go when an item's Add button and its − n +
 * stepper swap places (WCAG 2.4.3). The control that is about to disappear
 * records the intent; the control that appears takes it when it mounts.
 * They are separate components (one loads later, JS budget), so this tiny
 * registry connects them.
 */
type Target = "increase" | "add";
const intents = new Map<string, Target>();

export function itemKey(kind: string, slug: string): string {
  return `${kind}:${slug}`;
}

export function requestFocus(key: string, target: Target): void {
  intents.set(key, target);
}

/** True (and forgotten) if focus was requested for this item and target. */
export function takeFocus(key: string, target: Target): boolean {
  if (intents.get(key) !== target) return false;
  intents.delete(key);
  return true;
}
