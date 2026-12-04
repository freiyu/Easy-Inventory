"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog, FormDialog, ReasonDialog } from "@/components/shared/dialogs";
import { Field } from "@/components/shared/form-field";
import { SelectField } from "@/components/shared/select-field";
import { UnitPicker } from "@/components/shared/unit-fields";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ProgressCard } from "@/components/shared/progress-card";
import { PageHeader } from "@/components/shared/page-header";
import { LoadGate, RecordNotFound, TableSkeleton } from "@/components/shared/states";
import { LoanBadge } from "@/components/shared/status-badge";
import { useQueryId } from "@/hooks/use-query-id";
import { api, useCurrentUser, useGet, useRequestId, type Envelope } from "@/lib/api";
import type { LoanDto } from "@/lib/api/loans";
import { formatDate, formatDateTime, formatNumber, today } from "@/lib/format";
import { loanStep } from "@/lib/steps";
import { returnSchema, validate, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-(length:--text-meta) text-muted-foreground">{label}</dt>
      <dd className="text-(length:--text-body) font-(weight:--weight-bold) text-heading">{children}</dd>
    </div>
  );
}

/** The serial numbers still out on a line. */
function Serials({ units }: { units: LoanDto["lines"][number]["units"] }) {
  if (units.length === 0) return null;
  return <span className="block font-mono text-(length:--text-meta) font-(weight:--weight-regular) break-all whitespace-normal text-muted-foreground">{t.assets.stillOut}: {units.map((u) => u.serial).join(", ")}</span>;
}

type Dialog = "reject" | "issue" | "return" | "cancel" | null;

function LoanView() {
  const id = useQueryId();
  const user = useCurrentUser();
  const load = useGet<LoanDto>(id ? `/loans/${id}` : null);
  if (!user) return null;
  if (load.errorStatus === 404) return <RecordNotFound backHref="/loans" backLabel={t.loans.notFoundBack} />;
  return <LoadGate load={load} skeleton={<TableSkeleton />}>{load.data && <LoanDetail loan={load.data} userName={user.name} isAdmin={user.role === "Admin"} />}</LoadGate>;
}

