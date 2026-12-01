import { Package } from "lucide-react";
import { cn } from "@/lib/utils";

/** The one generic item icon in front of a row (categories have no icon of their own). */
export function ItemTile({ className }: { className?: string }) {
  return (
    <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted", className)}>
      <Package className="size-5 text-muted-foreground" aria-hidden="true" />
    </span>
  );
}
