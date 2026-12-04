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
import { PurchaseBadge } from "@/components/shared/status-badge";
import { EmptyState, LoadGate } from "@/components/shared/states";
import { tableProps, useCurrentUser, useGet, useListParams } from "@/lib/api";
import type { PurchaseDto } from "@/lib/api/purchases";
import { formatDate } from "@/lib/format";
import { t } from "@/lib/strings";
import type { PurchaseStatus } from "@/lib/types";

const ALL = "all";

const NumberLink = ({ record }: { record: PurchaseDto }) => (
  <Link href={`/purchases/view?id=${record.id}`} className="font-mono text-(length:--text-meta) font-medium text-link hover:underline">{record.number}</Link>
);
const CLOSED = "Rejected,Cancelled"; // the "Closed" tab is two statuses (PRD 6.6 status filter takes a comma list)
const TABS: PurchaseStatus[] = ["Pending Approval", "Approved", "Received"];

/** Number of requests in a tab, from the list's own meta (one row per request is enough). */
const useCount = (status: string) => useGet<PurchaseDto[]>("/purchase-requests", { pageSize: 1, status }).meta?.total;

export default function PurchasesPage() {
  const user = useCurrentUser();
  const lp = useListParams({ sort: "number:desc", filters: { status: ALL, requesterId: ALL } });
  const list = useGet<PurchaseDto[]>("/purchase-requests", lp.params);
  const requesters = useGet<{ id: number; name: string }[]>(user?.role === "Admin" ? "/users" : null, { pageSize: 500, sort: "name:asc" });
  const counts = { [ALL]: useCount(ALL), [TABS[0]]: useCount(TABS[0]), [TABS[1]]: useCount(TABS[1]), [TABS[2]]: useCount(TABS[2]) };

  if (!user) return null;
  const closed = lp.filters.status === CLOSED;
  const isAdmin = user.role === "Admin";
  const newLink = <Link href="/purchases/new" className={buttonVariants()}><PlusLabel text={t.purchases.new} /></Link>;

  const columns: Column<PurchaseDto>[] = [
    ...(isAdmin ? [{ id: "requester", header: t.purchases.colRequester, cell: (p: PurchaseDto) => <Person name={p.requesterName} />, sortable: true }] : []),
    { id: "number", header: t.purchases.colNumber, cell: (p) => <NumberLink record={p} />, sortable: true },
    { id: "items", header: t.purchases.colItems, cell: (p) => <span className="line-clamp-1 max-w-72 whitespace-normal">{p.lineSummary}</span>, hideOnMobile: true },
    { id: "neededBy", header: t.purchases.colNeededBy, cell: (p) => <span className="tabular">{formatDate(p.neededBy)}</span>, sortable: true },
    { id: "status", header: t.purchases.colStatus, cell: (p) => <PurchaseBadge status={p.status} />, sortable: true },
  ];

  return (
    <>
      <PageHeader title={t.purchases.title} description={isAdmin ? t.purchases.descAdmin : t.purchases.descStaff}
        actions={isAdmin ? <><Link href="/purchases/reorder" className={buttonVariants({ variant: "outline" })}>{t.purchases.reorderAction}</Link>{newLink}</> : newLink} />
      <FilterBar dirty={lp.dirty} onClear={lp.clear}>
        <Tabs className="col-span-2 sm:mr-auto" value={closed ? "closed" : "all"} onValueChange={(v) => lp.set({ status: v === "closed" ? CLOSED : ALL })}>
          <TabsList>
            <TabsTrigger value="all">{t.purchases.tabAll}</TabsTrigger>
            <TabsTrigger value="closed">{t.purchases.tabClosed}</TabsTrigger>
          </TabsList>
        </Tabs>
        <SearchBox value={lp.search} onChange={lp.setSearch} placeholder={t.purchases.searchPlaceholder} />
        {isAdmin && (
          <SelectField className="w-56" aria-label={t.purchases.colRequester} value={lp.filters.requesterId} onChange={(v) => lp.set({ requesterId: v })}
            options={[{ value: ALL, label: t.purchases.allRequesters }, ...(requesters.data ?? []).map((u) => ({ value: String(u.id), label: u.name }))]} />
        )}
      </FilterBar>
      {!closed && (
        <FilterChips
          label={t.purchases.colStatus}
          value={lp.filters.status}
          onChange={(v) => lp.set({ status: v })}
          chips={[
            { value: ALL, label: t.purchases.tabAll, count: counts[ALL] },
            ...TABS.map((s) => ({ value: s, label: t.status.purchase[s], count: counts[s] })),
            // Drafts have no chip of their own; show one while the list is filtered to them (after reorder drafts).
            ...(lp.filters.status === "Draft" ? [{ value: "Draft", label: t.status.purchase.Draft }] : []),
          ]}
        />
      )}
      <LoadGate load={list}>
        <DataTable
          caption={t.purchases.caption}
          {...tableProps(list, lp)}
          columns={columns}
          rowKey={(p) => p.id}
          rowLabel={(p) => p.number}
          mobileRow={(p) => (
            <div className="flex flex-col gap-2.5 px-5 py-3.5">
              {isAdmin ? <Person name={p.requesterName} sub={<NumberLink record={p} />} /> : <span><NumberLink record={p} /></span>}
              <span className="text-(length:--text-label)">{p.lineSummary}</span>
              <span className="tabular text-(length:--text-meta) text-muted-foreground">{t.purchases.colNeededBy}: {formatDate(p.neededBy)}</span>
              <span><PurchaseBadge status={p.status} /></span>
            </div>
          )}
          empty={lp.dirty
            ? <EmptyState title={t.purchases.emptyFiltered} action={<Button variant="outline" onClick={lp.clear}>{t.common.clear}</Button>} />
            : <EmptyState title={t.purchases.emptyTitle} body={isAdmin ? t.purchases.emptyAdminBody : t.purchases.emptyStaffBody} action={newLink} />}
        />
      </LoadGate>
    </>
  );
}
