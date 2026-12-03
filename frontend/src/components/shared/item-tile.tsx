import { Package } from "lucide-react";
import { apiUrl } from "@/lib/api/transport";
import { cn } from "@/lib/utils";

/** The picture in front of an item row: its photo, or the one generic icon (categories have none of their own). */
export function ItemTile({ item, className }: { item?: { id: number; photoVersion?: string | null }; className?: string }) {
  return (
    <span className={cn("flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted", className)}>
      {item?.photoVersion ? (
        // Decorative: the item's name stands next to it. A plain img, as in ItemPhoto.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`${apiUrl(`/items/${item.id}/photo`)}?v=${item.photoVersion}`} alt="" loading="lazy" className="size-full object-cover" />
      ) : (
        <Package className="size-5 text-muted-foreground" aria-hidden="true" />
      )}
    </span>
  );
}
