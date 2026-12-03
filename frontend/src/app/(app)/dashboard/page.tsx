"use client";

import Link from "next/link";
import { ChevronRight, CircleCheck, HandHelping, Package, ShoppingCart, TriangleAlert, type LucideIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DownloadButton } from "@/components/shared/download-button";
import { KpiCard } from "@/components/shared/kpi-card";
import { PageHeader } from "@/components/shared/page-header";
import { ItemTile } from "@/components/shared/item-tile";
import { PlusLabel } from "@/components/shared/plus-label";
import { LoanBadge, StockBadge } from "@/components/shared/status-badge";
import { EmptyState, LoadGate, TableSkeleton } from "@/components/shared/states";
import { StockBar } from "@/components/shared/stock-bar";
import { StockSummaryPanel } from "@/components/shared/stock-panel";
import { api, useCurrentUser, useGet } from "@/lib/api";
import type { AdminDashboard, DashboardSummary, StaffDashboard } from "@/lib/api/admin";
import { formatDate, formatNumber } from "@/lib/format";
import { DueNote } from "@/components/shared/due-note";
import { InlineAlert } from "@/components/shared/inline-alert";
import { t } from "@/lib/strings";
import { cn } from "@/lib/utils";

// The needs-attention table shows the six rows the server sends first.
const ATTENTION_ROWS = 6;

export default function DashboardPage() {
  const user = useCurrentUser();
  const load = useGet<DashboardSummary>("/dashboard/summary");
  if (!user) return null;
  return (
    <>
      <PageHeader
        title={t.dashboard.title}
        description={user.role === "Admin" ? t.dashboard.adminDesc : t.dashboard.staffDesc(user.name.split(" ")[0])}
        actions={
          user.role === "Admin" ? (
            <>
              <DownloadButton variant="outline" run={() => api.items.export({})} label={t.common.exportExcel} busyLabel={t.common.exporting} />
              <AddLink href="/loans/new" label={t.dashboard.newLoan} />
              <AddLink href="/items/new" label={t.dashboard.addItem} />
              <AddLink href="/stock/in" label={t.dashboard.incoming} primary />
            </>
          ) : (
            <AddLink href="/loans/new" label={t.dashboard.newRequest} primary className="w-full sm:w-auto" />
          )
        }
      />
      <LoadGate load={load} skeleton={<DashboardSkeleton />}>
        {load.data?.admin && <AdminView data={load.data.admin} purchases={load.data.badges?.purchases ?? 0} />}
        {load.data?.staff && <StaffView data={load.data.staff} />}
      </LoadGate>
    </>
  );
}

/** A "new ..." link as a button. */
function AddLink({ href, label, primary, className }: { href: string; label: string; primary?: boolean; className?: string }) {
  return (
    <Link href={href} className={cn(buttonVariants({ variant: primary ? "default" : "outline" }), className)}>
      <PlusLabel text={label} />
    </Link>
  );
}

/** Heading row of a dashboard card with a link to the full list. */
function CardHead({ title, href, link }: { title: string; href: string; link: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 px-5 pt-3 pb-1 sm:px-7 sm:pt-4 sm:pb-2">
      <h2 className="text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{title}</h2>
      <Link href={href} className="inline-flex min-h-(--control-height) items-center gap-1 rounded-lg text-(length:--text-label) font-(weight:--weight-bold) text-link hover:underline">
        {link}
        <ChevronRight className="size-4" aria-hidden="true" />
      </Link>
    </div>
  );
}