function LoanDetail({ loan, userName, isAdmin }: { loan: LoanDto; userName: string; isAdmin: boolean }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState("");
  const status = loan.displayStatus;
  const totalQty = loan.lines.reduce((n, l) => n + l.quantity, 0);
  const outQty = loan.lines.reduce((n, l) => n + l.outstanding, 0);
  const issued = !!loan.issuedAt; // from here on the table shows what came back instead of stock numbers
  const borrowed = loan.status === "Borrowed";
  const stillOut = borrowed && outQty < totalQty ? ` ${t.loans.stillOut(outQty, totalQty)}` : "";
  const can = (a: LoanDto["allowedActions"][number]) => loan.allowedActions.includes(a);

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
        title={loan.number}
        crumbs={[{ label: t.nav.loans, href: "/loans" }, { label: loan.number }]}
        badge={<LoanBadge status={status} />}
        actions={
          <>
            {can("edit") && (
              <>
                <Link href={`/loans/edit?id=${loan.id}`} className={buttonVariants({ variant: "outline" })}>{t.loans.editDraft}</Link>
                <Button disabled={!!busy} onClick={() => act("submit", () => api.loans.submit(loan.id), t.loans.submitted)}>{busy === "submit" ? t.common.saving : t.loans.submit}</Button>
              </>
            )}
            {can("cancel") && (
              <Button variant="outline" disabled={!!busy} onClick={() => setDialog("cancel")}>
                {loan.status === "Pending Approval" && !isAdmin ? t.loans.cancelRequest : t.loans.cancel}
              </Button>
            )}
            {can("reject") && <Button variant="outline" disabled={!!busy} onClick={() => setDialog("reject")}>{t.loans.reject}</Button>}
            {can("approve") && <Button disabled={!!busy} onClick={() => act("approve", () => api.loans.approve(loan.id), t.loans.approved)}>{busy === "approve" ? t.common.saving : t.loans.approve}</Button>}
            {can("issue") && <Button disabled={!!busy} onClick={() => setDialog("issue")}>{t.loans.issue}</Button>}
            {can("return") && <Button disabled={!!busy} onClick={() => setDialog("return")}>{t.loans.recordReturn}</Button>}
          </>
        }
      />

      {status === "Overdue" && (
        <InlineAlert tone="danger" role="note" className="mb-(--panel-gap)">{t.loans.overdueNote(loan.daysOverdue)}{stillOut}</InlineAlert>
      )}
      {loan.dueInDays !== null && (
        <InlineAlert tone="warning" role="note" className="mb-(--panel-gap)">{t.loans.dueNote(loan.dueInDays, formatDate(loan.expectedReturnDate))}{stillOut}</InlineAlert>
      )}
      {stillOut && status !== "Overdue" && loan.dueInDays === null && (
        <InlineAlert tone="info" role="note" className="mb-(--panel-gap)">{t.loans.partly}{stillOut}</InlineAlert>
      )}

      <div className="grid items-start gap-(--panel-gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-(--panel-gap)">
          <Card size="sm" className="gap-4">
            <h2 className="px-(--card-spacing) text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.loans.detailTitle}</h2>
            <dl className="grid gap-x-6 gap-y-4 px-(--card-spacing) sm:grid-cols-2">
              <Detail label={t.loans.borrower}>{loan.borrowerName}</Detail>
              <Detail label={t.loans.requestedOn}>{formatDateTime(loan.createdAt)}</Detail>
              <Detail label={t.loans.loanDate}>{formatDate(loan.loanDate)}</Detail>
              <Detail label={t.loans.expectedReturn}>{formatDate(loan.expectedReturnDate)}</Detail>
              <div className="sm:col-span-2"><Detail label={t.loans.purpose}>{loan.purpose}</Detail></div>
              {loan.notes && <div className="sm:col-span-2"><Detail label={t.loans.note}>{loan.notes}</Detail></div>}
              {loan.approvedBy && <Detail label={loan.status === "Rejected" ? t.loans.rejectedBy : t.loans.approvedBy}>{loan.approvedByName} · {formatDate(loan.approvedAt)}</Detail>}
              {loan.rejectReason && <div className="sm:col-span-2"><Detail label={t.loans.rejectReason}>{loan.rejectReason}</Detail></div>}
              {loan.issuedBy && <Detail label={t.loans.issuedBy}>{loan.issuedByName} · {formatDate(loan.issuedAt)}</Detail>}
            </dl>
          </Card>

          <Card size="sm" className="gap-0 overflow-hidden p-0">
            <h2 className="px-5 py-4 sm:px-7 text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.loans.itemsCard}</h2>
            <div className="hidden sm:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.loans.colItem}</TableHead>
                    <TableHead className="text-right">{t.loans.colQty}</TableHead>
                    {issued && <TableHead className="text-right">{t.loans.colReturned}</TableHead>}
                    {issued && <TableHead className="text-right">{t.loans.colStillOut}</TableHead>}
                    {isAdmin && !issued && <TableHead className="text-right">{t.loans.colStockNow}</TableHead>}
                    {isAdmin && !issued && <TableHead className="text-right">{t.loans.colAvailable}</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loan.lines.map((l) => (
                    <TableRow key={l.itemId}>
                      <TableCell className="font-(weight:--weight-bold) text-heading">{l.itemName}<Serials units={l.units} /></TableCell>
                      <TableCell className="tabular text-right">{formatNumber(l.quantity)} {l.unit}</TableCell>
                      {issued && <TableCell className="tabular text-right whitespace-normal">{t.loans.returnedCounts(l.good, l.damaged, l.lost)}</TableCell>}
                      {issued && <TableCell className="tabular text-right">{formatNumber(l.outstanding)}</TableCell>}
                      {isAdmin && !issued && <TableCell className="tabular text-right">{l.currentStock !== undefined ? formatNumber(l.currentStock) : "-"}</TableCell>}
                      {isAdmin && !issued && <TableCell className="tabular text-right">{l.availableForLoan !== undefined ? formatNumber(l.availableForLoan) : "-"}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="flex flex-col divide-y border-t sm:hidden" aria-label={t.loans.itemsCard}>
              {loan.lines.map((l) => (
                <li key={l.itemId} className="flex flex-col gap-1 px-5 py-3.5">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="font-(weight:--weight-bold) text-heading">{l.itemName}<Serials units={l.units} /></span>
                    <span className="tabular">{formatNumber(l.quantity)} {l.unit}</span>
                  </span>
                  {issued && <span className="tabular text-(length:--text-meta) text-muted-foreground">{t.loans.colReturned}: {t.loans.returnedCounts(l.good, l.damaged, l.lost)} · {t.loans.colStillOut}: {formatNumber(l.outstanding)}</span>}
                  {isAdmin && !issued && <span className="tabular text-(length:--text-meta) text-muted-foreground">{t.loans.colStockNow}: {l.currentStock !== undefined ? formatNumber(l.currentStock) : "-"} · {t.loans.colAvailable}: {l.availableForLoan !== undefined ? formatNumber(l.availableForLoan) : "-"}</span>}
                </li>
              ))}
            </ul>
          </Card>

          {loan.returns.length > 0 && <History returns={loan.returns} />}
        </div>

        <div className="flex flex-col gap-(--panel-gap)">
          <Progress loan={loan} who={loan.borrowerName} />
          {can("approve") && (
            <InlineAlert tone="info">{t.loans.approveInfo(totalQty)}</InlineAlert>
          )}
        </div>
      </div>

      {dialog === "reject" && (
        <ReasonDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={t.loans.rejectTitle(loan.number)}
          description={t.loans.rejectBody}
          confirmLabel={t.loans.rejectConfirm}
          onConfirm={async (reason) => {
            const r = await api.loans.reject(loan.id, reason);
            if (r.success) toast.success(t.loans.rejected);
            return r;
          }}
        />
      )}
      {dialog === "issue" && (
        <IssueDialog loan={loan} onClose={() => setDialog(null)} />
      )}
      {dialog === "cancel" && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={t.loans.cancelTitle(loan.number)}
          description={t.loans.cancelBody}
          confirmLabel={t.loans.cancel}
          destructive
          onConfirm={async () => {
            const r = await api.loans.cancel(loan.id);
            if (r.success) toast.success(t.loans.cancelled);
            return r;
          }}
        />
      )}
      {dialog === "return" && <ReturnDialog loan={loan} receiver={userName} onClose={() => setDialog(null)} />}
    </>
  );
}

/** Serialized lines (requirement 6.4): the Admin picks which units leave. */
function IssueDialog({ loan, onClose }: { loan: LoanDto; onClose: () => void }) {
  const [picks, setPicks] = useState<Record<number, number[]>>({});
  const serialized = loan.lines.filter((l) => l.serialized);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t.loans.issueTitle(loan.number)}
      description={t.loans.issueBody}
      confirmLabel={t.loans.issueConfirm}
      onConfirm={async () => {
        // Say which item is short before asking the server.
        const short = serialized.find((l) => (picks[l.id]?.length ?? 0) !== l.quantity);
        if (short) return { success: false as const, status: 422, error: { code: "VALIDATION_ERROR" as const, message: `${short.itemName}: ${t.errors.unitCount(short.quantity)}` } };
        const r = await api.loans.issue(loan.id, serialized.length ? serialized.map((l) => ({ lineId: l.id, assetIds: picks[l.id] ?? [] })) : undefined);
        if (r.success) toast.success(t.loans.issued);
        return r;
      }}
    >
      <ul className="rounded-xl bg-muted p-3.5 text-(length:--text-body)">
        {loan.lines.map((l) => <li key={l.itemId}>{l.itemName} × {l.quantity}</li>)}
      </ul>
      {serialized.map((l) => (
        <UnitPicker key={l.id} itemId={l.itemId} label={t.assets.pickFor(l.itemName)} quantity={l.quantity} value={picks[l.id] ?? []} onChange={(ids) => setPicks({ ...picks, [l.id]: ids })} />
      ))}
    </ConfirmDialog>
  );
}

