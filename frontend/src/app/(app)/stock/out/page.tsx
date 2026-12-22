"use client";

import { Suspense, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/form-field";
import { InlineAlert } from "@/components/shared/inline-alert";
import { LinesEditor, firstLine, type LineDraft } from "@/components/shared/lines-editor";
import { TableSkeleton } from "@/components/shared/states";
import { useQueryId } from "@/hooks/use-query-id";
import { PageHeader } from "@/components/shared/page-header";
import { today } from "@/lib/format";
import { api, useRequestId } from "@/lib/api";
import { outgoingSchema, serverErrors, validate, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

export default function OutgoingStockPage() {
  return <Suspense fallback={<TableSkeleton />}><OutgoingStockForm /></Suspense>;
}

function OutgoingStockForm() {
  const scanned = useQueryId("item");
  const router = useRouter();
  const requestId = useRequestId();
  const [date, setDate] = useState(today);
  const [destination, setDestination] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineDraft[]>(() => [firstLine(scanned)]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = validate(outgoingSchema, { date, destination, notes, lines });
    setErrors(v.ok ? {} : v.errors);
    if (!v.ok) return;
    setPending(true);
    const r = await api.stock.out(v.data, requestId.id);
    setPending(false);
    if (!r.success) return setErrors(serverErrors(r.error));
    requestId.renew();
    toast.success(t.stock.savedOut(r.data.number));
    router.push("/stock");
  };

  return (
    <>
      <PageHeader title={t.stock.outTitle} description={t.stock.outDesc} crumbs={[{ label: t.nav.stock, href: "/stock" }, { label: t.stock.outTitle }]} />
      <form onSubmit={submit} noValidate>
        <Card className="max-w-225 gap-6">
          <div className="grid gap-4 px-(--card-spacing) sm:grid-cols-2">
            <Field label={t.fields.date} required error={errors.date}>
              {(p) => <Input {...p} type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />}
            </Field>
            <Field label={t.fields.destination} required error={errors.destination}>
              {(p) => <Input {...p} placeholder={t.fields.destinationHint} value={destination} onChange={(e) => setDestination(e.target.value)} />}
            </Field>
          </div>
          <section className="flex flex-col gap-3 border-t px-(--card-spacing) pt-6">
            <h2 className="text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.stock.outItemsSection}</h2>
            <LinesEditor mode="out" lines={lines} onChange={setLines} errors={errors} />
          </section>
          <div className="px-(--card-spacing)">
            <Field label={t.stock.noteField}>{(p) => <Textarea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
          </div>
          {errors._form && <div className="px-(--card-spacing)"><InlineAlert>{errors._form}</InlineAlert></div>}
          <div className="flex justify-end gap-2 border-t px-(--card-spacing) pt-6">
            <Button type="button" variant="outline" disabled={pending} onClick={() => router.back()}>{t.common.cancel}</Button>
            <Button type="submit" disabled={pending}>{pending ? t.common.saving : t.stock.saveOut}</Button>
          </div>
        </Card>
      </form>
    </>
  );
}
