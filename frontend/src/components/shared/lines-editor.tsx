"use client";

import { useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScanButton } from "@/components/scan/scan";
import { Field } from "@/components/shared/form-field";
import { ItemPicker } from "@/components/shared/item-picker";
import { SelectField } from "@/components/shared/select-field";
import { SerialsField, UnitPicker } from "@/components/shared/unit-fields";
import { UNITS } from "@/lib/constants";
import { formatIDR } from "@/lib/format";
import type { FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";
import { cn } from "@/lib/utils";
import type { CategoryOption, ItemDto, LookupDto } from "@/lib/api/master";

export interface LineDraft {
  key: number;
  itemId: string;
  /** The picked item, for its label and stock hints (loaded by ItemPicker when only itemId is known). */
  item?: ItemDto;
  /** Item name saved on a draft line, shown if the item can no longer be loaded. */
  itemName?: string;
  quantity: string;
  unitPrice: string;
  /** Purchase requests only: the line describes a new item instead of picking an existing one. */
  isNew: boolean;
  name: string;
  categoryId: string;
  subcategoryId: string;
  unit: string;
  /** Serialized items only (requirement 6.4): typed serials and warranty (in), picked units (out). */
  serials?: string;
  warrantyEnd?: string;
  assetIds?: number[];
}

let counter = 0;
export const newLine = (): LineDraft => ({ key: ++counter, itemId: "", quantity: "", unitPrice: "", isNew: false, name: "", categoryId: "", subcategoryId: "", unit: "" });

/** A form's first line when it was opened for one item (from a scan). */
export const firstLine = (itemId: number | null): LineDraft => (itemId ? { ...newLine(), itemId: String(itemId), quantity: "1" } : newLine());

export const parseInt0 = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : 0);

/**
 * Item lines for incoming stock, outgoing stock and loan requests.
 * mode "in" shows unit price and line total; "out" and "loan" show how many are available;
 * "purchase" lets each line be an existing item or a new one (name, category, subcategory, unit).
 */
