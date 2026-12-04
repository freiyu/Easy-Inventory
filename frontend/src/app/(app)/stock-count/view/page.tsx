"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ScanButton } from "@/components/scan/scan";
import { ConfirmDialog, FormDialog } from "@/components/shared/dialogs";
import { DownloadButton } from "@/components/shared/download-button";
import { FilterBar, SearchBox } from "@/components/shared/filter-bar";
import { Field } from "@/components/shared/form-field";
import { PageHeader } from "@/components/shared/page-header";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { LoadGate, RecordNotFound, TableSkeleton } from "@/components/shared/states";
import { ItemChooser } from "@/components/stock-count/item-chooser";
import { useQueryId } from "@/hooks/use-query-id";
import { api, useGet } from "@/lib/api";
import type { CountDto, CountLineDto, CountSaveDto } from "@/lib/api/counts";
import type { ItemDto } from "@/lib/api/master";
import { formatDateTime, formatNumber } from "@/lib/format";
import { serverErrors, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";
import { cn } from "@/lib/utils";

function CountView() {
  const id = useQueryId();
  const load = useGet<CountDto>(id ? `/stock-counts/${id}` : null);
  if (load.errorStatus === 404) return <RecordNotFound backHref="/stock-count" backLabel={t.stockCount.notFoundBack} />;
  return <LoadGate load={load} skeleton={<TableSkeleton />}>{load.data && <Count key={load.data.id} count={load.data} />}</LoadGate>;
}

type Dialog = "save" | "rename" | "delete" | "add" | null;

function Count({ count }: { count: CountDto }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [removing, setRemoving] = useState<CountLineDto | null>(null);
  const [summary, setSummary] = useState<CountDto | null>(null);
  const drafts = useDrafts(count);

  // Typed numbers must be on the server before the summary is shown and saved.
  const askSave = async () => {
    const unsaved = await drafts.flush();
    if (unsaved.length) return void toast.error(t.stockCount.unsaved(unsaved.join(", ")));
    const fresh = await api.counts.one(count.id); // the summary shows exactly what the server will apply
    if (!fresh.success) return void toast.error(fresh.error.message);
    if (fresh.data.totals.counted === 0) return void toast.error(t.errors.countNothing);
    setSummary(fresh.data);
    setDialog("save");
  };
  const remove = async (line: CountLineDto) => {
    const r = await api.counts.removeItem(count.id, line.itemId);
    if (r.success) drafts.drop(line.itemId);
    return r;
  };
  const saveButton = <Button disabled={count.totals.items === 0} onClick={askSave}>{t.stockCount.save}</Button>;

  return (
    <>
      <PageHeader
        title={count.name}
        description={t.stockCount.countingHelp}
        crumbs={[{ label: t.stockCount.title, href: "/stock-count" }, { label: count.name }]}
        actions={
          <>
            <Button variant="outline" onClick={() => setDialog("rename")}><Pencil aria-hidden="true" />{t.stockCount.rename}</Button>
            <Button variant="destructive" onClick={() => setDialog("delete")}><Trash2 aria-hidden="true" />{t.stockCount.delete}</Button>
            {count.saveCount > 0 && <DownloadButton variant="outline" run={() => api.counts.export(count.id)} label={t.common.exportExcel} busyLabel={t.common.exporting} />}
            {saveButton}
          </>
        }
      />
      <Counting count={count} drafts={drafts} onRemove={setRemoving} />
      <div className="mt-4 flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={() => setDialog("add")}><Plus aria-hidden="true" />{t.stockCount.addItems}</Button>
        {saveButton}
      </div>
      <History saves={count.saves} />

      {dialog === "save" && summary && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={t.stockCount.saveTitle(count.name)}
          description={t.stockCount.saveBody(summary.totals.differences, summary.totals.notCounted)}
          confirmLabel={t.stockCount.saveConfirm}
          onConfirm={async () => {
            const r = await api.counts.save(count.id);
            if (r.success) toast.success(t.stockCount.saved);
            return r;
          }}
        >
          <ul className="flex max-h-52 flex-col gap-1 overflow-y-auto">
            {summary.lines.some((l) => l.serialized) && (
              <li className="text-muted-foreground">{t.stockCount.skippedSerial(summary.lines.filter((l) => l.serialized).map((l) => l.name).join(", "))}</li>
            )}
            {summary.lines.filter((l) => l.difference).map((l) => (
              <li key={l.itemId} className="flex justify-between gap-3">
                <span className="min-w-0 break-words">
                  {l.name}
                  <span className="tabular block text-(length:--text-meta) text-muted-foreground">{t.stockCount.compare(formatNumber(l.systemStock!), formatNumber(l.counted!), l.unit)}</span>
                </span>
                <Difference value={l.difference} />
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          open
          destructive
          onOpenChange={(o) => !o && setDialog(null)}
          title={t.stockCount.deleteTitle(count.name)}
          description={t.stockCount.deleteBody}
          confirmLabel={t.stockCount.delete}
          onConfirm={async () => {
            const r = await api.counts.remove(count.id);
            if (r.success) { toast.success(t.stockCount.deleted); router.push("/stock-count"); }
            return r;
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          open
          destructive
          onOpenChange={(o) => !o && setRemoving(null)}
          title={t.stockCount.removeTitle(removing.name)}
          description={removing.counted === null ? t.stockCount.removeEmptyBody : t.stockCount.removeBody}
          confirmLabel={t.stockCount.removeItem(removing.name)}
          onConfirm={() => remove(removing)}
        />
      )}
      {dialog === "rename" && <RenameDialog count={count} onClose={() => setDialog(null)} />}
      {dialog === "add" && <AddDialog count={count} onClose={() => setDialog(null)} />}
    </>
  );
}

function RenameDialog({ count, onClose }: { count: CountDto; onClose: () => void }) {
  const [name, setName] = useState(count.name);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  const submit = async () => {
    setPending(true);
    const r = await api.counts.rename(count.id, name);
    setPending(false);
    if (!r.success) return setErrors(serverErrors(r.error));
    toast.success(t.stockCount.renamed);
    onClose();
  };
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t.stockCount.rename} submitLabel={t.common.save} pending={pending} onSubmit={submit} error={errors._form}>
      <Field label={t.fields.countName} required error={errors.name}>
        {(p) => <Input {...p} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />}
      </Field>
    </FormDialog>
  );
}

function AddDialog({ count, onClose }: { count: CountDto; onClose: () => void }) {
  const [chosen, setChosen] = useState<ItemDto[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  const submit = async () => {
    setPending(true);
    const r = await api.counts.addItems(count.id, chosen.map((i) => i.id));
    setPending(false);
    if (!r.success) return setErrors(serverErrors(r.error));
    toast.success(t.stockCount.added);
    onClose();
  };
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t.stockCount.addItems} description={t.stockCount.addDesc} submitLabel={t.stockCount.add} pending={pending} onSubmit={submit} error={errors._form}>
      <ItemChooser chosen={chosen} onChange={(items) => { setChosen(items); setErrors({}); }} taken={count.lines.map((l) => l.itemId)} error={errors.itemIds} />
    </FormDialog>
  );
}

const signed = (n: number) => (n > 0 ? `+${formatNumber(n)}` : formatNumber(n));

function Difference({ value: d }: { value: number | null }) {
  if (d === null) return <span className="text-muted-foreground">{t.stockCount.notCounted}</span>;
  return <span className={cn("tabular font-(weight:--weight-heavy)", d < 0 ? "text-danger-icon" : d > 0 ? "text-success-icon" : "text-muted-foreground")}>{signed(d)}</span>;
}

/** `sent` is on its way, `saved` is on the server, `typed` still needs saving (or was refused). */
interface Draft { text: string; state: "typed" | "sent" | "saved"; error?: string; seen?: CountDto }

/**
 * Typed counts live above the list, so filtering or reviewing never drops one. Saves run one after another in the
 * order they were made.
 */
function useDrafts(count: CountDto) {
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const current = useRef(drafts);
  const queue = useRef(Promise.resolve());
  const put = (id: number, draft: Draft) => {
    current.current = { ...current.current, [id]: draft };
    setDrafts(current.current);
  };
  const save = (line: CountLineDto) => {
    const draft = current.current[line.itemId];
    if (!draft || draft.state !== "typed") return;
    const text = draft.text.trim();
    if (text !== "" && !/^\d+$/.test(text)) return put(line.itemId, { ...draft, error: t.stockCount.wholeNumber });
    put(line.itemId, { text: draft.text, state: "sent" });
    queue.current = queue.current.then(async () => {
      // Sent even when the figure is unchanged: counting again takes the stock of this moment.
      const r = await api.counts.type(count.id, line.itemId, text === "" ? null : Number(text));
      const latest = current.current[line.itemId];
      const error = r.success ? undefined : (r.error.fields?.counted ?? r.error.message);
      if (error) toast.error(`${line.name}: ${error}`);
      if (latest.state === "sent" && latest.text === draft.text) put(line.itemId, { text: draft.text, state: error ? "typed" : "saved", error, seen: count });
    });
  };
  return {
    drafts,
    /**
     * What to show over the server's value. A saved entry only covers the gap until newer data arrives; after that
     * the server decides (the item may have been removed, or the count saved elsewhere).
     */
    shown: (id: number) => { const d = drafts[id]; return d && (d.state !== "saved" || d.seen === count) ? d : undefined; },
    drop: (id: number) => { const rest = { ...current.current }; delete rest[id]; current.current = rest; setDrafts(rest); },
    type: (id: number, text: string) => put(id, { text, state: "typed" }),
    save,
    /** Waits for the saves under way and returns the names of the items that are still not saved. */
    flush: async () => {
      await queue.current;
      return count.lines.filter((l) => current.current[l.itemId] && current.current[l.itemId].state !== "saved").map((l) => l.name);
    },
  };
}
type Drafts = ReturnType<typeof useDrafts>;

type Show = "all" | "open" | "done";

function Counting({ count, drafts, onRemove }: { count: CountDto; drafts: Drafts; onRemove: (line: CountLineDto) => void }) {
  const [search, setSearch] = useState("");
  const [show, setShowState] = useState<Show>("all");
  // Membership is decided when the filter is chosen: a row must not leave from under the finger once counted.
  const [ids, setIds] = useState<Set<number> | null>(null);
  const setShow = (next: Show) => {
    setShowState(next);
    setIds(next === "all" ? null : new Set(count.lines.filter((l) => (next === "done") === (l.counted !== null)).map((l) => l.itemId)));
  };
  const list = useRef<HTMLUListElement>(null);
  const [scanned, setScanned] = useState<number | null>(null);
  // After a scan the item's field gets the cursor, once the dialog has given the focus back.
  useEffect(() => {
    if (scanned === null) return;
    const timer = setTimeout(() => { document.getElementById(`count-${scanned}`)?.focus(); setScanned(null); }, 250);
    return () => clearTimeout(timer);
  }, [scanned]);
  const { totals } = count;
  const needle = search.trim().toLowerCase();
  const lines = count.lines.filter((l) =>
    (!ids || ids.has(l.itemId)) && (!needle || `${l.name} ${l.code}`.toLowerCase().includes(needle)));
  /** Enter goes to the next field; leaving a field saves it. */
  const next = (input: HTMLInputElement) => {
    const all = Array.from(list.current?.querySelectorAll("input") ?? []);
    const target = all[all.indexOf(input) + 1];
    if (target) target.focus();
    else input.blur();
  };

  return (
    <>
      <Card size="sm" className="mb-(--panel-gap) gap-2.5 px-(--card-spacing)">
        <p className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-(weight:--weight-bold) text-heading">{t.stockCount.progress(totals.counted, totals.items)}</span>
          <span className="text-(length:--text-label) text-muted-foreground">{t.stockCount.differencesSoFar(totals.differences)}</span>
        </p>
        <div className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className="h-full rounded-full bg-heading" style={{ width: `${(100 * totals.counted) / Math.max(1, totals.items)}%` }} />
        </div>
      </Card>
      <FilterBar dirty={!!search} onClear={() => setSearch("")}>
        <SearchBox value={search} onChange={setSearch} placeholder={t.stockCount.search} />
        <ScanButton onFound={(found) => {
          const line = count.lines.find((l) => l.itemId === found.id);
          if (!line) return void toast.error(t.scan.notInCount(found.name));
          setSearch(line.code);
          setShow("all");
          setScanned(line.itemId);
        }} />
      </FilterBar>
      <div className="mb-4">
        <SegmentedControl label={t.stockCount.show} value={show} onChange={(v) => setShow(v as Show)}
          chips={[{ value: "all", label: t.stockCount.showAll, count: totals.items }, { value: "open", label: t.stockCount.notCounted, count: totals.notCounted }, { value: "done", label: t.stockCount.showDone, count: totals.counted }]} />
      </div>
      {/* One list for every width: a second copy for phones would duplicate the inputs. */}
      <Card size="sm" className="gap-0 overflow-hidden p-0">
        {lines.length === 0 && <p className="px-5 py-7 text-muted-foreground sm:px-7">{count.lines.length === 0 ? t.stockCount.noItems : t.stockCount.noMatch}</p>}
        <ul ref={list} className="flex flex-col divide-y">
          {lines.map((l) => <CountRow key={l.itemId} line={l} drafts={drafts} next={next} onRemove={onRemove} />)}
        </ul>
      </Card>
    </>
  );
}

/** Kept when the field is left. An emptied field clears the count. */
function CountRow({ line, drafts, next, onRemove }: { line: CountLineDto; drafts: Drafts; next: (input: HTMLInputElement) => void; onRemove: (line: CountLineDto) => void }) {
  const draft = drafts.shown(line.itemId);
  const value = draft?.text ?? (line.counted === null ? "" : String(line.counted));
  const error = draft?.error;
  const errorId = `count-${line.itemId}-error`;

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_7rem_auto] sm:px-7">
      <span className="min-w-0">
        <span className="block font-(weight:--weight-bold) break-words text-heading">{line.name}</span>
        <span className="block text-(length:--text-meta) text-muted-foreground">
          <span className="font-mono">{line.code}</span>
          {line.location && ` · ${line.location}`}
          {!line.itemActive && <span className="font-(weight:--weight-bold) text-danger-icon"> · {t.status.active.Inactive}</span>}
          <span className="tabular"> · {line.systemStock === null ? line.unit : t.stockCount.systemWas(formatNumber(line.systemStock), line.unit)}</span>
        </span>
      </span>
      <span className="justify-self-end sm:order-3"><Difference value={line.difference} /></span>
      {line.serialized ? <span className="w-28 text-(length:--text-meta) text-muted-foreground">{t.stockCount.bySerial}</span> : <Input
        id={`count-${line.itemId}`}
        className="w-28"
        inputMode="numeric"
        aria-label={t.stockCount.countedFor(line.name)}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? errorId : undefined}
        placeholder={t.stockCount.countPlaceholder}
        value={value}
        onFocus={(e) => e.target.select()}
        // Typing the same digits over a selection changes nothing for React, but it is a new count.
        onBeforeInput={() => drafts.type(line.itemId, value)}
        onChange={(e) => drafts.type(line.itemId, e.target.value)}
        onBlur={() => drafts.save(line)}
        // Enter only moves on: re-sending a stored figure would take the stock of now and invent a difference.
        onKeyDown={(e) => e.key === "Enter" && next(e.currentTarget)}
      />}
      <Button type="button" variant="ghost" size="icon" className="justify-self-end sm:order-4" aria-label={t.stockCount.removeItem(line.name)} onClick={() => onRemove(line)}>
        <X className="size-4" aria-hidden="true" />
      </Button>
      {error && <span id={errorId} role="alert" className="col-span-2 text-(length:--text-meta) text-danger-icon sm:order-5 sm:col-start-2">{error}</span>}
    </li>
  );
}