/** Newest first. */
function History({ returns }: { returns: LoanDto["returns"] }) {
  return (
    <Card size="sm" className="gap-0 overflow-hidden p-0">
      <h2 className="px-5 py-4 sm:px-7 text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.loans.history}</h2>
      <ul className="flex flex-col divide-y border-t">
        {[...returns].reverse().map((r) => (
          <li key={r.id} className="flex flex-col gap-1 px-5 py-3.5 sm:px-7">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-(weight:--weight-bold) text-heading">{formatDate(r.returnDate)}</span>
              <span className="text-(length:--text-meta) text-muted-foreground">{t.loans.historyReceived(r.receivedByName)}</span>
            </span>
            {r.lines.map((l) => <span key={l.lineId} className="text-(length:--text-label)">{l.itemName}: {t.loans.returnedCounts(l.good, l.damaged, l.lost)}</span>)}
            {r.notes && <span className="text-(length:--text-meta) text-muted-foreground">{r.notes}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

const CONDITIONS = ["good", "damaged", "lost"] as const;

function ReturnDialog({ loan, receiver, onClose }: { loan: LoanDto; receiver: string; onClose: () => void }) {
  const requestId = useRequestId();
  const [open] = useState(() => loan.lines.filter((l) => l.outstanding > 0));
  const [returnDate, setReturnDate] = useState(today());
  const [notes, setNotes] = useState("");
  // Everything still out comes back good unless the Admin says otherwise.
  const [lines, setLines] = useState(() => open.map((l) => ({ lineId: l.id, good: String(l.outstanding), damaged: "0", lost: "0" })));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  /** Per unit of a serialized line: its condition, or "out" when it does not come back yet. */
  const [conditions, setConditions] = useState<Record<number, string>>({});
  const returning = (line: LoanDto["lines"][number]) =>
    line.units.map((u) => ({ assetId: u.id, condition: conditions[u.id] ?? "good" })).filter((u) => u.condition !== "out");

  /** Counting a unit as damaged or lost takes it off Good, so a line does not exceed what is still out. */
  const setCount = (i: number, k: (typeof CONDITIONS)[number], value: string) =>
    setLines((all) => all.map((x, j) => {
      if (j !== i) return x;
      const next = { ...x, [k]: value };
      const room = open[i].outstanding - Number(next.damaged) - Number(next.lost);
      return k !== "good" && Number(next.good) > room ? { ...next, good: String(Math.max(0, room)) } : next;
    }));

  const submit = async () => {
    const v = validate(returnSchema, {
      returnDate, notes,
      lines: lines.map((x, i) => {
        if (!open[i].serialized) return x;
        const assets = returning(open[i]);
        const count = (k: string) => String(assets.filter((a) => a.condition === k).length);
        return { lineId: x.lineId, good: count("good"), damaged: count("damaged"), lost: count("lost"), assets };
      }),
    });
    setErrors(v.ok ? {} : v.errors);
    if (!v.ok) return;
    setPending(true);
    const r = await api.loans.return(loan.id, v.data, requestId.id);
    setPending(false);
    if (!r.success) return setErrors({ ...(r.error.fields ?? {}), _form: r.error.message });
    toast.success(t.loans.returned);
    onClose();
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t.loans.returnTitle(loan.number)}
      description={t.loans.returnBody}
      submitLabel={t.loans.returnConfirm}
      pending={pending}
      onSubmit={submit}
      error={errors._form}
      className="sm:max-w-140"
    >
      {open.map((line, i) => (
        <fieldset key={line.id} aria-describedby={errors[`lines.${i}.assets`] ? `return-${line.id}-error` : undefined} className="flex min-w-0 flex-col gap-2.5 rounded-2xl border bg-background p-3">
          <legend className="sr-only">{line.itemName}, {t.loans.stillOutLine(line.outstanding)}</legend>
          <p className="flex items-baseline justify-between gap-3" aria-hidden="true">
            <span className="font-(weight:--weight-bold) text-heading">{line.itemName}</span>
            <span className="text-(length:--text-meta) text-muted-foreground">{t.loans.stillOutLine(line.outstanding)}</span>
          </p>
          {line.serialized ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {line.units.map((u) => (
                <Field key={u.id} label={u.serial}>
                  {(p) => <SelectField {...p} value={conditions[u.id] ?? "good"} onChange={(v) => setConditions((c) => ({ ...c, [u.id]: v }))}
                    options={[...CONDITIONS.map((k) => ({ value: k as string, label: t.fields[k] })), { value: "out", label: t.assets.stillOut }]} />}
                </Field>
              ))}
              {errors[`lines.${i}.assets`] && <p id={`return-${line.id}-error`} role="alert" className="ezi-field-error text-(length:--text-meta) font-(weight:--weight-strong) text-danger-icon sm:col-span-2">{errors[`lines.${i}.assets`]}</p>}
            </div>
          ) : (
            <div className="grid grid-cols-3 items-start gap-2">
              {CONDITIONS.map((k) => (
                <Field key={k} label={t.fields[k]} error={errors[`lines.${i}.${k}`]}>
                  {(p) => <Input {...p} inputMode="numeric" value={lines[i][k]} onFocus={(e) => e.target.select()} onChange={(e) => setCount(i, k, e.target.value)} />}
                </Field>
              ))}
            </div>
          )}
        </fieldset>
      ))}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.fields.returnDate} required error={errors.returnDate}>
          {(p) => <Input {...p} type="date" min={loan.returnFloor} max={today()} value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />}
        </Field>
        <Field label={t.loans.receivedBy}>
          {(p) => <Input {...p} readOnly disabled value={receiver} />}
        </Field>
      </div>
      <Field label={t.fields.returnNote}>
        {(p) => <Textarea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}
      </Field>
    </FormDialog>
  );
}

function Progress({ loan, who }: { loan: LoanDto; who: string }) {
  const step = loanStep(loan.status);
  const steps = [
    { title: t.loans.stepSubmitted, body: t.loans.stepSubmittedBody(who, formatDate(loan.createdAt)) },
    { title: t.loans.stepApproved, body: t.loans.stepApprovedBody },
    { title: t.loans.stepBorrowed, body: t.loans.stepBorrowedBody },
    { title: t.loans.stepCompleted, body: t.loans.stepCompletedBody },
  ];
  // Submitted counts as done once the request leaves Draft.
  const done = (i: number) => (i === 0 ? loan.status !== "Draft" && step >= 0 : step > i);
  const closed = loan.status === "Rejected" || loan.status === "Cancelled";
  const note = loan.status === "Rejected" ? t.loans.rejectedNote : loan.status === "Cancelled" ? t.loans.cancelledNote : loan.status === "Draft" ? t.loans.draftNote : null;

  return (
    <ProgressCard
      title={t.loans.progress}
      note={note}
      steps={steps.map((s, i) => {
        const isDone = done(i) || (loan.status === "Completed" && i === 3);
        const current = !closed && !isDone && step === i;
        return { ...s, done: isDone, current, state: isDone ? t.loans.stepDone : current ? t.loans.stepCurrent : t.loans.stepUpcoming };
      })}
    />
  );
}

export default function LoanViewPage() {
  return <Suspense fallback={<TableSkeleton />}><LoanView /></Suspense>;
}
