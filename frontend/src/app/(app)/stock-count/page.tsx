"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { ItemPicker } from "@/components/shared/item-picker";
import { Card } from "@/components/ui/card";
import { CountBadge, scopeText } from "@/components/shared/count-badge";
import { DataTable, type Column } from "@/components/shared/data-table";
import { FormDialog } from "@/components/shared/dialogs";
import { Field } from "@/components/shared/form-field";
import { PageHeader } from "@/components/shared/page-header";
import { PlusLabel } from "@/components/shared/plus-label";
import { SelectField, type Option } from "@/components/shared/select-field";
import { EmptyState, LoadGate } from "@/components/shared/states";
import { api, tableProps, useGet, useListParams } from "@/lib/api";
import type { CountHead, CountScope } from "@/lib/api/counts";
import type { CategoryOption, ItemDto } from "@/lib/api/master";
import { formatDate } from "@/lib/format";
import { serverErrors, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

const CountLink = ({ row }: { row: CountHead }) => (
  <Link href={`/stock-count/view?id=${row.id}`} className="inline-flex min-h-(--control-height) items-center font-mono text-(length:--text-meta) font-medium text-link hover:underline">{row.number}</Link>
);
const counted = (r: CountHead) => t.stockCount.progress(r.totals.counted, r.totals.items);

export default function StockCountPage() {
  const lp = useListParams({ sort: "number:desc" });
  const list = useGet<CountHead[]>("/stock-counts", lp.params);
  // Only one session can be open and none can start while it is, so it is the newest.
  const latest = useGet<CountHead[]>("/stock-counts", { pageSize: 1, sort: "number:desc" });
  const open = latest.data?.[0]?.status === "Open" ? latest.data[0] : null;
  const [creating, setCreating] = useState(false);
  const newButton = <Button disabled={!!open} onClick={() => setCreating(true)}><PlusLabel text={t.stockCount.new} /></Button>;

  const columns: Column<CountHead>[] = [
    { id: "number", header: t.stockCount.colNumber, cell: (r) => <CountLink row={r} />, sortable: true },
    { id: "scope", header: t.stockCount.colScope, cell: scopeText },
    { id: "createdAt", header: t.stockCount.colStarted, cell: (r) => <span className="tabular">{formatDate(r.createdAt)}</span>, sortable: true },
    { id: "by", header: t.stockCount.colBy, cell: (r) => r.createdByName, hideOnMobile: true },
    { id: "counted", header: t.stockCount.colCounted, cell: counted },
    { id: "status", header: t.stockCount.colStatus, cell: (r) => <CountBadge status={r.status} />, sortable: true },
  ];

  return (
    <>
      <PageHeader title={t.stockCount.title} description={t.stockCount.description} actions={newButton} />
      {open && (
        <Card size="sm" className="mb-(--panel-gap) gap-3 px-(--card-spacing)">
          <p className="flex flex-wrap items-center gap-3">
            <span className="text-(length:--text-section) font-(weight:--weight-heavy) text-heading">{open.number}</span>
            <CountBadge status={open.status} />
          </p>
          <p>{scopeText(open)} · {formatDate(open.createdAt)} · {open.createdByName} · {counted(open)}</p>
          <p className="text-(length:--text-label) text-muted-foreground">{t.stockCount.finishFirst}</p>
          <Link href={`/stock-count/view?id=${open.id}`} className={`${buttonVariants()} w-fit`}>{t.stockCount.continue}</Link>
        </Card>
      )}
      <LoadGate load={list}>
        <DataTable
          caption={t.stockCount.title}
          {...tableProps(list, lp)}
          columns={columns}
          rowKey={(r) => r.id}
          rowLabel={(r) => r.number}
          mobileRow={(r) => (
            <div className="flex flex-col gap-1.5 px-5 py-3.5">
              <span className="flex items-center justify-between gap-2"><CountLink row={r} /><CountBadge status={r.status} /></span>
              <span className="text-(length:--text-label)">{scopeText(r)}</span>
              <span className="tabular text-(length:--text-meta) text-muted-foreground">{formatDate(r.createdAt)} · {counted(r)}</span>
            </div>
          )}
          empty={<EmptyState title={t.stockCount.emptyTitle} body={t.stockCount.emptyBody} action={newButton} />}
        />
      </LoadGate>
      {creating && <NewCountDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function NewCountDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [scope, setScope] = useState<CountScope>("all");
  const [value, setValue] = useState("");
  const [chosen, setChosen] = useState<ItemDto[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  const categories = useGet<CategoryOption[]>(scope === "category" ? "/categories" : null, { status: "Active", pageSize: 500, sort: "name:asc" });
  const types = useGet<CategoryOption[]>(scope === "subcategory" ? "/subcategories" : null, { status: "Active", pageSize: 500, sort: "name:asc" });
  const places = useGet<string[]>(scope === "location" ? "/items/locations" : null);
  const target = scope === "all" || scope === "items" ? null : {
    category: { field: "categoryId", label: t.fields.category, options: byId(categories.data) },
    subcategory: { field: "subcategoryId", label: t.fields.subcategory, options: byId(types.data) },
    location: { field: "location", label: t.fields.location, options: (places.data ?? []).map((p) => ({ value: p, label: p })) },
  }[scope];

  const submit = async () => {
    setPending(true);
    const r = await api.counts.create({
      scope,
      categoryId: scope === "category" && value ? Number(value) : undefined,
      subcategoryId: scope === "subcategory" && value ? Number(value) : undefined,
      location: scope === "location" ? value : undefined,
      itemIds: scope === "items" ? chosen.map((i) => i.id) : undefined,
    });
    setPending(false);
    if (!r.success) return setErrors(serverErrors(r.error));
    toast.success(t.stockCount.started);
    router.push(`/stock-count/view?id=${r.data.id}`);
  };

  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t.stockCount.newTitle} description={t.stockCount.newDesc} submitLabel={t.stockCount.start} pending={pending} onSubmit={submit} error={errors._form ?? errors.scope}>
      <Field label={t.stockCount.scope} required>
        {(p) => (
          <SelectField {...p} value={scope} onChange={(v) => { setScope(v as CountScope); setValue(""); setErrors({}); }}
            options={(["all", "category", "subcategory", "location", "items"] as const).map((k) => ({ value: k, label: t.stockCount.scopeChoice[k] }))} />
        )}
      </Field>
      {scope === "items" && (
        <>
          <Field label={t.stockCount.addItem} required error={errors.itemIds} hint={chosen.length ? t.stockCount.chosen(chosen.length) : undefined}>
            {/* The key empties the search box after each pick. */}
            {(p) => <ItemPicker key={chosen.length} {...p} value="" exclude={new Set(chosen.map((i) => String(i.id)))}
              onChange={(x) => { if (x) { setChosen((all) => [...all, x]); setErrors({}); } }} />}
          </Field>
          {chosen.length > 0 && (
            <ul className="flex max-h-52 flex-col divide-y overflow-y-auto rounded-xl border">
              {chosen.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-1 pr-1 pl-3.5">
                  <span className="min-w-0 break-words">
                    {i.name}
                    <span className="block font-mono text-(length:--text-meta) text-muted-foreground">{i.code}</span>
                  </span>
                  <Button type="button" variant="ghost" size="icon" aria-label={t.stockCount.removeItem(i.name)} onClick={() => setChosen((all) => all.filter((x) => x.id !== i.id))}>
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {target && (
        <Field label={target.label} required error={errors[target.field]}>
          {(p) => <SelectField {...p} value={value} onChange={setValue} options={target.options} placeholder={t.stockCount.selectOne} />}
        </Field>
      )}
    </FormDialog>
  );
}

const byId = (rows?: CategoryOption[]): Option[] => (rows ?? []).map((r) => ({ value: String(r.id), label: r.name }));
