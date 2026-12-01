import { stockFill } from "@/lib/stock-fill";
import type { StockStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const fills: Record<StockStatus, string> = { Safe: "bg-fill-safe", Low: "bg-fill-low", Out: "bg-fill-out" };

/**
 * Stock against the minimum, with the minimum marked in the middle. Decoration for a reader who sees the numbers
 * and the status badge next to it, so it is hidden from screen readers. Never shown to Staff (it reveals amounts).
 */
export function StockBar({ stock, minimum, status, className }: { stock: number; minimum: number; status: StockStatus; className?: string }) {
  const width = stockFill(stock, minimum);
  return (
    <span className={cn("relative block h-4 w-32", className)} aria-hidden="true">
      <span className="absolute inset-x-0 top-1 h-2 rounded-full bg-muted" />
      {width > 0 && <span className={cn("absolute top-1 left-0 h-2 min-w-2 rounded-full", fills[status])} style={{ width: `${width}%` }} />}
      {minimum > 0 && <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-heading" />}
    </span>
  );
}
