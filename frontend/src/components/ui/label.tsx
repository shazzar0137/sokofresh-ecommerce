import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * A native <label>. It was the Radix Label primitive, which only adds blocking
 * text selection on a double-click (select-none already does that); the native
 * element keeps every field's first JavaScript smaller (D-102).
 */
export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label data-slot="label" className={cn("text-small font-semibold text-ink select-none", className)} {...props} />;
}
