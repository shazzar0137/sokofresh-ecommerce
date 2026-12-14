/**
 * Where keyboard focus should go when an item's Add button and its − n +
 * stepper swap places (WCAG 2.4.3). The control that is about to disappear
 * records the intent; the control that appears takes it when it mounts.
 * They are separate components (one loads later, JS budget), so this tiny
 * registry connects them.
 */
type Target = "increase" | "add";
/** An intent older than this is ignored (e.g. the page changed meanwhile; review ARC-10). */
const LIFETIME_MS = 3000;
const intents = new Map<string, { target: Target; at: number }>();

export function itemKey(kind: string, slug: string): string {
  return `${kind}:${slug}`;
}

export function requestFocus(key: string, target: Target): void {
  intents.set(key, { target, at: Date.now() });
}

/** True (and forgotten) if focus was requested for this item and target. */
export function takeFocus(key: string, target: Target): boolean {
  const intent = intents.get(key);
  if (!intent || intent.target !== target) return false;
  intents.delete(key);
  return Date.now() - intent.at <= LIFETIME_MS;
}
