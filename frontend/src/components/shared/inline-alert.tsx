import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

const tones = {
  danger: { icon: TriangleAlert, box: "bg-danger-soft", mark: "text-danger-icon" },
  warning: { icon: CircleAlert, box: "bg-warning-soft", mark: "text-warning-icon" },
  info: { icon: Info, box: "bg-info-soft", mark: "text-info-icon" },
} as const;

/** A message inside a page or form: soft tint, icon and text. A danger message is announced unless `role` says otherwise. */
export function InlineAlert({ tone = "danger", role, children, className }: { tone?: keyof typeof tones; role?: "alert" | "note"; children: React.ReactNode; className?: string }) {
  const { icon: Icon, box, mark } = tones[tone];
  const used = role ?? (tone === "danger" ? "alert" : undefined);
  return (
    <div role={used} className={cn("flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-(length:--text-label) text-heading", box, used === "alert" && "ezi-field-error", className)}>
      <Icon className={cn("mt-0.5 size-4.5 shrink-0", mark)} aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
