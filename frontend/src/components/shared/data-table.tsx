"use client";

import { useMemo, useSyncExternalStore } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3, EllipsisVertical, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectField } from "@/components/shared/select-field";
import type { ListMeta } from "@/lib/api";
import { t } from "@/lib/strings";
import { cn } from "@/lib/utils";

export interface Column<T> {
  id: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** Makes the column sortable. The column id is the `sort` field sent to the API. */
  sortable?: boolean;
  /** Right-aligned with tabular figures (PRD 5.5, DESIGN.md). */
  numeric?: boolean;
  hideOnMobile?: boolean;
  /** Used as the card title on mobile; defaults to the first column. */
  primary?: boolean;
  /** Always shown; the column picker cannot hide it. */
  required?: boolean;
  /** Hidden until the viewer turns it on in the column picker; their own choice replaces this default. */
  defaultHidden?: boolean;
  className?: string;
}

export interface RowAction {
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  destructive?: boolean;
  hidden?: boolean;
  /** Draws a divider above this action. */
  separated?: boolean;
}

const PAGE_SIZES = [10, 25, 50, 100];

/**
 * Shows one page of rows that the API already searched, filtered, sorted and paged (PRD 6.6).
 * Search and filter controls live on the page (see useListParams); this draws the table, the sort
 * buttons, the pager and the mobile card layout, and reports clicks through the on* callbacks.
 */
