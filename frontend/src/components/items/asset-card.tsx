"use client";
// Units and serial numbers of one item (requirement 6.4). Admin only: the caller decides who sees it.
import { useState } from "react";
import Link from "next/link";
import { Ban, CircleCheck, CircleX, PackageOpen, Pencil, Plus, TriangleAlert, Wrench, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog, FormDialog } from "@/components/shared/dialogs";
import { Field } from "@/components/shared/form-field";
import { InlineAlert } from "@/components/shared/inline-alert";
import { SelectField } from "@/components/shared/select-field";
import { StatusBadge } from "@/components/shared/status-badge";
import { SerialsField } from "@/components/shared/unit-fields";
import { api, useGet, type Envelope } from "@/lib/api";
import type { AssetDto, AssetStatus } from "@/lib/api/assets";
import type { ItemDto } from "@/lib/api/master";
import { formatDate } from "@/lib/format";
import { serverErrors, splitSerials, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

const looks: Record<AssetStatus, [React.ComponentProps<typeof StatusBadge>["tone"], LucideIcon]> = {
  Available: ["success", CircleCheck], Borrowed: ["neutral", PackageOpen], Damaged: ["warning", Wrench], Lost: ["danger", CircleX], Retired: ["neutral", Ban],
};
const label = (s: AssetStatus) => t.assets[`status${s}`];

type Open = { kind: "mark" | "add" | "stop" } | { kind: "edit" | "status"; unit: AssetDto } | null;

export function AssetCard({ item, className }: { item: ItemDto; className?: string }) {
  const load = useGet<AssetDto[]>(item.serialized ? `/items/${item.id}/assets` : null);
  const units = load.data ?? [];
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const active = item.status === "Active";
  const heading = "text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading";

  return (
    <Card size="sm" className={`gap-3 ${className ?? ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-(--card-spacing)">
        <h2 className={heading}>{t.assets.title}</h2>
        <div className="flex flex-wrap gap-2">
          {!item.serialized && <Button variant="outline" size="sm" onClick={() => setOpen({ kind: "mark" })}>{t.assets.mark}</Button>}
          {item.serialized && active && <Button variant="outline" size="sm" onClick={() => setOpen({ kind: "add" })}><Plus aria-hidden="true" />{t.assets.add}</Button>}
          {item.serialized && load.data && !units.some((u) => u.moved) && <Button variant="outline" size="sm" onClick={() => setOpen({ kind: "stop" })}>{t.assets.stop}</Button>}
        </div>
      </div>
      {!item.serialized ? (
        <p className="px-(--card-spacing) text-muted-foreground">{t.assets.intro}</p>
      ) : load.error ? (
        <div className="px-(--card-spacing)"><InlineAlert>{load.error.message}</InlineAlert></div>
      ) : units.length === 0 ? (
        <p className="px-(--card-spacing) text-muted-foreground">{load.status === "loading" ? t.assets.loading : t.assets.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y px-(--card-spacing)" aria-label={t.assets.title}>
          {units.map((u) => {
            const [tone, icon] = looks[u.status];
            return (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-(weight:--weight-bold) break-all text-heading">{u.serial}</span>
                    <StatusBadge tone={tone} icon={icon}>{label(u.status)}</StatusBadge>
                    {u.warranty && <StatusBadge tone={u.warranty === "soon" ? "warning" : "danger"} icon={TriangleAlert}>{u.warranty === "soon" ? t.assets.warrantySoon : t.assets.warrantyExpired}</StatusBadge>}
                  </span>
                  <span className="text-(length:--text-meta) text-muted-foreground">
                    {u.loanId && <>{t.assets.heldBy} {u.holderName} (<Link className="text-link underline" href={`/loans/view?id=${u.loanId}`}>{u.loanNumber}</Link>) · </>}
                    {[u.warrantyEnd && `${t.fields.warrantyEnd}: ${formatDate(u.warrantyEnd)}`, u.purchaseDate && `${t.assets.purchaseDate}: ${formatDate(u.purchaseDate)}`, u.notes].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="flex gap-2">
                  <Button variant="outline" size="sm" aria-label={`${t.assets.edit} ${u.serial}`} onClick={() => setOpen({ kind: "edit", unit: u })}><Pencil aria-hidden="true" />{t.assets.edit}</Button>
                  {active && u.status !== "Retired" && u.status !== "Borrowed" && (
                    <Button variant="outline" size="sm" aria-label={`${t.assets.changeStatus} ${u.serial}`} onClick={() => setOpen({ kind: "status", unit: u })}>{t.assets.changeStatus}</Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {open?.kind === "mark" && <MarkDialog item={item} onClose={close} />}
      {open?.kind === "add" && <AddDialog itemId={item.id} onClose={close} />}
      {open?.kind === "edit" && <EditDialog unit={open.unit} onClose={close} />}
      {open?.kind === "status" && <StatusDialog unit={open.unit} onClose={close} />}
      {open?.kind === "stop" && (
        <ConfirmDialog open onOpenChange={(o) => !o && close()} title={t.assets.stopTitle(item.name)} description={t.assets.stopBody} confirmLabel={t.assets.stop} destructive
          onConfirm={async () => {
            const r = await api.assets.unserialize(item.id);
            if (r.success) toast.success(t.assets.stopped);
            return r;
          }}
        />
      )}
    </Card>
  );
}

/** Shared submit of the four forms: field errors from the server, a toast and close on success. */
function useSubmit(onClose: () => void) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  const run = async (fn: () => Promise<Envelope<unknown>>, done: string) => {
    setPending(true);
    const r = await fn();
    setPending(false);
    if (!r.success) return setErrors(serverErrors(r.error));
    toast.success(done);
    onClose();
  };
  return { errors, setErrors, pending, run };
}

function MarkDialog({ item, onClose }: { item: ItemDto; onClose: () => void }) {
  const [serials, setSerials] = useState("");
  const f = useSubmit(onClose);
  const stock = item.currentStock ?? 0;
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t.assets.markTitle(item.name)} description={t.assets.markBody(stock)} submitLabel={t.assets.mark}
      pending={f.pending} error={f.errors._form} onSubmit={() => f.run(() => api.assets.serialize(item.id, splitSerials(serials)), t.assets.marked)}>
      {stock > 0 && <SerialsField value={serials} onChange={setSerials} quantity={stock} error={f.errors.serials} />}
    </FormDialog>
  );
}

function AddDialog({ itemId, onClose }: { itemId: number; onClose: () => void }) {
  const [serials, setSerials] = useState("");
  const [warrantyEnd, setWarrantyEnd] = useState("");
  const [reason, setReason] = useState("");
  const f = useSubmit(onClose);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t.assets.add} description={t.assets.addBody} submitLabel={t.assets.add} pending={f.pending} error={f.errors._form}
      onSubmit={() => f.run(() => api.assets.add(itemId, { serials: splitSerials(serials), reason, warrantyEnd: warrantyEnd || null }), t.assets.added)}>
      <SerialsField value={serials} onChange={setSerials} error={f.errors.serials} />
      <Field label={t.fields.warrantyEnd} error={f.errors.warrantyEnd}>
        {(p) => <Input {...p} type="date" value={warrantyEnd} onChange={(e) => setWarrantyEnd(e.target.value)} />}
      </Field>
      <Field label={t.fields.reason} required error={f.errors.reason}>
        {(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
    </FormDialog>
  );
}

function EditDialog({ unit, onClose }: { unit: AssetDto; onClose: () => void }) {
  const [serial, setSerial] = useState(unit.serial);
  const [purchaseDate, setPurchaseDate] = useState(unit.purchaseDate ?? "");
  const [warrantyEnd, setWarrantyEnd] = useState(unit.warrantyEnd ?? "");
  const [notes, setNotes] = useState(unit.notes);
  const f = useSubmit(onClose);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t.assets.editTitle(unit.serial)} submitLabel={t.assets.save} pending={f.pending} error={f.errors._form}
      onSubmit={() => f.run(() => api.assets.update(unit.id, { serial, notes, purchaseDate: purchaseDate || null, warrantyEnd: warrantyEnd || null }), t.assets.saved)}>
      <Field label={t.fields.serial} required error={f.errors.serial}>
        {(p) => <Input {...p} className="font-mono" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={serial} onChange={(e) => setSerial(e.target.value)} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.assets.purchaseDate} error={f.errors.purchaseDate}>
          {(p) => <Input {...p} type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} />}
        </Field>
        <Field label={t.fields.warrantyEnd} error={f.errors.warrantyEnd}>
          {(p) => <Input {...p} type="date" value={warrantyEnd} onChange={(e) => setWarrantyEnd(e.target.value)} />}
        </Field>
      </div>
      <Field label={t.common.notes} error={f.errors.notes}>
        {(p) => <Textarea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}
      </Field>
    </FormDialog>
  );
}

function StatusDialog({ unit, onClose }: { unit: AssetDto; onClose: () => void }) {
  const [status, setStatus] = useState("");
  const [reason, setReason] = useState("");
  const f = useSubmit(onClose);
  const choices = (["Available", "Damaged", "Lost", "Retired"] as const).filter((s) => s !== unit.status);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t.assets.statusTitle(unit.serial)} description={t.assets.statusBody(label(unit.status))} submitLabel={t.assets.changeStatus}
      pending={f.pending} error={f.errors._form}
      onSubmit={() => (status ? f.run(() => api.assets.setStatus(unit.id, status as (typeof choices)[number], reason), t.assets.saved) : f.setErrors({ status: t.assets.pickStatus }))}>
      <Field label={t.assets.newStatus} required error={f.errors.status}>
        {(p) => <SelectField {...p} value={status} onChange={setStatus} placeholder={t.assets.pickStatus} options={choices.map((s) => ({ value: s, label: label(s) }))} />}
      </Field>
      <Field label={t.fields.reason} required error={f.errors.reason}>
        {(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
    </FormDialog>
  );
}
