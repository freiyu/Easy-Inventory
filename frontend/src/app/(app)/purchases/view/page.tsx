"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AttachmentsCard } from "@/components/shared/attachments-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog, FormDialog, ReasonDialog } from "@/components/shared/dialogs";
import { Field } from "@/components/shared/form-field";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ProgressCard } from "@/components/shared/progress-card";
import { PageHeader } from "@/components/shared/page-header";
import { SerialsField } from "@/components/shared/unit-fields";
import { SelectField } from "@/components/shared/select-field";
import { LoadGate, RecordNotFound, TableSkeleton } from "@/components/shared/states";
import { PurchaseBadge } from "@/components/shared/status-badge";
import { useQueryId } from "@/hooks/use-query-id";
import { api, useCurrentUser, useGet, type Envelope } from "@/lib/api";
import type { SupplierDto } from "@/lib/api/master";
import type { PurchaseDto } from "@/lib/api/purchases";
import { formatDate, formatDateTime, formatIDR, formatNumber, today } from "@/lib/format";
import { purchaseStep } from "@/lib/steps";
import { receiveSchema, validate, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-(length:--text-meta) text-muted-foreground">{label}</dt>
      <dd className="text-(length:--text-body) font-(weight:--weight-bold) text-heading">{children}</dd>
    </div>
  );
}

type Dialog = "reject" | "receive" | "cancel" | null;

function PurchaseView() {
  const id = useQueryId();
  const user = useCurrentUser();
  const load = useGet<PurchaseDto>(id ? `/purchase-requests/${id}` : null);
  if (!user) return null;
  // Staff asking for someone else's request get a 404 from the server, same as a missing one.
  if (load.errorStatus === 404) return <RecordNotFound backHref="/purchases" backLabel={t.purchases.notFoundBack} />;
  return <LoadGate load={load} skeleton={<TableSkeleton />}>{load.data && <PurchaseDetail request={load.data} isAdmin={user.role === "Admin"} />}</LoadGate>;
}

