import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { t } from "@/lib/strings";

export interface Crumb {
  label: string;
  href?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  crumbs,
  badge,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  crumbs?: Crumb[];
  badge?: React.ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-col gap-3.5 sm:flex-row sm:items-end sm:justify-between sm:gap-5">
      <div className="min-w-0">
        {crumbs && (
          <nav aria-label={t.nav.breadcrumb} className="mb-1 flex flex-wrap items-center gap-1 text-(length:--text-table) text-muted-foreground">
            {crumbs.map((c, i) => (
              <span key={c.label} className="flex items-center gap-1">
                {i > 0 && <ChevronRight className="size-3.5" aria-hidden="true" />}
                {c.href ? <Link href={c.href} className="hover:text-foreground hover:underline">{c.label}</Link> : <span>{c.label}</span>}
              </span>
            ))}
          </nav>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-(length:--text-title) leading-tight font-(weight:--weight-heavy) tracking-(--tracking-title) text-heading">{title}</h1>
          {badge}
        </div>
        {description && <p className="mt-1 max-w-[65ch] text-(length:--text-body) text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2.5 sm:gap-3">{actions}</div>}
    </header>
  );
}
