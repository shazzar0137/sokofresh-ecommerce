import { AlertTriangle, Info } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A boxed message inside a checkout step: "warning" for problems to act on, "info" otherwise. */
export function Notice({ tone = "info", title, children, className, id }: { tone?: "info" | "warning"; title?: string; children?: ReactNode; className?: string; id?: string }) {
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <div id={id} className={cn("flex gap-3 rounded-control px-4 py-3 text-body", tone === "warning" ? "bg-gold/25 text-ink" : "bg-tint text-ink", className)}>
      <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", tone === "warning" && "text-accent")} />
      <div className="flex min-w-0 flex-col gap-1">
        {title ? <p className="font-bold">{title}</p> : null}
        {children}
      </div>
    </div>
  );
}
