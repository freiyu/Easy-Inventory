import { Check, Circle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface Step {
  title: string;
  body: string;
  done: boolean;
  current: boolean;
  /** What a screen reader adds after the title: done, current or upcoming. */
  state: string;
}

/** The steps of a loan or a purchase request, with a closing note for drafts and closed records. */
export function ProgressCard({ title, steps, note }: { title: string; steps: Step[]; note: string | null }) {
  return (
    <Card size="sm" className="gap-4">
      <h2 className="px-(--card-spacing) text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{title}</h2>
      <ol className="flex flex-col gap-4 px-(--card-spacing)">
        {steps.map((s) => (
          <li key={s.title} className="flex gap-3" aria-current={s.current ? "step" : undefined}>
            <span
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-full border-2",
                s.done ? "border-success-icon bg-success-soft text-success-icon" : s.current ? "border-primary text-primary" : "border-border text-ghost",
              )}
            >
              {s.done ? <Check className="size-3.5" aria-hidden="true" /> : <Circle className="size-2 fill-current" aria-hidden="true" />}
            </span>
            <div>
              <p className={cn("text-(length:--text-body) font-(weight:--weight-bold)", s.done || s.current ? "text-heading" : "text-muted-foreground")}>
                {s.title}
                <span className="sr-only">{s.state}</span>
              </p>
              <p className="text-(length:--text-meta) text-muted-foreground">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      {note && <p className="mx-(--card-spacing) rounded-xl bg-muted px-3 py-3 text-(length:--text-label) text-foreground">{note}</p>}
    </Card>
  );
}
