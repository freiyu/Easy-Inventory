import Link from "next/link";
import { CloudOff, Lock, PackageSearch, type LucideIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/strings";
import type { LoadStatus } from "@/lib/api";

export function StatePanel({
  icon: Icon, title, body, action,
}: { icon: LucideIcon; title: string; body?: string; action?: React.ReactNode }) {
  return (
    <Card className="items-center gap-3 px-6 py-10 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-muted">
        <Icon className="size-6.5 text-muted-foreground" aria-hidden="true" />
      </span>
      <h2 className="text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{title}</h2>
      {body && <p className="max-w-md text-(length:--text-label) text-muted-foreground">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </Card>
  );
}

export const EmptyState = (p: { title: string; body?: string; action?: React.ReactNode; icon?: LucideIcon }) => (
  <StatePanel icon={p.icon ?? PackageSearch} title={p.title} body={p.body} action={p.action} />
);

export const ErrorState = ({ onRetry }: { onRetry: () => void }) => (
  <StatePanel
    icon={CloudOff}
    title={t.states.errorTitle}
    body={t.states.errorBody}
    action={<Button variant="outline" onClick={onRetry}>{t.common.retry}</Button>}
  />
);

export const NoAccess = () => (
  <StatePanel
    icon={Lock}
    title={t.states.noAccessTitle}
    body={t.states.noAccessBody}
    action={<Link href="/dashboard" className={buttonVariants({ variant: "outline" })}>{t.states.backToDashboard}</Link>}
  />
);

export const RecordNotFound = ({ backHref, backLabel }: { backHref: string; backLabel: string }) => (
  <StatePanel
    icon={PackageSearch}
    title={t.states.recordNotFound}
    body={t.states.recordNotFoundBody}
    action={<Link href={backHref} className={buttonVariants({ variant: "outline" })}>{backLabel}</Link>}
  />
);

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-4" role="status" aria-label={t.common.loading}>
      <div className="flex gap-3">
        <Skeleton className="h-(--input-height) w-72 rounded-xl" />
        <Skeleton className="hidden h-(--input-height) w-40 rounded-xl sm:block" />
      </div>
      <Card className="gap-0 py-3">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex h-(--table-row-height) items-center gap-4 border-t px-6 first:border-t-0">
            <Skeleton className="size-(--control-height) shrink-0" />
            <div className="flex w-full flex-col gap-2">
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-2.5 w-1/5" />
            </div>
          </div>
        ))}
      </Card>
    </div>
  );
}

export function CardsSkeleton() {
  return (
    <div className="flex flex-col gap-4" role="status" aria-label={t.common.loading}>
      <div className="grid gap-(--panel-gap) sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28 rounded-3xl" />)}
      </div>
      <Skeleton className="h-64 rounded-3xl" />
    </div>
  );
}

/** Shows the loading skeleton, the error panel, or the page content. */
export function LoadGate({
  load, skeleton = <TableSkeleton />, children,
}: {
  load: { status: LoadStatus; retry: () => void };
  skeleton?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (load.status === "loading") return <>{skeleton}</>;
  if (load.status === "error") return <ErrorState onRetry={load.retry} />;
  return <>{children}</>;
}
