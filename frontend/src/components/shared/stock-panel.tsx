import { stockFill } from "@/lib/stock-fill";
import type { StockStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

/*
 * The indigo stock panel, the one element that stands out on the dashboard and the item detail. All text comes from
 * the caller (translated and formatted). Shapes are hidden from screen readers: every value is also written out.
 * Admin screens only: it shows stock numbers.
 */

const segments: Record<StockStatus, { bg: string; text: string }> = {
  Safe: { bg: "bg-seg-safe", text: "text-seg-safe" },
  Low: { bg: "bg-seg-low", text: "text-seg-low" },
  Out: { bg: "bg-seg-out", text: "text-seg-out" },
};

export interface StockPart {
  status: StockStatus;
  label: string;
  count: number;
  value: React.ReactNode;
}

const panel = "flex flex-col gap-6 rounded-3xl bg-hero p-6 text-hero-foreground sm:p-8.5";
const big = "tabular text-(length:--text-hero) leading-none font-(weight:--weight-heavy) tracking-(--tracking-hero)";
const stat = "tabular text-(length:--text-kpi) leading-tight font-(weight:--weight-heavy)";

/** Dashboard: the total, a ribbon whose three segments are as wide as their counts, and the three statistics. */
export function StockSummaryPanel({ total, caption, parts, className }: { total: React.ReactNode; caption: string; parts: StockPart[]; className?: string }) {
  return (
    <section className={cn(panel, className)}>
      <p className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <span className={big}>{total}</span>
        <span className="max-w-40 text-(length:--text-body) text-hero-muted">{caption}</span>
      </p>
      <div className="flex h-5.5 gap-1.5" aria-hidden="true">
        {parts.filter((p) => p.count > 0).map((p) => (
          <span key={p.status} className={cn("min-w-3 rounded-full", segments[p.status].bg)} style={{ flexGrow: p.count, flexBasis: 0 }} />
        ))}
      </div>
      <dl className="flex flex-wrap gap-x-11 gap-y-4">
        {parts.map((p) => (
          <div key={p.status} className="flex flex-col gap-0.5">
            <dt className="flex items-center gap-2 text-(length:--text-label) text-hero-muted">
              <span className={cn("size-2.5 rounded-full", segments[p.status].bg)} aria-hidden="true" />
              {p.label}
            </dt>
            <dd className={stat}>{p.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Item detail: the stock number in its status colour, a bar with the minimum in the middle, and figures below. */
export function ItemStockPanel({
  label, stock, value, unit, minimum, status, minimumLabel, figures, className,
}: {
  label: string;
  stock: number;
  value: React.ReactNode;
  unit: string;
  minimum: number;
  status: StockStatus;
  minimumLabel: string;
  figures: { label: string; value: React.ReactNode }[];
  className?: string;
}) {
  const width = stockFill(stock, minimum);
  return (
    <section className={cn(panel, "gap-5", className)}>
      <div>
        <p className="text-(length:--text-label) text-hero-muted">{label}</p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-5">
          <p className="flex items-end gap-2.5">
            <span className={cn(big, segments[status].text)}>{value}</span>
            <span className="text-(length:--text-body) text-hero-muted">{unit}</span>
          </p>
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="relative h-6" aria-hidden="true">
              <span className="absolute inset-x-0 top-1.5 h-3 rounded-full bg-hero-line" />
              {width > 0 && <span className={cn("absolute top-1.5 left-0 h-3 min-w-3 rounded-full", segments[status].bg)} style={{ width: `${width}%` }} />}
              <span className="absolute inset-y-0 left-1/2 w-0.75 -translate-x-1/2 rounded-full bg-hero-foreground" />
            </div>
            <p className="flex justify-between text-(length:--text-meta) text-hero-muted">
              <span aria-hidden="true">0</span>
              <span>{minimumLabel}</span>
              <span aria-hidden="true" />
            </p>
          </div>
        </div>
      </div>
      <dl className="flex flex-wrap gap-x-11 gap-y-4 border-t border-hero-line pt-5">
        {figures.map((f) => (
          <div key={f.label} className="flex flex-col gap-0.5">
            <dt className="text-(length:--text-meta) text-hero-muted">{f.label}</dt>
            <dd className={stat}>{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
