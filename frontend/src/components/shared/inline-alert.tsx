import { Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

/** A message inside a page or form: soft tint, icon and text. Errors are announced (role="alert"). */
export function InlineAlert({ tone = "danger", children, className }: { tone?: "danger" | "info"; children: React.ReactNode; className?: string }) {
  const Icon = tone === "danger" ? TriangleAlert : Info;
  return (
    <div
      role={tone === "danger" ? "alert" : undefined}
      className={cn("flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-(length:--text-label) text-heading", tone === "danger" ? "ezi-field-error bg-danger-soft" : "bg-info-soft", className)}
    >
      <Icon className={cn("mt-0.5 size-4.5 shrink-0", tone === "danger" ? "text-danger-icon" : "text-info-icon")} aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