export function LinesEditor({
  mode, lines, onChange, errors, categories = [], subcategories = [], addLabel = t.stock.addLine,
}: {
  mode: "in" | "out" | "loan" | "purchase";
  lines: LineDraft[];
  onChange: (lines: LineDraft[]) => void;
  errors: FieldErrors;
  /** Active categories to choose from for a new item (purchase mode). */
  categories?: CategoryOption[];
  /** Active subcategories for a new item (purchase mode, v12). */
  subcategories?: CategoryOption[];
  addLabel?: string;
}) {
  // Rows present on first render do not animate; rows added later fade and rise in.
  const [initialKeys] = useState(() => new Set(lines.map((l) => l.key)));
  const rowIn = (key: number) => (initialKeys.has(key) ? "" : "ezi-row-in");
  const update = (key: number, patch: Partial<LineDraft>) =>
    onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const taken = (key: number) => new Set(lines.filter((l) => l.key !== key && !l.isNew).map((l) => l.itemId));
  /** A scanned item takes the first empty line, or a new one. */
  const addScanned = (found: LookupDto) => {
    if (found.status !== "Active") return void toast.error(t.stock.itemUnavailable(found.name));
    const itemId = String(found.id);
    if (lines.some((l) => l.itemId === itemId)) return void toast.info(t.scan.already(found.name));
    const empty = lines.find((l) => !l.itemId);
    if (empty) update(empty.key, { itemId, quantity: empty.quantity || "1" });
    else onChange([...lines, firstLine(found.id)]);
    toast.success(t.scan.added(found.name));
  };

  return (
    <div className="flex flex-col gap-3">
      {errors.lines && <p role="alert" className="ezi-field-error text-(length:--text-table) font-(weight:--weight-strong) text-danger-icon">{errors.lines}</p>}
      {lines.map((line, i) => {
        const item = line.item;
        const total = parseInt0(line.quantity) * parseInt0(line.unitPrice);
        const remove = (
          <div className="flex sm:col-span-1 sm:col-start-12 sm:row-start-1 sm:mt-7 sm:justify-end">
            <Button type="button" variant="outline" size="icon" aria-label={`${t.stock.removeLine} ${i + 1}`} disabled={lines.length === 1}
              onClick={() => onChange(lines.filter((l) => l.key !== line.key))}>
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          </div>
        );
        if (mode === "purchase") {
          return (
            <div key={line.key} className={cn("grid gap-3 rounded-2xl border bg-background p-3 sm:p-4 sm:grid-cols-12 sm:items-start", rowIn(line.key))}>
              <div className="flex items-center justify-between gap-2 sm:col-span-12">
                <div role="group" aria-label={t.purchases.lineKind(i + 1)} className="flex gap-2">
                  {([false, true] as const).map((isNew) => {
                    const on = line.isNew === isNew;
                    return (
                      <button
                        key={String(isNew)}
                        type="button"
                        aria-pressed={on}
                        onClick={() => update(line.key, { isNew })}
                        className={cn(
                          "inline-flex h-(--control-height) items-center gap-2 rounded-lg border px-3 text-(length:--text-label) font-(weight:--weight-strong) transition-colors duration-(--duration-hover) ease-(--ease-out)",
                          on ? "border-primary bg-info-soft text-foreground" : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        {on && <Check className="size-4" aria-hidden="true" />}
                        {isNew ? t.purchases.lineNew : t.purchases.lineExisting}
                      </button>
                    );
                  })}
                </div>
                <Button type="button" variant="outline" size="icon" aria-label={`${t.stock.removeLine} ${i + 1}`} disabled={lines.length === 1}
                  onClick={() => onChange(lines.filter((l) => l.key !== line.key))}>
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </div>
              {line.isNew ? (
                <Field label={t.fields.itemName} required error={errors[`lines.${i}.name`]} hint={t.purchases.newItemHint} className="sm:col-span-8">
                  {(p) => <Input {...p} value={line.name} onChange={(e) => update(line.key, { name: e.target.value })} />}
                </Field>
              ) : (
                <Field label={t.fields.item} required error={errors[`lines.${i}.itemId`]} className="sm:col-span-8">
                  {(p) => <ItemPicker {...p} value={line.itemId} item={item} savedName={line.itemName} exclude={taken(line.key)} onChange={(x) => update(line.key, { itemId: x ? String(x.id) : "", item: x ?? undefined })} />}
                </Field>
              )}
              <Field label={t.fields.quantity} required error={errors[`lines.${i}.quantity`]} className="sm:col-span-4">
                {(p) => <Input {...p} inputMode="numeric" value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} />}
              </Field>
              {line.isNew && (
                <>
                  <Field label={t.fields.category} required error={errors[`lines.${i}.categoryId`]} className="sm:col-span-4">
                    {(p) => <SelectField {...p} value={line.categoryId} placeholder={t.purchases.pickCategory} onChange={(v) => update(line.key, { categoryId: v })}
                      options={categories.map((c) => ({ value: String(c.id), label: c.name }))} />}
                  </Field>
                  <Field label={t.fields.subcategory} required error={errors[`lines.${i}.subcategoryId`]} className="sm:col-span-4">
                    {(p) => <SelectField {...p} value={line.subcategoryId} placeholder={t.purchases.pickSubcategory} onChange={(v) => update(line.key, { subcategoryId: v })}
                      options={subcategories.map((c) => ({ value: String(c.id), label: c.name }))} />}
                  </Field>
                  <Field label={t.fields.unit} required error={errors[`lines.${i}.unit`]} className="sm:col-span-4">
                    {(p) => <SelectField {...p} value={line.unit} placeholder={t.purchases.pickUnit} onChange={(v) => update(line.key, { unit: v })}
                      options={UNITS.map((u) => ({ value: u, label: u }))} />}
                  </Field>
                </>
              )}
            </div>
          );
        }
        return (
          <div key={line.key} className={cn("grid gap-3 rounded-2xl border bg-background p-3 sm:p-4 sm:grid-cols-12 sm:items-start", rowIn(line.key))}>
            <Field label={t.fields.item} required error={errors[`lines.${i}.itemId`]} className={mode === "in" ? "sm:col-span-5" : "sm:col-span-7"}>
              {(p) => (
                <ItemPicker {...p} value={line.itemId} item={item} savedName={line.itemName} exclude={taken(line.key)}
                  onChange={(x) => update(line.key, {
                    itemId: x ? String(x.id) : "", item: x ?? undefined,
                    ...(x && String(x.id) === line.itemId ? {} : { serials: "", assetIds: [] }),
                    ...(mode === "in" && x && !line.unitPrice ? { unitPrice: String(x.lastPurchasePrice ?? 0) } : {}),
                  })} />
              )}
            </Field>
            <Field
              label={t.fields.quantity} required className={mode === "in" ? "sm:col-span-2" : "sm:col-span-4"}
              error={errors[`lines.${i}.quantity`]}
              hint={(mode === "out" || mode === "loan") && item ? t.stock.availableHint(item.availableForLoan, item.unit) : undefined}
            >
              {(p) => <Input {...p} inputMode="numeric" value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} />}
            </Field>
            {mode === "in" && (
              <>
                <Field label={t.fields.unitPrice} required error={errors[`lines.${i}.unitPrice`]} className="sm:col-span-2">
                  {(p) => <Input {...p} inputMode="numeric" value={line.unitPrice} onChange={(e) => update(line.key, { unitPrice: e.target.value })} />}
                </Field>
                <Field label={t.fields.lineTotal} className="sm:col-span-2">
                  {(p) => <Input {...p} readOnly tabIndex={-1} value={total ? formatIDR(total) : "-"} className="tabular bg-muted text-right" />}
                </Field>
              </>
            )}
            {item?.serialized && mode === "in" && (
              <>
                <SerialsField className="sm:col-span-7" value={line.serials ?? ""} onChange={(v) => update(line.key, { serials: v })} quantity={parseInt0(line.quantity) || undefined} error={errors[`lines.${i}.serials`]} />
                <Field label={t.fields.warrantyEnd} className="sm:col-span-4" error={errors[`lines.${i}.warrantyEnd`]}>
                  {(p) => <Input {...p} type="date" value={line.warrantyEnd ?? ""} onChange={(e) => update(line.key, { warrantyEnd: e.target.value })} />}
                </Field>
              </>
            )}
            {item?.serialized && mode === "out" && (
              <div className="sm:col-span-11">
                <UnitPicker itemId={item.id} label={t.assets.pickFor(item.name)} quantity={parseInt0(line.quantity)} value={line.assetIds ?? []} onChange={(ids) => update(line.key, { assetIds: ids })} error={errors[`lines.${i}.assetIds`]} />
              </div>
            )}
            {remove}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {(mode === "out" || mode === "loan") && <ScanButton onFound={addScanned} />}
        <Button type="button" variant="outline" onClick={() => onChange([...lines, newLine()])}>
          <Plus className="size-4" aria-hidden="true" />
          {addLabel.replace(/^\+\s*/, "")}
        </Button>
      </div>
    </div>
  );
}
