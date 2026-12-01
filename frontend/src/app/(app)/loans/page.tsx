"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { FilterBar, SearchBox } from "@/components/shared/filter-bar";
import { FilterChips } from "@/components/shared/filter-chips";
import { PageHeader } from "@/components/shared/page-header";
import { Person } from "@/components/shared/person";
import { PlusLabel } from "@/components/shared/plus-label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SelectField } from "@/components/shared/select-field";
import { LoanBadge } from "@/components/shared/status-badge";
import { EmptyState, LoadGate } from "@/components/shared/states";
import { tableProps, useCurrentUser, useGet, useListParams } from "@/lib/api";
import type { LoanDto } from "@/lib/api/loans";
import { formatDate } from "@/lib/format";
import { t } from "@/lib/strings";
import type { LoanDisplayStatus } from "@/lib/types";

const ALL = "all";

const NumberLink = ({ record }: { record: LoanDto }) => (
  <Link href={`/loans/view?id=${record.id}`} className="font-mono text-(length:--text-meta) font-medium text-link hover:underline">{record.number}</Link>
);
const CLOSED = "closed";
const TABS: LoanDisplayStatus[] = ["Pending Approval", "Approved", "Borrowed", "Overdue", "Completed"];

/** The expected return date with how late it is, or when it came back. */
function Due({ loan }: { loan: LoanDto }) {
  return (
    <span className="tabular block">
      {formatDate(loan.expectedReturnDate)}
      {loan.displayStatus === "Overdue" && <span className="block text-(length:--text-meta) font-(weight:--weight-bold) text-danger-icon">{t.loans.daysLate(loan.daysOverdue)}</span>}
      {loan.returnedAt && <span className="block text-(length:--text-meta) text-muted-foreground">{t.loans.returnedOn} {formatDate(loan.returnedAt)}</span>}
    </span>
  );
}

export default function LoansPage() {
  const user = useCurrentUser();
  const isAdmin = user?.role === "Admin";
  const lp = useListParams({ sort: "number:desc", filters: { status: ALL, borrowerId: ALL } });
  const list = useGet<LoanDto[]>("/loans", lp.params);
  // Chip counts and borrower choices come from one unfiltered read.
  // shortcut: counts cover the newest 500 loans, upgrade with a counts endpoint if a site outgrows that.
  const everything = useGet<LoanDto[]>("/loans", { pageSize: 500 });
  const mine = everything.data ?? [];
  const count = (v: string) => mine.filter((l) => (v === ALL ? true : v === CLOSED ? l.displayStatus === "Rejected" || l.displayStatus === "Cancelled" : v === "Borrowed" ? l.displayStatus === "Borrowed" || l.displayStatus === "Overdue" : l.displayStatus === v)).length;
  const borrowers = [...new Map(mine.map((l) => [l.borrowerId, l.borrowerName])).entries()];

  if (!user) return null;
  const closed = lp.filters.status === CLOSED;
  const newLink = <Link href="/loans/new" className={buttonVariants()}><PlusLabel text={isAdmin ? t.loans.newAdmin : t.loans.newStaff} /></Link>;

  const columns: Column<LoanDto>[] = [
    ...(isAdmin ? [{ id: "borrower", header: t.loans.colBorrower, cell: (l: LoanDto) => <Person name={l.borrowerName} />, sortable: true }] : []),
    { id: "number", header: t.loans.colNumber, cell: (l) => <NumberLink record={l} />, sortable: true },
    { id: "items", header: t.loans.colItems, cell: (l) => <span className="line-clamp-1 max-w-72 whitespace-normal">{l.itemsSummary}</span>, hideOnMobile: true },
    { id: "loanDate", header: t.loans.colLoanDate, cell: (l) => <span className="tabular">{formatDate(l.loanDate)}</span>, sortable: true, hideOnMobile: true },
    { id: "expected", header: t.loans.colExpected, cell: (l) => <Due loan={l} />, sortable: true },
    { id: "status", header: t.loans.colStatus, cell: (l) => <LoanBadge status={l.displayStatus} />, sortable: true },
  ];

  return (
    <>
      <PageHeader title={t.loans.title} description={isAdmin ? t.loans.descAdmin : t.loans.descStaff} actions={newLink} />
      <FilterBar dirty={lp.dirty} onClear={lp.clear}>
        <Tabs className="col-span-2 sm:mr-auto" value={closed ? "closed" : "all"} onValueChange={(v) => lp.set({ status: v === "closed" ? CLOSED : ALL })}>
          <TabsList>
            <TabsTrigger value="all">{t.loans.tabAll}</TabsTrigger>
            <TabsTrigger value="closed">{t.loans.tabClosed}</TabsTrigger>
          </TabsList>
        </Tabs>
        <SearchBox value={lp.search} onChange={lp.setSearch} placeholder={t.loans.searchPlaceholder} />
        {isAdmin && (
          <SelectField className="w-56" aria-label={t.loans.colBorrower} value={lp.filters.borrowerId} onChange={(v) => lp.set({ borrowerId: v })}
            options={[{ value: ALL, label: t.loans.allBorrowers }, ...borrowers.map(([id, name]) => ({ value: String(id), label: name }))]} />
        )}
      </FilterBar>
      {!closed && (
        <FilterChips
          label={t.loans.colStatus}
          value={lp.filters.status}
          onChange={(v) => lp.set({ status: v })}
          chips={[
            { value: ALL, label: t.loans.tabAll, count: mine.length },
            ...TABS.map((s) => ({ value: s, label: t.status.loan[s], count: count(s) })),
          ]}
        />
      )}
      <LoadGate load={list}>
        <DataTable
          caption={t.loans.caption}
          {...tableProps(list, lp)}
          columns={columns}
          rowKey={(l) => l.id}
          rowLabel={(l) => l.number}
          rowClassName={(l) => (l.displayStatus === "Overdue" ? "bg-danger-soft hover:bg-danger-soft" : undefined)}
          mobileRow={(l) => (
            <div className="flex flex-col gap-2.5 px-5 py-3.5">
              {isAdmin ? <Person name={l.borrowerName} sub={<NumberLink record={l} />} /> : <span><NumberLink record={l} /></span>}
              <span className="text-(length:--text-label)">{l.itemsSummary}</span>
              <span className="flex items-start gap-2 text-(length:--text-meta)"><span>{t.loans.colExpected}:</span><Due loan={l} /></span>
              <span><LoanBadge status={l.displayStatus} /></span>
            </div>
          )}
          empty={lp.dirty
            ? <EmptyState title={t.loans.emptyFiltered} action={<Button variant="outline" onClick={lp.clear}>{t.common.clear}</Button>} />
            : <EmptyState title={t.loans.emptyTitle} body={isAdmin ? t.loans.emptyAdminBody : t.loans.emptyStaffBody} action={newLink} />}
        />
      </LoadGate>
    </>
  );
}
