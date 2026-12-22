"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/form-field";
import { InlineAlert } from "@/components/shared/inline-alert";
import { PageHeader } from "@/components/shared/page-header";
import { ItemPicker } from "@/components/shared/item-picker";
import { formatNumber, today } from "@/lib/format";
import { api, useRequestId } from "@/lib/api";
import type { ItemDto } from "@/lib/api/master";
import { adjustmentSchema, validate, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

export default function AdjustmentPage() {
  const router = useRouter();
  const requestId = useRequestId();
  const [date, setDate] = useState(today);
  const [item, setItem] = useState<ItemDto>();
  const itemId = item ? String(item.id) : "";
  const [physical, setPhysical] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);

  const systemStock = item?.currentStock ?? 0;
  const diff = item && /^\d+$/.test(physical.trim()) ? Number(physical) - systemStock : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = validate(adjustmentSchema, { date, itemId, physical, reason });
    const next: FieldErrors = v.ok ? {} : v.errors;
    if (v.ok && diff === 0) next.physical = t.validation.differenceZero;
    setErrors(next);
    if (!v.ok || Object.keys(next).length) return;
    setPending(true);
    const r = await api.stock.adjust(v.data, requestId.id);
    setPending(false);
    if (!r.success) return setErrors({ ...(r.error.fields ?? {}), _form: r.error.message });
    requestId.renew();
    toast.success(t.stock.savedAdj(r.data.number));
    router.push("/stock");
  };

  return (
    <>
      <PageHeader title={t.stock.adjTitle} description={t.stock.adjDesc} crumbs={[{ label: t.nav.stock, href: "/stock" }, { label: t.stock.adjTitle }]} />
      <form onSubmit={submit} noValidate>
        <Card className="max-w-225 gap-6">
          <div className="grid gap-4 px-(--card-spacing) sm:grid-cols-2">
            <Field label={t.fields.item} required error={errors.itemId} hint={t.stock.adjItemHint}>
              {(p) => <ItemPicker {...p} value={itemId} item={item} onChange={(x) => { setItem(x ?? undefined); setPhysical(""); }} />}
            </Field>
            <Field label={t.fields.date} required error={errors.date}>
              {(p) => <Input {...p} type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />}
            </Field>
          </div>
          <div aria-live="polite" className="px-(--card-spacing) empty:hidden">
            {item?.serialized && <InlineAlert tone="info">{t.errors.assetAdjustment} <Link className="text-link underline" href={`/items/view?id=${item.id}`}>{t.assets.openItem}</Link></InlineAlert>}
          </div>
          <div className="grid gap-4 px-(--card-spacing) sm:grid-cols-3">
            <Field label={t.fields.systemStock} hint={item ? t.stock.reservedNote(systemStock - item.availableForLoan) : undefined}>
              {(p) => <Input {...p} readOnly disabled value={item ? `${formatNumber(systemStock)} ${item.unit}` : "-"} />}
            </Field>
            <Field label={t.fields.physicalStock} required error={errors.physical}>
              {(p) => <Input {...p} inputMode="numeric" value={physical} onChange={(e) => setPhysical(e.target.value)} />}
            </Field>
            <Field label={t.stock.differenceLabel}>
              {(p) => (
                <Input {...p} readOnly disabled className="tabular"
                  value={diff === null ? "-" : diff === 0 ? t.stock.noChange : `${diff > 0 ? "+" : ""}${formatNumber(diff)}`} />
              )}
            </Field>
          </div>
          <div className="px-(--card-spacing)">
            <Field label={t.fields.reason} required error={errors.reason} hint={t.stock.reasonHint}>
              {(p) => <Textarea {...p} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          </div>
          {errors._form && <div className="px-(--card-spacing)"><InlineAlert>{errors._form}</InlineAlert></div>}
          <div className="flex justify-end gap-2 border-t px-(--card-spacing) pt-6">
            <Button type="button" variant="outline" disabled={pending} onClick={() => router.back()}>{t.common.cancel}</Button>
            <Button type="submit" disabled={pending || item?.serialized}>{pending ? t.common.saving : t.stock.saveAdj}</Button>
          </div>
        </Card>
      </form>
    </>
  );
}
