"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataTable, type Column } from "@/components/shared/data-table";
import { FormDialog } from "@/components/shared/dialogs";
import { FilterBar, SearchBox } from "@/components/shared/filter-bar";
import { Field } from "@/components/shared/form-field";
import { PageHeader } from "@/components/shared/page-header";
import { PlusLabel } from "@/components/shared/plus-label";
import { SelectField, type Option } from "@/components/shared/select-field";
import { EmptyState, LoadGate } from "@/components/shared/states";
import { ItemChooser } from "@/components/stock-count/item-chooser";
import { api, tableProps, useGet, useListParams } from "@/lib/api";
import type { CountHead, CountScope } from "@/lib/api/counts";
import type { CategoryOption, ItemDto } from "@/lib/api/master";
import { formatDate } from "@/lib/format";
import { serverErrors, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

const CountLink = ({ row }: { row: CountHead }) => (
  <Link href={`/stock-count/view?id=${row.id}`} className="inline-flex min-h-(--control-height) items-center rounded-lg font-(weight:--weight-bold) break-words text-link hover:underline">{row.name}</Link>
);
const last = (r: CountHead) => (r.lastSavedAt ? formatDate(r.lastSavedAt) : t.stockCount.never);
const Pending = ({ row }: { row: CountHead }) =>
  row.totals.counted ? <span className="block text-(length:--text-meta) font-(weight:--weight-bold) text-warning-icon">{t.stockCount.pending(row.totals.counted)}</span> : null;

export default function StockCountPage() {
  const lp = useListParams({ sort: "createdAt:desc" });
  const list = useGet<CountHead[]>("/stock-counts", lp.params);
  const [creating, setCreating] = useState(false);
  const newButton = <Button onClick={() => setCreating(true)}><PlusLabel text={t.stockCount.new} /></Button>;

  const columns: Column<CountHead>[] = [
    { id: "name", header: t.stockCount.colName, cell: (r) => <><CountLink row={r} /><Pending row={r} /></>, sortable: true },
    { id: "items", header: t.stockCount.colItems, cell: (r) => r.totals.items, numeric: true },
    { id: "lastSavedAt", header: t.stockCount.colLast, cell: (r) => <span className="tabular">{last(r)}</span>, sortable: true },
    { id: "createdAt", header: t.items.createdAt, cell: (r) => <span className="tabular">{formatDate(r.createdAt)}</span>, sortable: true, hideOnMobile: true },
  ];

  return (
    <>
      <PageHeader title={t.stockCount.title} description={t.stockCount.description} actions={newButton} />
      <FilterBar dirty={lp.dirty} onClear={lp.clear}>
        <SearchBox value={lp.search} onChange={lp.setSearch} placeholder={t.common.search} />
      </FilterBar>
      <LoadGate load={list}>
        <DataTable
          caption={t.stockCount.title}
          {...tableProps(list, lp)}
          columns={columns}
          rowKey={(r) => r.id}
          rowLabel={(r) => r.name}
          mobileRow={(r) => (
            <div className="flex flex-col gap-0.5 px-5 py-3">
              <CountLink row={r} />
              <span className="tabular text-(length:--text-meta) text-muted-foreground">{t.stockCount.colItems}: {r.totals.items} · {r.lastSavedAt ? `${t.stockCount.colLast}: ${last(r)}` : last(r)}</span>
              <Pending row={r} />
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
  const [name, setName] = useState("");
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
      name,
      scope,
      categoryId: scope === "category" && value ? Number(value) : undefined,
      subcategoryId: scope === "subcategory" && value ? Number(value) : undefined,
      location: scope === "location" ? value : undefined,
      itemIds: scope === "items" ? chosen.map((i) => i.id) : undefined,
    });
    setPending(false);
    if (!r.success) return setErrors(serverErrors(r.error));
    toast.success(t.stockCount.created);
    router.push(`/stock-count/view?id=${r.data.id}`);
  };

  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t.stockCount.newTitle} description={t.stockCount.newDesc} submitLabel={t.stockCount.create} pending={pending} onSubmit={submit} error={errors._form ?? errors.scope}>
      <Field label={t.fields.countName} required error={errors.name} hint={t.stockCount.nameHint}>
        {(p) => <Input {...p} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label={t.stockCount.scope} required>
        {(p) => (
          <SelectField {...p} value={scope} onChange={(v) => { setScope(v as CountScope); setValue(""); setErrors({}); }}
            options={(["all", "category", "subcategory", "location", "items"] as const).map((k) => ({ value: k, label: t.stockCount.scopeChoice[k] }))} />
        )}
      </Field>
      {scope === "items" && <ItemChooser chosen={chosen} onChange={(items) => { setChosen(items); setErrors({}); }} error={errors.itemIds} />}
      {target && (
        <Field label={target.label} required error={errors[target.field]}>
          {(p) => <SelectField {...p} value={value} onChange={setValue} options={target.options} placeholder={t.stockCount.selectOne} />}
        </Field>
      )}
    </FormDialog>
  );
}

const byId = (rows?: CategoryOption[]): Option[] => (rows ?? []).map((r) => ({ value: String(r.id), label: r.name }));