function AdminView({ data, purchases }: { data: AdminDashboard; /** Purchase requests waiting for this Admin; the rest of the pending approvals are loans. */ purchases: number }) {
  const { stock } = data;
  const attention = data.needsAttention.slice(0, ATTENTION_ROWS);
  const parts = (["Safe", "Low", "Out"] as const).map((status) => ({ status, label: t.status.stockAdmin[status], count: stock[status], value: formatNumber(stock[status]) }));

  return (
    <div className="flex flex-col gap-(--panel-gap)">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:gap-(--panel-gap)">
        <StockSummaryPanel total={formatNumber(stock.Safe + stock.Low + stock.Out)} caption={t.dashboard.kpiTotalCaption} parts={parts} />
        <Approvals total={data.pendingApprovals} purchases={purchases} />
      </div>

      <LoansDue loans={[...data.overdueLoans, ...data.dueSoonLoans].slice(0, ATTENTION_ROWS)} />

      <Card className="gap-0 py-2">
        <CardHead title={t.dashboard.needsAttention} href="/items" link={t.dashboard.viewAllItems} />
        {attention.length === 0 ? (
          <p className="flex items-center gap-3 border-t px-5 py-7 text-(length:--text-body) text-muted-foreground sm:px-7">
            <CircleCheck className="size-5 shrink-0 text-success-icon" aria-hidden="true" />
            {t.dashboard.allGood}
          </p>
        ) : (
          <>
          <ul className="flex flex-col divide-y border-t sm:hidden" aria-label={t.dashboard.needsAttention}>
            {attention.map((i) => (
              <li key={i.id} className="flex flex-col gap-2.5 px-5 py-3.5">
                <span className="flex items-center gap-3">
                  <ItemTile />
                  <span className="min-w-0">
                    <ItemLink id={i.id} name={i.name} />
                    <span className="block text-(length:--text-meta) text-muted-foreground">{i.categoryName}</span>
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <Amount item={i} />
                  <StockBar stock={i.currentStock} minimum={i.minimumStock} status={i.stockStatus} className="w-auto flex-1" />
                </span>
                <span><StockBadge status={i.stockStatus} /></span>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.dashboard.colItem}</TableHead>
                <TableHead className="hidden md:table-cell">{t.dashboard.colCategory}</TableHead>
                <TableHead>{t.dashboard.colStockMinimum}</TableHead>
                <TableHead>{t.dashboard.colStatus}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {attention.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="whitespace-normal">
                    <span className="flex items-center gap-3.5">
                      <ItemTile />
                      <ItemLink id={i.id} name={i.name} />
                    </span>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{i.categoryName}</TableCell>
                  <TableCell>
                    <span className="flex flex-col items-start gap-1 lg:flex-row lg:items-center lg:gap-3">
                      <Amount item={i} />
                      <StockBar stock={i.currentStock} minimum={i.minimumStock} status={i.stockStatus} className="w-24 lg:w-44" />
                    </span>
                  </TableCell>
                  <TableCell><StockBadge status={i.stockStatus} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
          </>
        )}
      </Card>
    </div>
  );
}

/** Overdue first, then due soon. */
function LoansDue({ loans }: { loans: AdminDashboard["overdueLoans"] }) {
  return (
    <Card className="gap-0 py-2">
      <CardHead title={t.dashboard.loansDue} href="/loans" link={t.dashboard.viewAllLoans} />
      {loans.length === 0 ? (
        <p className="border-t px-5 py-7 text-(length:--text-body) text-muted-foreground sm:px-7">{t.dashboard.noLoansDue}</p>
      ) : (
        <>
          <ul className="flex flex-col divide-y border-t sm:hidden" aria-label={t.dashboard.loansDue}>
            {loans.map((l) => (
              <li key={l.id} className={cn("flex flex-col gap-1.5 px-5 py-3.5", l.status === "Overdue" && "bg-danger-soft")}>
                <span className="font-(weight:--weight-bold) text-heading">{l.borrowerName}</span>
                <LoanLink id={l.id} number={l.number} />
                <span className="tabular text-(length:--text-meta)">{t.dashboard.colDue}: {formatDate(l.expectedReturnDate)}</span>
                <DueNote daysOverdue={l.daysOverdue} dueInDays={l.dueInDays} />
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.dashboard.colBorrower}</TableHead>
                  <TableHead>{t.dashboard.colLoan}</TableHead>
                  <TableHead>{t.dashboard.colDue}</TableHead>
                  <TableHead>{t.dashboard.colDueState}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loans.map((l) => (
                  <TableRow key={l.id} className={l.status === "Overdue" ? "bg-danger-soft hover:bg-danger-soft" : undefined}>
                    <TableCell className="font-(weight:--weight-bold) text-heading">{l.borrowerName}</TableCell>
                    <TableCell><LoanLink id={l.id} number={l.number} /></TableCell>
                    <TableCell className="tabular">{formatDate(l.expectedReturnDate)}</TableCell>
                    <TableCell><DueNote daysOverdue={l.daysOverdue} dueInDays={l.dueInDays} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </Card>
  );
}

function ItemLink({ id, name }: { id: number; name: string }) {
  return <Link href={`/items/view?id=${id}`} className="font-(weight:--weight-bold) break-words text-heading hover:text-link hover:underline">{name}</Link>;
}

function Amount({ item }: { item: AdminDashboard["needsAttention"][number] }) {
  return (
    <span className="tabular flex min-w-24 items-baseline gap-1.5">
      <span className="text-(length:--text-section) font-(weight:--weight-heavy) text-heading">{formatNumber(item.currentStock)}</span>
      <span className="text-(length:--text-meta) text-muted-foreground">{t.dashboard.ofMinimum(formatNumber(item.minimumStock))}</span>
    </span>
  );
}

function Approvals({ total, purchases }: { total: number; purchases: number }) {
  const loans = Math.max(0, total - purchases);
  return (
    <Card className="gap-3 px-6 py-6">
      <p className="flex items-end gap-3.5">
        <span className="tabular text-(length:--text-big) leading-none font-(weight:--weight-heavy) text-heading">{formatNumber(total)}</span>
        <span className="flex flex-col">
          <span className="text-(length:--text-body) font-(weight:--weight-bold) text-heading">{t.dashboard.kpiApprovals}</span>
          <span className="text-(length:--text-meta) text-muted-foreground">{t.dashboard.kpiApprovalsCaption}</span>
        </span>
      </p>
      {total === 0 && <p className="text-(length:--text-label) text-muted-foreground">{t.dashboard.nothingWaiting}</p>}
      {loans > 0 && <ReviewRow href="/loans?status=Pending+Approval" icon={HandHelping} tone="bg-info-soft text-info-icon" text={t.dashboard.loanRequests(loans)} />}
      {purchases > 0 && <ReviewRow href="/purchases?status=Pending+Approval" icon={ShoppingCart} tone="bg-violet-soft text-violet" text={t.dashboard.purchaseRequests(purchases)} />}
    </Card>
  );
}

function ReviewRow({ href, icon: Icon, tone, text }: { href: string; icon: LucideIcon; tone: string; text: string }) {
  return (
    <div className="flex items-center gap-2.5 rounded-2xl bg-muted p-2.5">
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tone)}><Icon className="size-4.5" aria-hidden="true" /></span>
      <span className="min-w-0 flex-1 text-(length:--text-body) font-(weight:--weight-bold) text-heading">{text}</span>
      <Link href={href} aria-label={`${t.dashboard.review}: ${text}`} className="inline-flex min-h-(--control-height) items-center rounded-lg bg-card px-4 text-(length:--text-label) font-(weight:--weight-bold) text-link hover:underline">{t.dashboard.review}</Link>
    </div>
  );
}

function StaffView({ data }: { data: StaffDashboard }) {
  const { activeLoans, overdueFirst } = data;
  const soon = activeLoans.filter((l) => l.dueInDays !== null).sort((a, b) => a.dueInDays! - b.dueInDays!);

  return (
    <div className="flex flex-col gap-(--panel-gap)">
      {overdueFirst && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl bg-danger-soft px-5 py-4 text-(length:--text-body) text-heading">
          <TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger-icon" aria-hidden="true" />
          <p>{t.dashboard.overdueAlert(overdueFirst.number, overdueFirst.summary, formatDate(overdueFirst.expectedReturnDate), overdueFirst.daysOverdue)}</p>
        </div>
      )}
      {soon[0] && (
        <InlineAlert tone="warning" role="note" className="rounded-2xl px-5 py-4 text-(length:--text-body)">
          {t.dashboard.dueSoonAlert(soon[0].number, soon[0].summary, soon[0].dueInDays!, formatDate(soon[0].expectedReturnDate))}
        </InlineAlert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-(--panel-gap)">
        <KpiCard big label={t.dashboard.myLoansKpi} value={activeLoans.length} caption={t.dashboard.myLoansCaption(data.overdueCount, soon.length)} icon={HandHelping} />
        <KpiCard big label={t.dashboard.availableKpi} value={data.requestable} caption={t.dashboard.availableCaption(data.activeItems)} icon={Package} />
      </div>
      {activeLoans.length === 0 ? (
        <EmptyState title={t.dashboard.noActiveLoans} body={t.dashboard.noActiveLoansBody} action={<AddLink href="/loans/new" label={t.dashboard.newRequest} />} />
      ) : (
        <Card className="gap-0 py-2">
          <CardHead title={t.dashboard.myActiveLoans} href="/loans" link={t.dashboard.viewMyLoans} />
          <ul className="flex flex-col divide-y border-t sm:hidden" aria-label={t.dashboard.myActiveLoans}>
            {activeLoans.map((l) => (
              <li key={l.id} className={cn("flex flex-col gap-2 px-5 py-3.5", l.status === "Overdue" && "bg-danger-soft")}>
                <LoanLink id={l.id} number={l.number} />
                <span className="text-(length:--text-label)">{l.summary}</span>
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="tabular text-(length:--text-meta)">{t.dashboard.colDue}: {formatDate(l.expectedReturnDate)}<DueNote daysOverdue={l.daysOverdue} dueInDays={l.dueInDays} /></span>
                  <LoanBadge status={l.status} />
                </span>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.dashboard.colLoan}</TableHead>
                  <TableHead>{t.dashboard.colItems}</TableHead>
                  <TableHead>{t.dashboard.colDue}</TableHead>
                  <TableHead>{t.dashboard.colStatus}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeLoans.map((l) => (
                  <TableRow key={l.id} className={l.status === "Overdue" ? "bg-danger-soft hover:bg-danger-soft" : undefined}>
                    <TableCell><LoanLink id={l.id} number={l.number} /></TableCell>
                    <TableCell className="max-w-64 truncate">{l.summary}</TableCell>
                    <TableCell className="tabular">{formatDate(l.expectedReturnDate)}<DueNote daysOverdue={l.daysOverdue} dueInDays={l.dueInDays} /></TableCell>
                    <TableCell><LoanBadge status={l.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}
    </div>
  );
}

function LoanLink({ id, number }: { id: number; number: string }) {
  return <Link href={`/loans/view?id=${id}`} className="w-fit font-mono text-(length:--text-meta) font-medium text-link hover:underline">{number}</Link>;
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-(--panel-gap)" role="status" aria-label={t.common.loading}>
      <div className="grid gap-(--panel-gap) xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Skeleton className="h-70 rounded-3xl" />
        <Skeleton className="h-70 rounded-3xl" />
      </div>
      <TableSkeleton rows={ATTENTION_ROWS} />
    </div>
  );
}
