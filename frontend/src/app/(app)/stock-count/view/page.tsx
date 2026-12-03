"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CountBadge, scopeText } from "@/components/shared/count-badge";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { DownloadButton } from "@/components/shared/download-button";
import { FilterBar, SearchBox } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { SelectField } from "@/components/shared/select-field";
import { LoadGate, RecordNotFound, TableSkeleton } from "@/components/shared/states";
import { useQueryId } from "@/hooks/use-query-id";
import { api, useGet } from "@/lib/api";
import type { CountDto, CountLineDto } from "@/lib/api/counts";
import { formatDate, formatNumber } from "@/lib/format";
import { t } from "@/lib/strings";
import { cn } from "@/lib/utils";

function CountView() {
  const id = useQueryId();
  const load = useGet<CountDto>(id ? `/stock-counts/${id}` : null);
  if (load.errorStatus === 404) return <RecordNotFound backHref="/stock-count" backLabel={t.stockCount.notFoundBack} />;
  return <LoadGate load={load} skeleton={<TableSkeleton />}>{load.data && <Session key={load.data.id} count={load.data} />}</LoadGate>;
}

function Session({ count }: { count: CountDto }) {
  const [reviewing, setReviewing] = useState(false);
  const [dialog, setDialog] = useState<"approve" | "cancel" | null>(null);
  const open = count.status === "Open";
  const results = !open || reviewing;
  const crumbs = [{ label: t.stockCount.title, href: "/stock-count" }, { label: count.number }];
  const exportButton = <DownloadButton variant="outline" run={() => api.counts.export(count.id)} label={t.common.exportExcel} busyLabel={t.common.exporting} />;

  return (
    <>
      <PageHeader
        title={reviewing && open ? t.stockCount.reviewTitle(count.number) : count.number}
        description={open ? `${scopeText(count)}. ${reviewing ? t.stockCount.reviewHelp : t.stockCount.countingHelp}` : undefined}
        crumbs={crumbs}
        badge={<CountBadge status={count.status} />}
        actions={
          !open ? exportButton : reviewing ? (
            <>
              <Button variant="outline" onClick={() => setReviewing(false)}>{t.stockCount.back}</Button>
              {exportButton}
              <Button disabled={count.totals.counted === 0} onClick={() => setDialog("approve")}>{t.stockCount.approve}</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setDialog("cancel")}>{t.stockCount.cancel}</Button>
              <Button onClick={() => setReviewing(true)}>{t.stockCount.review}</Button>
            </>
          )
        }
      />
      {!open && <Details count={count} />}
      {results ? <Results count={count} /> : <Counting count={count} />}

      {dialog === "approve" && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={t.stockCount.approveTitle(count.number)}
          description={t.stockCount.approveBody(count.totals.differences, count.totals.notCounted)}
          confirmLabel={t.stockCount.approve}
          onConfirm={async () => {
            const r = await api.counts.approve(count.id);
            if (r.success) toast.success(t.stockCount.approved);
            return r;
          }}
        />
      )}
      {dialog === "cancel" && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={t.stockCount.cancelTitle(count.number)}
          description={t.stockCount.cancelBody}
          confirmLabel={t.stockCount.cancel}
          destructive
          onConfirm={async () => {
            const r = await api.counts.cancel(count.id);
            if (r.success) toast.success(t.stockCount.cancelled);
            return r;
          }}
        />
      )}
    </>
  );
}

const signed = (n: number) => (n > 0 ? `+${formatNumber(n)}` : formatNumber(n));

function Difference({ line }: { line: CountLineDto }) {
  const d = line.difference;
  if (d === null) return <span className="text-muted-foreground">{t.stockCount.notCounted}</span>;
  return <span className={cn("tabular font-(weight:--weight-heavy)", d < 0 ? "text-danger-icon" : d > 0 ? "text-success-icon" : "text-muted-foreground")}>{signed(d)}</span>;
}

type Show = "all" | "open" | "done";

function Counting({ count }: { count: CountDto }) {
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<Show>("all");
  const { totals } = count;
  const needle = search.trim().toLowerCase();
  const lines = count.lines.filter((l) =>
    (show === "all" || (show === "done") === (l.counted !== null)) && (!needle || `${l.name} ${l.code}`.toLowerCase().includes(needle)));

  return (
    <>
      <Card size="sm" className="mb-(--panel-gap) gap-2.5 px-(--card-spacing)">
        <p className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-(weight:--weight-bold) text-heading">{t.stockCount.progress(totals.counted, totals.items)}</span>
          <span className="text-(length:--text-label) text-muted-foreground">{t.stockCount.differencesSoFar(totals.differences)}</span>
        </p>
        <div className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className="h-full rounded-full bg-primary" style={{ width: `${(100 * totals.counted) / Math.max(1, totals.items)}%` }} />
        </div>
      </Card>
      <FilterBar dirty={!!search || show !== "all"} onClear={() => { setSearch(""); setShow("all"); }}>
        <SearchBox value={search} onChange={setSearch} placeholder={t.stockCount.search} />
        <SelectField className="w-48" aria-label={t.stockCount.colStatus} value={show} onChange={(v) => setShow(v as Show)}
          options={[{ value: "all", label: t.stockCount.showAll }, { value: "open", label: t.stockCount.notCounted }, { value: "done", label: t.stockCount.colCounted }]} />
      </FilterBar>
      {/* One list for every width: a second copy for phones would duplicate the inputs. */}
      <Card size="sm" className="gap-0 overflow-hidden p-0">
        {lines.length === 0 && <p className="px-5 py-7 text-muted-foreground sm:px-7">{t.stockCount.noRows}</p>}
        <ul className="flex flex-col divide-y">
          {lines.map((l) => <CountRow key={l.itemId} countId={count.id} line={l} />)}
        </ul>
      </Card>
    </>
  );
}

