"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared/form-field";
import { InlineAlert } from "@/components/shared/inline-alert";
import { PageHeader } from "@/components/shared/page-header";
import { SelectField } from "@/components/shared/select-field";
import { EmptyState, LoadGate, TableSkeleton } from "@/components/shared/states";
import { api, useCurrentUser, useGet, useRequestId } from "@/lib/api";
import type { ReorderGroup } from "@/lib/api/purchases";
import { daysFromToday, formatNumber } from "@/lib/format";
import { reorderSchema, validate, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

export default function ReorderPage() {
  const user = useCurrentUser();
  const load = useGet<ReorderGroup[]>(user?.role === "Admin" ? "/purchase-requests/reorder" : null);
  if (!user) return null;
  return (
    <>
      <PageHeader title={t.purchases.reorderTitle} description={t.purchases.reorderDesc}
        crumbs={[{ label: t.nav.purchases, href: "/purchases" }, { label: t.purchases.reorderTitle }]} />
      <LoadGate load={load} skeleton={<TableSkeleton />}>
        {load.data && (load.data.length === 0
          ? <EmptyState title={t.purchases.reorderEmptyTitle} body={t.purchases.reorderEmptyBody} action={<Link href="/purchases" className={buttonVariants()}>{t.purchases.notFoundBack}</Link>} />
          : <ReorderForm groups={load.data} userId={user.id} />)}
      </LoadGate>
    </>
  );
}

function ReorderForm({ groups, userId }: { groups: ReorderGroup[]; userId: number }) {
  const router = useRouter();
  const users = useGet<{ id: number; name: string; role: string }[]>("/users", { status: "Active", pageSize: 500, sort: "name:asc" });
  const requestId = useRequestId();
  // The order of `lines` is the order sent, so server messages ("lines.3.quantity") point at the right input.
  const lines = groups.flatMap((g) => g.lines);
  const [quantities, setQuantities] = useState<Record<number, string>>(() => Object.fromEntries(lines.map((l) => [l.itemId, String(l.quantity)])));
  const [requesterId, setRequesterId] = useState(String(userId));
  const [neededBy, setNeededBy] = useState(daysFromToday(7));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);

  const save = async () => {
    const v = validate(reorderSchema, { requesterId, neededBy, reason, lines: lines.map((l) => ({ itemId: l.itemId, quantity: quantities[l.itemId] ?? String(l.quantity) })) });
    setErrors(v.ok ? {} : v.errors);
    if (!v.ok) return;
    setPending(true);
    const r = await api.purchases.reorder(v.data, requestId.id);
    setPending(false);
    if (!r.success) return setErrors({ ...(r.error.fields ?? {}), _form: r.error.message });
    requestId.renew();
    toast.success(t.purchases.reorderCreated(r.data.length));
    router.push("/purchases?status=Draft");
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate className="flex flex-col gap-(--panel-gap)">
      {groups.map((g) => (
        <Card key={g.supplierId ?? 0} size="sm" className="gap-0 overflow-hidden p-0">
          <h2 className="px-5 py-4 sm:px-7 text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{g.supplierId === null ? t.purchases.reorderNone : g.supplierName}</h2>
          <ul>
            {g.lines.map((l) => {
              const error = errors[`lines.${lines.findIndex((x) => x.itemId === l.itemId)}.quantity`];
              return (
                <li key={l.itemId} className="flex items-center gap-4 border-t px-5 py-3 sm:px-7">
                  <div className="min-w-0 flex-1">
                    <p className="font-(weight:--weight-bold) text-heading">{l.itemName}</p>
                    <p className="tabular text-(length:--text-table) text-muted-foreground">
                      {t.purchases.colStockNow}: {formatNumber(l.currentStock)} {l.unit} · {t.purchases.colMinimum}: {formatNumber(l.minimumStock)}
                    </p>
                    {error && <p role="alert" className="text-(length:--text-table) text-destructive">{error}</p>}
                  </div>
                  <Input className="tabular w-24 shrink-0 text-right" inputMode="numeric" aria-label={t.purchases.reorderQuantityOf(l.itemName)} aria-invalid={!!error}
                    value={quantities[l.itemId] ?? String(l.quantity)} onChange={(e) => setQuantities({ ...quantities, [l.itemId]: e.target.value })} />
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      <Card className="gap-4">
        <div className="grid gap-4 px-(--card-spacing) sm:grid-cols-2">
          <Field label={t.fields.requester} required error={errors.requesterId} hint={t.purchases.reorderOwnHint}>
            {(p) => <SelectField {...p} value={requesterId} onChange={setRequesterId}
              options={(users.data ?? []).map((u) => ({ value: String(u.id), label: `${u.name} (${u.role})` }))} />}
          </Field>
          <Field label={t.fields.neededBy} required error={errors.neededBy}>
            {(p) => <Input {...p} type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />}
          </Field>
          <Field label={t.fields.reason} required error={errors.reason} className="sm:col-span-2">
            {(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        </div>
        {errors._form && <div className="px-(--card-spacing)"><InlineAlert>{errors._form}</InlineAlert></div>}
        <div className="flex flex-wrap justify-end gap-2 px-(--card-spacing)">
          <Button type="button" variant="outline" disabled={pending} onClick={() => router.back()}>{t.common.cancel}</Button>
          <Button type="submit" disabled={pending}>{pending ? t.common.saving : t.purchases.reorderCreate}</Button>
        </div>
      </Card>
    </form>
  );
}