function PurchaseDetail({ request, isAdmin }: { request: PurchaseDto; isAdmin: boolean }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState("");
  const can = (a: PurchaseDto["allowedActions"][number]) => request.allowedActions.includes(a);

  const act = async (key: string, fn: () => Promise<Envelope<unknown>>, message: string) => {
    setBusy(key);
    const r = await fn();
    setBusy("");
    if (r.success) toast.success(message);
    else toast.error(r.error.message);
  };

  return (
    <>
      <PageHeader
        title={request.number}
        crumbs={[{ label: t.nav.purchases, href: "/purchases" }, { label: request.number }]}
        badge={<PurchaseBadge status={request.status} />}
        actions={
          <>
            {can("edit") && <Link href={`/purchases/edit?id=${request.id}`} className={buttonVariants({ variant: "outline" })}>{t.purchases.editDraft}</Link>}
            {can("submit") && <Button disabled={!!busy} onClick={() => act("submit", () => api.purchases.submit(request.id), t.purchases.submitted)}>{busy === "submit" ? t.common.saving : t.purchases.submit}</Button>}
            {can("cancel") && <Button variant="outline" disabled={!!busy} onClick={() => setDialog("cancel")}>{t.purchases.cancel}</Button>}
            {can("reject") && <Button variant="outline" disabled={!!busy} onClick={() => setDialog("reject")}>{t.purchases.reject}</Button>}
            {can("approve") && <Button disabled={!!busy} onClick={() => act("approve", () => api.purchases.approve(request.id), t.purchases.approved)}>{busy === "approve" ? t.common.saving : t.purchases.approve}</Button>}
            {can("receive") && <Button disabled={!!busy} onClick={() => setDialog("receive")}>{t.purchases.receive}</Button>}
          </>
        }
      />

      {isAdmin && request.receiptVoided && (
        <InlineAlert tone="warning" role="note" className="mb-(--panel-gap)">{t.purchases.receiptVoided}</InlineAlert>
      )}

      <div className="grid items-start gap-(--panel-gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-(--panel-gap)">
          <Card size="sm" className="gap-4">
            <h2 className="px-(--card-spacing) text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.purchases.detailTitle}</h2>
            <dl className="grid gap-x-6 gap-y-4 px-(--card-spacing) sm:grid-cols-2">
              <Detail label={t.fields.requester}>{request.requesterName}</Detail>
              <Detail label={t.purchases.createdOn}>{formatDateTime(request.createdAt)}</Detail>
              <Detail label={t.purchases.neededBy}>{formatDate(request.neededBy)}</Detail>
              {isAdmin && request.supplierId && <Detail label={t.purchases.suggestedSupplier}>{request.supplierName}</Detail>}
              <div className="sm:col-span-2"><Detail label={t.purchases.reason}>{request.reason}</Detail></div>
              {request.notes && <div className="sm:col-span-2"><Detail label={t.purchases.note}>{request.notes}</Detail></div>}
              {request.approvedBy && <Detail label={request.status === "Rejected" ? t.purchases.rejectedBy : t.purchases.approvedBy}>{request.approvedByName} · {formatDate(request.approvedAt)}</Detail>}
              {request.rejectReason && <div className="sm:col-span-2"><Detail label={t.purchases.rejectReason}>{request.rejectReason}</Detail></div>}
              {request.receivedAt && <Detail label={t.purchases.receivedOn}>{formatDate(request.receivedAt)}</Detail>}
              {request.receivedBy && <Detail label={t.purchases.receivedBy}>{request.receivedByName}</Detail>}
              {isAdmin && request.transactionId && (
                <Detail label={t.purchases.transaction}>
                  <Link href={`/stock/view?id=${request.transactionId}`} className="text-link hover:underline">{request.transactionNumber}</Link>
                </Detail>
              )}
            </dl>
          </Card>

          <Card size="sm" className="gap-0 overflow-hidden p-0">
            <h2 className="px-5 py-4 sm:px-7 text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.purchases.itemsCard}</h2>
            <div className="hidden sm:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.purchases.colItem}</TableHead>
                    <TableHead className="text-right">{t.purchases.colQty}</TableHead>
                    {isAdmin && <TableHead className="text-right">{t.purchases.colStockNow}</TableHead>}
                    {isAdmin && <TableHead className="text-right">{t.purchases.colMinimum}</TableHead>}
                    {isAdmin && <TableHead className="text-right">{t.purchases.colLastPrice}</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {request.lines.map((l, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-(weight:--weight-bold) text-heading">
                        {l.itemName}
                        {l.itemId === null && <span className="ml-2 text-(length:--text-table) font-(weight:--weight-regular) text-muted-foreground">{t.purchases.newItemTag}</span>}
                        {l.newItem && (
                          <span className="block text-(length:--text-table) font-(weight:--weight-regular) text-muted-foreground">
                            {l.newItem.categoryName}{l.newItem.subcategoryName && ` · ${l.newItem.subcategoryName}`}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="tabular text-right">{formatNumber(l.quantity)} {l.unit}</TableCell>
                      {isAdmin && <TableCell className="tabular text-right">{l.currentStock !== undefined ? formatNumber(l.currentStock) : "-"}</TableCell>}
                      {isAdmin && <TableCell className="tabular text-right">{l.minimumStock !== undefined ? formatNumber(l.minimumStock) : "-"}</TableCell>}
                      {isAdmin && <TableCell className="tabular text-right">{l.lastPurchasePrice !== undefined ? formatIDR(l.lastPurchasePrice) : "-"}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="flex flex-col divide-y border-t sm:hidden" aria-label={t.purchases.itemsCard}>
              {request.lines.map((l, i) => (
                <li key={i} className="flex flex-col gap-1 px-5 py-3.5">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="font-(weight:--weight-bold) text-heading">{l.itemName}{l.itemId === null && ` (${t.purchases.newItemTag})`}</span>
                    <span className="tabular">{formatNumber(l.quantity)} {l.unit}</span>
                  </span>
                  {l.newItem && <span className="text-(length:--text-meta) text-muted-foreground">{l.newItem.categoryName}{l.newItem.subcategoryName && ` · ${l.newItem.subcategoryName}`}</span>}
                  {isAdmin && <span className="tabular text-(length:--text-meta) text-muted-foreground">{t.purchases.colStockNow}: {l.currentStock !== undefined ? formatNumber(l.currentStock) : "-"} · {t.purchases.colMinimum}: {l.minimumStock !== undefined ? formatNumber(l.minimumStock) : "-"} · {t.purchases.colLastPrice}: {l.lastPurchasePrice !== undefined ? formatIDR(l.lastPurchasePrice) : "-"}</span>}
                </li>
              ))}
            </ul>
          </Card>

          {isAdmin && <AttachmentsCard parent={`/purchase-requests/${request.id}`} items={request.attachments ?? []} />}
        </div>

        <div className="flex flex-col gap-(--panel-gap)">
          <Progress request={request} who={request.requesterName} />
          {can("approve") && (
            <InlineAlert tone="info">{t.purchases.approveInfo}</InlineAlert>
          )}
        </div>
      </div>

      {dialog === "reject" && (
        <ReasonDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={t.purchases.rejectTitle(request.number)}
          description={t.purchases.rejectBody}
          confirmLabel={t.purchases.rejectConfirm}
          onConfirm={async (reason) => {
            const r = await api.purchases.reject(request.id, reason);
            if (r.success) toast.success(t.purchases.rejected);
            return r;
          }}
        />
      )}
      {dialog === "cancel" && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={t.purchases.cancelTitle(request.number)}
          description={t.purchases.cancelBody}
          confirmLabel={t.purchases.cancel}
          destructive
          onConfirm={async () => {
            const r = await api.purchases.cancel(request.id);
            if (r.success) toast.success(t.purchases.cancelled);
            return r;
          }}
        />
      )}
      {dialog === "receive" && <ReceiveDialog request={request} onClose={() => setDialog(null)} />}
    </>
  );
}

function ReceiveDialog({ request, onClose }: { request: PurchaseDto; onClose: () => void }) {
  const suppliers = useGet<SupplierDto[]>("/suppliers", { status: "Active", pageSize: 500, sort: "name:asc" });
  const preferred = request.supplierId ?? request.lines.map((l) => l.preferredSupplierId).find(Boolean);
  const hasNew = request.lines.some((l) => l.newItem);
  const [date, setDate] = useState(today());
  const [supplierId, setSupplierId] = useState(preferred ? String(preferred) : "");
  // One entry per request line, in the same order. New items start without a price.
  const [prices, setPrices] = useState<string[]>(() => request.lines.map((l) => (l.newItem ? "" : String(l.lastPurchasePrice ?? 0))));
  const [minimums, setMinimums] = useState<string[]>(() => request.lines.map(() => ""));
  const [serials, setSerials] = useState<string[]>(() => request.lines.map(() => ""));
  const [warranties, setWarranties] = useState<string[]>(() => request.lines.map(() => ""));
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);

  const total = request.lines.reduce((n, l, i) => n + l.quantity * (/^\d+$/.test(prices[i]) ? Number(prices[i]) : 0), 0);
  const setAt = (list: string[], set: (v: string[]) => void, i: number, v: string) => set(list.map((x, j) => (j === i ? v : x)));

  const submit = async () => {
    const v = validate(receiveSchema, {
      date, supplierId, notes,
      lines: request.lines.map((l, i) => ({ isNew: !!l.newItem, unitPrice: prices[i], minimumStock: minimums[i], serials: serials[i], warrantyEnd: warranties[i] })),
    });
    setErrors(v.ok ? {} : v.errors);
    if (!v.ok) return;
    setPending(true);
    const r = await api.purchases.receive(request.id, v.data);
    setPending(false);
    if (!r.success) return setErrors({ ...(r.error.fields ?? {}), _form: r.error.message });
    toast.success(t.purchases.received);
    onClose();
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t.purchases.receiveTitle(request.number)}
      description={t.purchases.receiveBody}
      submitLabel={t.purchases.receiveConfirm}
      pending={pending}
      onSubmit={submit}
      error={errors._form}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.fields.receivedDate} required error={errors.date}>
          {(p) => <Input {...p} type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label={t.fields.supplier} required error={errors.supplierId}>
          {(p) => <SelectField {...p} value={supplierId} onChange={setSupplierId} placeholder={t.validation.selectSupplier}
            options={(suppliers.data ?? []).map((s) => ({ value: String(s.id), label: s.name }))} />}
        </Field>
      </div>
      {hasNew && (
        <InlineAlert tone="info">{t.purchases.receiveNewItemsNote}</InlineAlert>
      )}
      {request.lines.map((l, i) => (
        <fieldset key={i} className="flex flex-col gap-3 rounded-2xl border p-3.5">
          <legend className="px-1 text-(length:--text-body) font-(weight:--weight-strong)">{t.purchases.receiveLineName(l.itemName, l.quantity, l.unit)}</legend>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {l.newItem && (
              <Field label={t.fields.minimumStock} hint={t.items.minimumHint} required error={errors[`lines.${i}.minimumStock`]}>
                {(p) => <Input {...p} inputMode="numeric" value={minimums[i]} onChange={(e) => setAt(minimums, setMinimums, i, e.target.value)} />}
              </Field>
            )}
            <Field label={t.fields.unitPrice} required error={errors[`lines.${i}.unitPrice`]} className="col-span-2 sm:col-span-1">
              {(p) => <Input {...p} inputMode="numeric" value={prices[i]} onChange={(e) => setAt(prices, setPrices, i, e.target.value)} />}
            </Field>
            {l.serialized && (
              <>
                <Field label={t.fields.warrantyEnd} className="col-span-2" error={errors[`lines.${i}.warrantyEnd`]}>
                  {(p) => <Input {...p} type="date" value={warranties[i]} onChange={(e) => setAt(warranties, setWarranties, i, e.target.value)} />}
                </Field>
                <SerialsField className="col-span-2 sm:col-span-3" value={serials[i]} onChange={(v) => setAt(serials, setSerials, i, v)} quantity={l.quantity} error={errors[`lines.${i}.serials`]} />
              </>
            )}
          </div>
        </fieldset>
      ))}
      <p className="flex justify-between rounded-xl bg-muted p-3.5 text-(length:--text-body)">
        <span className="text-muted-foreground">{t.purchases.receiveTotal}</span>
        <span className="tabular font-(weight:--weight-heavy) text-heading">{formatIDR(total)}</span>
      </p>
      <Field label={t.common.notes}>
        {(p) => <Textarea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}
      </Field>
    </FormDialog>
  );
}

function Progress({ request, who }: { request: PurchaseDto; who: string }) {
  const step = purchaseStep(request.status);
  const steps = [
    { title: t.purchases.stepSubmitted, body: t.purchases.stepSubmittedBody(who, formatDate(request.createdAt)) },
    { title: t.purchases.stepApproved, body: t.purchases.stepApprovedBody },
    { title: t.purchases.stepReceived, body: t.purchases.stepReceivedBody },
  ];
  // Submitted counts as done once the request leaves Draft.
  const done = (i: number) => (i === 0 ? request.status !== "Draft" : step > i || (request.status === "Received" && i === 2));
  const closed = request.status === "Rejected" || request.status === "Cancelled";
  const note = request.status === "Rejected" ? t.purchases.rejectedNote : request.status === "Cancelled" ? t.purchases.cancelledNote : request.status === "Draft" ? t.purchases.draftNote : null;

  return (
    <ProgressCard
      title={t.purchases.progress}
      note={note}
      steps={steps.map((s, i) => {
        const isDone = done(i);
        const current = !closed && !isDone && step === i;
        return { ...s, done: isDone, current, state: isDone ? t.purchases.stepDone : current ? t.purchases.stepCurrent : t.purchases.stepUpcoming };
      })}
    />
  );
}

export default function PurchaseViewPage() {
  return <Suspense fallback={<TableSkeleton />}><PurchaseView /></Suspense>;
}
