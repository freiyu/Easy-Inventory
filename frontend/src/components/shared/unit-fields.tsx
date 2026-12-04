"use client";
// Inputs for serialized items (requirement 6.4): typing new serial numbers, and picking units that are in the office.
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/form-field";
import { useGet } from "@/lib/api/hooks";
import type { AssetDto } from "@/lib/api/assets";
import { splitSerials } from "@/lib/schemas";
import { t } from "@/lib/strings";

/** One serial number per line. */
export function SerialsField({ value, onChange, quantity, error, className }: {
  value: string; onChange: (v: string) => void; quantity?: number; error?: string; className?: string;
}) {
  const typed = splitSerials(value).length;
  return (
    <Field label={t.assets.serials} required error={error} className={className}
      hint={quantity === undefined ? t.assets.onePerLine : t.assets.typed(typed, quantity)}>
      {(p) => <Textarea {...p} rows={Math.min(8, Math.max(3, typed + 1))} className="font-mono" value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

/** Checkboxes of the units of one item that are Available. */
export function UnitPicker({ itemId, label, quantity, value, onChange, error }: {
  itemId: number; label: string; quantity: number; value: number[]; onChange: (ids: number[]) => void; error?: string;
}) {
  const id = useId();
  const load = useGet<AssetDto[]>(`/items/${itemId}/assets`, { status: "Available" });
  const units = load.data ?? [];
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}>
      <legend className="mb-1.5 text-(length:--text-label) font-(weight:--weight-strong) text-heading">{label}</legend>
      <ul className="flex max-h-52 flex-col divide-y overflow-y-auto rounded-xl border bg-card">
        {units.map((u) => (
          <li key={u.id}>
            <label className="flex min-h-(--control-height) cursor-pointer items-center gap-3 px-3.5 font-mono">
              <Checkbox checked={value.includes(u.id)} onCheckedChange={(on) => onChange(on ? [...value, u.id] : value.filter((x) => x !== u.id))} />
              {u.serial}
            </label>
          </li>
        ))}
        {units.length === 0 && <li className="px-3.5 py-2 text-muted-foreground">{load.error?.message ?? (load.status === "loading" ? t.assets.loading : t.assets.noneAvailable)}</li>}
      </ul>
      <p id={`${id}-hint`} className="text-(length:--text-meta) text-muted-foreground">{t.assets.chosen(value.length, quantity)}</p>
      {error && <p id={`${id}-error`} role="alert" className="ezi-field-error text-(length:--text-meta) font-(weight:--weight-strong) text-danger-icon">{error}</p>}
    </fieldset>
  );
}