/** Every save, newest first; the newest is open. Only differences are listed; the Excel export has every figure. */
function History({ saves }: { saves: CountSaveDto[] }) {
  return (
    <Card size="sm" className="mt-(--panel-gap) gap-0 overflow-hidden p-0">
      <h2 className="px-5 py-4 text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading sm:px-7">{t.stockCount.history}</h2>
      {saves.length === 0 && <p className="border-t px-5 py-5 text-muted-foreground sm:px-7">{t.stockCount.historyEmpty}</p>}
      {saves.map((x, i) => (
        <details key={x.id} open={i === 0} className="border-t px-5 py-3 sm:px-7">
          <summary className="flex min-h-(--control-height) cursor-pointer flex-wrap items-center gap-x-3">
            <span className="tabular font-(weight:--weight-bold) text-heading">{formatDateTime(x.savedAt)}</span>
            <span className="text-(length:--text-meta) text-muted-foreground">{x.savedByName}</span>
            {x.transactionId
              ? <Link href={`/stock/view?id=${x.transactionId}`} className="font-mono text-(length:--text-meta) text-link hover:underline">{x.transactionNumber}</Link>
              : <span className="text-(length:--text-meta) text-muted-foreground">{t.stockCount.noAdjustment}</span>}
          </summary>
          <ul className="flex flex-col divide-y">
            {x.lines.filter((l) => l.difference !== 0).map((l) => (
              <li key={l.itemId} className="flex items-baseline justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="break-words">{l.name}</span>
                  <span className="tabular block text-(length:--text-meta) text-muted-foreground">
                    {t.stockCount.colSystem}: {formatNumber(l.systemStock)} {l.unit} · {t.stockCount.colCounted}: {formatNumber(l.counted)} {l.unit}
                  </span>
                </span>
                <Difference value={l.difference} />
              </li>
            ))}
          </ul>
          <p className="py-2 text-(length:--text-meta) text-muted-foreground">{t.stockCount.matched(x.lines.filter((l) => l.difference === 0).length)}</p>
        </details>
      ))}
    </Card>
  );
}

export default function StockCountViewPage() {
  return <Suspense fallback={<TableSkeleton />}><CountView /></Suspense>;
}
