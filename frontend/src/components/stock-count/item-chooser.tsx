"use client";

import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/shared/form-field";
import { ItemPicker } from "@/components/shared/item-picker";
import type { ItemDto } from "@/lib/api/master";
import { t } from "@/lib/strings";

/** Pick items one at a time, by name or code. `taken` ids are already in the count and not offered again. */
export function ItemChooser({
  chosen, onChange, taken = [], error,
}: { chosen: ItemDto[]; onChange: (items: ItemDto[]) => void; taken?: number[]; error?: string }) {
  return (
    <>
      <Field label={t.stockCount.addItem} required error={error} hint={chosen.length ? t.stockCount.chosen(chosen.length) : undefined}>
        {/* The key empties the search box after each pick. */}
        {(p) => <ItemPicker key={chosen.length} {...p} value="" exclude={new Set([...taken, ...chosen.map((i) => i.id)].map(String))}
          onChange={(x) => x && (x.serialized ? toast.error(t.errors.countSerialized) : onChange([...chosen, x]))} />}
      </Field>
      {chosen.length > 0 && (
        <ul className="flex max-h-52 flex-col divide-y overflow-y-auto rounded-xl border">
          {chosen.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-2 py-1 pr-1 pl-3.5">
              <span className="min-w-0 break-words">
                {i.name}
                <span className="block font-mono text-(length:--text-meta) text-muted-foreground">{i.code}</span>
              </span>
              <Button type="button" variant="ghost" size="icon" aria-label={t.stockCount.removeItem(i.name)} onClick={() => onChange(chosen.filter((x) => x.id !== i.id))}>
                <X className="size-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
