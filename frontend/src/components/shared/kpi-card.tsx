import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function KpiCard({
  label, value, caption, icon: Icon, big,
}: { label: string; value: React.ReactNode; caption?: React.ReactNode; icon: LucideIcon; /** Larger number, for short counts. */ big?: boolean }) {
  return (
    <Card size="sm" className="gap-2">
      <div className="flex items-center justify-between gap-3 px-(--card-spacing)">
        <p className="text-(length:--text-label) font-(weight:--weight-strong) text-muted-foreground">{label}</p>
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
          <Icon className="size-5 text-muted-foreground" aria-hidden="true" />
        </span>
      </div>
      <p className={cn("tabular px-(--card-spacing) leading-tight font-(weight:--weight-heavy) text-heading", big ? "text-(length:--text-kpi) break-words sm:text-(length:--text-big)" : "text-(length:--text-kpi)")}>{value}</p>
      {caption && <p className="px-(--card-spacing) text-(length:--text-label) text-muted-foreground">{caption}</p>}
    </Card>
  );
}
