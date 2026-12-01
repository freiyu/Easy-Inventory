import Link from "next/link";
import { ArrowDownToLine, ArrowUpFromLine, SlidersHorizontal, Undo2, type LucideIcon } from "lucide-react";
import type { Movement } from "@/lib/api/master";
import { formatDate, formatNumber } from "@/lib/format";
import { t } from "@/lib/strings";
import type { StockTxType } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Icon, tile and number colour of each transaction type; the number colour is used wherever a change is shown. */
export const movementLooks: Record<StockTxType, { icon: LucideIcon; tile: string; change: string }> = {
  IN: { icon: ArrowDownToLine, tile: "bg-success-soft text-success-icon", change: "text-success-icon" },
  OUT: { icon: ArrowUpFromLine, tile: "bg-warning-soft text-warning-icon", change: "text-warning-icon" },
  ADJUSTMENT: { icon: SlidersHorizontal, tile: "bg-info-soft text-info-icon", change: "text-info-icon" },
  LOAN_ISSUE: { icon: ArrowUpFromLine, tile: "bg-warning-soft text-warning-icon", change: "text-warning-icon" },
  LOAN_RETURN: { icon: ArrowDownToLine, tile: "bg-success-soft text-success-icon", change: "text-success-icon" },
  REVERSAL: { icon: Undo2, tile: "bg-danger-soft text-danger-icon", change: "text-danger-icon" },
};

/** An item's stock movements, newest first, one line each: kind and date, reference, signed change and balance. */
export function MovementTimeline({ movements }: { movements: Movement[] }) {
  return (
    <ul className="flex flex-col" aria-label={t.items.movements}>
      {movements.map((m) => {
        const { icon: Icon, tile, change } = movementLooks[m.type];
        return (
          <li key={m.id} className="flex min-h-19 flex-wrap items-center gap-x-3.5 gap-y-1 border-t py-3 sm:flex-nowrap">
            <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", tile)}><Icon className="size-5" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-(length:--text-body) font-(weight:--weight-bold) text-heading">{t.status.txType[m.type]}</span>
              <span className="tabular block text-(length:--text-meta) text-muted-foreground">{formatDate(m.date)} · {m.userName}</span>
            </span>
            <Link href={`/stock/view?id=${m.id}`} className="order-last w-full pl-13.5 font-mono text-(length:--text-meta) text-link hover:underline sm:order-none sm:w-32 sm:pl-0">{m.number}</Link>
            <span className="tabular flex flex-col items-end sm:flex-row sm:items-center sm:gap-3.5">
              <span className={cn("text-right text-(length:--text-section) font-(weight:--weight-heavy) sm:w-16", change)}>{m.quantityChange > 0 ? "+" : ""}{formatNumber(m.quantityChange)}</span>
              <span className="text-right text-(length:--text-meta) text-muted-foreground sm:w-36">{t.items.colBalance}: {formatNumber(m.balanceAfter)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