/** Saved when the field is left (or Enter). An emptied field clears the count. */
function CountRow({ countId, line }: { countId: number; line: CountLineDto }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const value = draft ?? (line.counted === null ? "" : String(line.counted));
  const errorId = `count-${line.itemId}-error`;

  const save = async () => {
    if (draft === null) return;
    const text = draft.trim();
    if (text !== "" && !/^\d+$/.test(text)) return setError(t.stockCount.wholeNumber);
    const next = text === "" ? null : Number(text);
    if (next !== line.counted) {
      const r = await api.counts.save(countId, line.itemId, next);
      if (!r.success) return setError(r.error.fields?.counted ?? r.error.message);
    }
    setError("");
    setDraft(null);
  };

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_7rem_8rem] sm:px-7">
      <span className="min-w-0">
        <span className="block font-(weight:--weight-bold) break-words text-heading">{line.name}</span>
        <span className="tabular block text-(length:--text-meta) text-muted-foreground">
          {line.systemStock === null ? line.unit : t.stockCount.systemWas(formatNumber(line.systemStock), line.unit)}
        </span>
      </span>
      <span className="justify-self-end sm:order-3"><Difference line={line} /></span>
      <Input
        className="w-28"
        inputMode="numeric"
        aria-label={t.stockCount.countedFor(line.name)}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? errorId : undefined}
        placeholder={t.stockCount.countPlaceholder}
        value={value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      {error && <span id={errorId} role="alert" className="text-(length:--text-meta) text-danger-icon sm:order-4">{error}</span>}
    </li>
  );
}

type Group = "differences" | "matching" | "notCounted";

function Results({ count }: { count: CountDto }) {
  const [group, setGroup] = useState<Group>("differences");
  const { totals } = count;
  const lines = count.lines.filter((l) =>
    group === "notCounted" ? l.counted === null : l.counted !== null && (group === "differences") === (l.difference !== 0));
  const qty = (n: number | null, unit: string) => (n === null ? "-" : `${formatNumber(n)} ${unit}`);

  return (
    <>
      <div className="mb-4">
        <SegmentedControl label={t.stockCount.colStatus} value={group} onChange={(v) => setGroup(v as Group)}
          chips={(["differences", "matching", "notCounted"] as const).map((g) => ({ value: g, label: t.stockCount[g], count: totals[g] }))} />
      </div>
      <Card size="sm" className="gap-0 overflow-hidden p-0">
        {lines.length === 0 ? <p className="px-5 py-7 text-muted-foreground sm:px-7">{t.stockCount.noRows}</p> : (
          <>
            <div className="hidden sm:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.stockCount.colItem}</TableHead>
                    <TableHead className="text-right">{t.stockCount.colSystem}</TableHead>
                    <TableHead className="text-right">{t.stockCount.colCounted}</TableHead>
                    <TableHead className="text-right">{t.stockCount.colDifference}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((l) => (
                    <TableRow key={l.itemId}>
                      <TableCell className="font-(weight:--weight-bold) whitespace-normal text-heading">{l.name}</TableCell>
                      <TableCell className="tabular text-right">{qty(l.systemStock, l.unit)}</TableCell>
                      <TableCell className="tabular text-right">{qty(l.counted, l.unit)}</TableCell>
                      <TableCell className="text-right"><Difference line={l} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="flex flex-col divide-y sm:hidden">
              {lines.map((l) => (
                <li key={l.itemId} className="flex flex-col gap-1 px-5 py-3.5">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="font-(weight:--weight-bold) text-heading">{l.name}</span>
                    <Difference line={l} />
                  </span>
                  {l.counted !== null && <span className="tabular text-(length:--text-meta) text-muted-foreground">{t.stockCount.colSystem}: {qty(l.systemStock, l.unit)} · {t.stockCount.colCounted}: {qty(l.counted, l.unit)}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}

function Details({ count }: { count: CountDto }) {
  const approved = count.status === "Approved";
  const rows: [string, React.ReactNode][] = [
    [t.stockCount.colScope, scopeText(count)],
    [t.stockCount.colStarted, `${formatDate(count.createdAt)} · ${count.createdByName}`],
    [approved ? t.stockCount.statusName.Approved : t.stockCount.statusName.Cancelled, `${formatDate(count.closedAt)} · ${count.closedByName}`],
    [t.stockCount.adjustment, count.transactionId
      ? <Link key="tx" href={`/stock/view?id=${count.transactionId}`} className="font-mono text-link hover:underline">{count.transactionNumber}</Link>
      : approved ? t.stockCount.noDifference : t.stockCount.stockUnchanged],
  ];
  return (
    <Card size="sm" className="mb-(--panel-gap) gap-4">
      <h2 className="px-(--card-spacing) text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.stockCount.detailTitle}</h2>
      <dl className="grid gap-x-6 gap-y-4 px-(--card-spacing) sm:grid-cols-2">
        {rows.map(([term, value]) => (
          <div key={term} className="flex flex-col gap-0.5">
            <dt className="text-(length:--text-meta) text-muted-foreground">{term}</dt>
            <dd className="font-(weight:--weight-bold) text-heading">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export default function StockCountViewPage() {
  return <Suspense fallback={<TableSkeleton />}><CountView /></Suspense>;
}