export function DataTable<T>({
  rows, meta, sort, onSortChange, onPageChange, onPageSizeChange, columns: allColumns, rowKey, rowLabel, actions, empty, caption, minWidth, busy, columnsKey, toolbar, summary, mobileRow, rowClassName,
}: {
  rows: T[];
  meta: ListMeta;
  /** Current sort as sent to the API, "field:asc" or "field:desc". */
  sort: string;
  onSortChange: (sort: string) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  rowLabel: (row: T) => string;
  actions?: (row: T) => RowAction[];
  empty: React.ReactNode;
  caption: string;
  minWidth?: string;
  /** A newer query is loading; the rows shown belong to the previous one. */
  busy?: boolean;
  /** Turns on the column picker; the viewer's choice is remembered in this browser under this key. */
  columnsKey?: string;
  /** Extra controls (for example Export) shown next to the column picker above the table. */
  toolbar?: React.ReactNode;
  /** A short line at the left of the toolbar, for example the number of results. */
  summary?: string;
  /** Draws one row on phones instead of the label and value pairs. `menu` holds the row actions. */
  /** `shows` says whether the column picker has a column turned on. */
  mobileRow?: (row: T, menu: React.ReactNode, shows: (id: string) => boolean) => React.ReactNode;
  /** Extra classes of one row, for example the tint of an overdue loan. */
  rowClassName?: (row: T) => string | undefined;
}) {
  const [hidden, setHidden] = useHiddenColumns(columnsKey, allColumns.filter((c) => c.defaultHidden).map((c) => c.id));
  if (meta.total === 0) return <>{empty}</>;
  const columns = allColumns.filter((c) => c.required || !hidden.includes(c.id));

  const [sortField, sortDir] = sort.split(":");
  const { pageSize, total } = meta;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = meta.page; // the server clamps a page past the end, so the rows always belong to this page
  const start = (current - 1) * pageSize;

  const toggleSort = (id: string) => onSortChange(`${id}:${sortField === id && sortDir === "asc" ? "desc" : "asc"}`);

  const pages = Array.from({ length: pageCount }, (_, i) => i + 1).filter(
    (p) => p === 1 || p === pageCount || Math.abs(p - current) <= 1,
  );

  return (
    <div className={cn("flex flex-col gap-3", busy && "opacity-60 transition-opacity duration-(--duration-hover) ease-(--ease-out)")} aria-busy={busy}>
      <Card className="gap-0 pt-2 pb-1">
        {(columnsKey || toolbar || summary) && (
          <div className="flex flex-wrap items-center justify-end gap-2 px-3 py-2 sm:px-5">
            {summary && <p className="mr-auto px-2 text-(length:--text-label) text-muted-foreground">{summary}</p>}
            {columnsKey && <ColumnPicker columns={allColumns} hidden={hidden} onChange={setHidden} />}
            {toolbar}
          </div>
        )}
        <div className="hidden md:block">
          <Table style={minWidth ? { minWidth } : undefined}>
            <caption className="sr-only">{caption}</caption>
            <TableHeader>
              <TableRow>
                {columns.map((c) => (
                  <TableHead
                    key={c.id}
                    className={cn(c.numeric && "text-right", c.className)}
                    aria-sort={sortField === c.id ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                  >
                    {c.sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(c.id)}
                        aria-label={t.common.sortBy(c.header)}
                        className={cn("inline-flex items-center gap-1 rounded-sm align-middle transition-colors duration-(--duration-hover) ease-(--ease-out) hover:text-foreground", c.numeric && "flex-row-reverse")}
                      >
                        {c.header}
                        {sortField === c.id ? (sortDir === "asc" ? <ArrowUp className="size-4" aria-hidden="true" /> : <ArrowDown className="size-4" aria-hidden="true" />) : <ChevronsUpDown className="size-4 text-muted-foreground" aria-hidden="true" />}
                      </button>
                    ) : c.header}
                  </TableHead>
                ))}
                {actions && <TableHead className="w-12"><span className="sr-only">{t.common.actions}</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={rowKey(row)} className={rowClassName?.(row)}>
                  {columns.map((c) => (
                    <TableCell key={c.id} className={cn(c.numeric && "tabular text-right", c.className)}>{c.cell(row)}</TableCell>
                  ))}
                  {actions && (
                    <TableCell className="w-12 py-1"><RowMenu label={rowLabel(row)} actions={actions(row)} /></TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <ul className={cn("flex flex-col divide-y md:hidden", (columnsKey || toolbar || summary) && "border-t")} aria-label={caption}>
          {rows.map((row) => {
            const first = columns.find((c) => c.primary) ?? columns[0];
            const rest = columns.filter((c) => c !== first);
            const menu = actions && <RowMenu label={rowLabel(row)} actions={actions(row)} />;
            if (mobileRow) return <li key={rowKey(row)} className={rowClassName?.(row)}>{mobileRow(row, menu, (id) => columns.some((c) => c.id === id))}</li>;
            return (
              <li key={rowKey(row)}>
                <div className="flex flex-col gap-2.5 py-3.5">
                  <div className="flex items-center justify-between gap-2 px-5">
                    <div className="min-w-0 font-(weight:--weight-bold) text-heading">{first.cell(row)}</div>
                    {menu}
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-5 text-(length:--text-table)">
                    {rest.filter((c) => !c.hideOnMobile).map((c) => (
                      <div key={c.id} className="col-span-2 grid grid-cols-subgrid items-center">
                        <dt className="text-muted-foreground">{c.header}</dt>
                        <dd className={cn("min-w-0 text-right text-foreground", c.numeric && "tabular")}>{c.cell(row)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </li>
            );
          })}
        </ul>

        <div className="flex flex-col items-center justify-between gap-3 border-t px-5 py-3.5 text-(length:--text-table) text-muted-foreground sm:flex-row sm:px-7">
          <p aria-live="polite">{t.common.showing(start + 1, Math.min(start + pageSize, total), total)}</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <div className="flex items-center gap-2">
              <span aria-hidden="true">{t.common.rowsPerPage}</span>
              <SelectField
                size="sm"
                className="w-20"
                value={String(pageSize)}
                onChange={(v) => onPageSizeChange(Number(v))}
                options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
                aria-label={t.common.rowsPerPage}
              />
            </div>
            <nav className="flex flex-wrap items-center justify-center gap-2" aria-label={t.nav.pagination}>
              <Button variant="outline" size="sm" disabled={current === 1} onClick={() => onPageChange(current - 1)}>{t.common.previous}</Button>
              {pages.map((p, i) => (
                <span key={p} className="flex items-center gap-1">
                  {i > 0 && p - pages[i - 1] > 1 && <span aria-hidden="true">…</span>}
                  <Button
                    variant={p === current ? "default" : "outline"}
                    size="sm"
                    aria-current={p === current ? "page" : undefined}
                    aria-label={t.common.page(p)}
                    onClick={() => onPageChange(p)}
                  >{p}</Button>
                </span>
              ))}
              <Button variant="outline" size="sm" disabled={current === pageCount} onClick={() => onPageChange(current + 1)}>{t.common.next}</Button>
            </nav>
          </div>
        </div>
      </Card>
    </div>
  );
}

// Per-viewer convenience kept in browser storage. Storage may be blocked (private window), so every access is
// guarded and an in-memory copy keeps the choice until the page reloads.
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
const readHidden = (k: string) => {
  try {
    return localStorage.getItem(k) ?? memory.get(k) ?? "";
  } catch {
    return memory.get(k) ?? "";
  }
};

// An empty stored value means the viewer has not chosen yet, so the columns marked defaultHidden stay hidden.
function useHiddenColumns(key: string | undefined, defaults: string[]): [string[], (ids: string[]) => void] {
  const storageKey = key ? `ezi-columns:${key}` : "";
  const raw = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => (storageKey ? readHidden(storageKey) : ""),
    () => "",
  );
  const defaultsKey = defaults.join(",");
  const hidden = useMemo(() => {
    if (raw === "") return defaultsKey ? defaultsKey.split(",") : [];
    try {
      const v: unknown = JSON.parse(raw);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }, [raw, defaultsKey]);
  const save = (ids: string[]) => {
    const v = JSON.stringify(ids);
    memory.set(storageKey, v);
    try {
      localStorage.setItem(storageKey, v);
    } catch {
      // storage blocked: the in-memory copy is used
    }
    listeners.forEach((l) => l());
  };
  return [hidden, save];
}

function ColumnPicker<T>({ columns, hidden, onChange }: { columns: Column<T>[]; hidden: string[]; onChange: (ids: string[]) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
        <Columns3 className="size-4" aria-hidden="true" />
        {t.common.columns}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {columns.map((c) => (
          <DropdownMenuCheckboxItem
            key={c.id}
            checked={c.required || !hidden.includes(c.id)}
            disabled={c.required}
            closeOnClick={false}
            onCheckedChange={(on) => onChange(on ? hidden.filter((id) => id !== c.id) : [...hidden, c.id])}
          >
            {c.header}
          </DropdownMenuCheckboxItem>
        ))}
        {hidden.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onChange([])}>{t.common.showAllColumns}</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RowMenu({ label, actions }: { label: string; actions: RowAction[] }) {
  const items = actions.filter((a) => !a.hidden);
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${t.common.actions}: ${label}`} />}>
        <EllipsisVertical className="size-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {items.map((a) => (
          <span key={a.label}>
            {a.separated && <DropdownMenuSeparator />}
            <DropdownMenuItem onClick={a.onSelect} className={a.destructive ? "text-danger-icon focus:text-danger-icon" : undefined}>
              {a.icon && <a.icon className="size-4" aria-hidden="true" />}
              {a.label}
            </DropdownMenuItem>
          </span>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
