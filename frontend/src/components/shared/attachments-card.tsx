"use client";
// Receipts and photos of one record (requirement 6.3). Admin only: the caller decides who sees it.
import { useEffect, useId, useRef, useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { api } from "@/lib/api";
import type { AttachmentDto } from "@/lib/api/stock";
import { ATTACHMENT_MAX_BYTES } from "@/lib/constants";
import { formatDate, formatNumber } from "@/lib/format";
import { preparePhoto } from "@/lib/photo-prepare";
import { t } from "@/lib/strings";

const MAX = 3;

export function AttachmentsCard({ parent, items, className }: { parent: string; items: AttachmentDto[]; className?: string }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<AttachmentDto | null>(null);
  const label = (a: AttachmentDto) => `${t.attachments.item} ${items.indexOf(a) + 1} (${a.type.toUpperCase()})`;
  const detail = (a: AttachmentDto) => `${formatNumber(Math.max(1, Math.round(a.size / 1024)))} KB · ${formatDate(a.createdAt)}`;

  // The control that had focus can disappear (input at 3 files, the row after a removal): move focus to the heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const count = useRef(items.length);
  useEffect(() => {
    if (count.current !== items.length && document.activeElement === document.body) heading.current?.focus();
    count.current = items.length;
  }, [items.length]);

  const add = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setError("");
    setBusy(true);
    // A phone photo over the limit is made smaller first; a PDF cannot be, so it is refused.
    const body = file.size <= ATTACHMENT_MAX_BYTES ? file : await preparePhoto(file).catch(() => null);
    const r = body ? await api.attachments.add(parent, body) : null;
    setBusy(false);
    input.value = "";
    if (!r) setError(t.errors.attachmentTooBig);
    else if (!r.success) setError(r.error.message);
    else toast.success(t.attachments.added);
  };

  return (
    <Card size="sm" className={`gap-3 ${className ?? ""}`}>
      <p role="status" className="sr-only">{busy ? t.attachments.uploading : ""}</p>
      <h2 ref={heading} tabIndex={-1} className="px-(--card-spacing) text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.attachments.title}</h2>
      {items.length === 0 ? (
        <p className="px-(--card-spacing) text-muted-foreground">{t.attachments.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y px-(--card-spacing)">
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="flex flex-col">
                <span className="font-(weight:--weight-bold) text-heading">{label(a)}</span>
                <span className="tabular text-(length:--text-meta) text-muted-foreground">{detail(a)}</span>
              </span>
              <span className="flex gap-2">
                <Button variant="outline" size="sm" aria-label={`${t.attachments.download} ${label(a)}`} onClick={() => api.attachments.download(a.id).then((r) => !r.success && toast.error(r.error.message))}><Download aria-hidden="true" />{t.attachments.download}</Button>
                <Button variant="destructive" size="sm" aria-label={`${t.attachments.remove} ${label(a)}`} onClick={() => setRemoving(a)}><Trash2 aria-hidden="true" />{t.attachments.remove}</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1.5 px-(--card-spacing)">
        {items.length >= MAX ? (
          <p className="text-(length:--text-meta) text-muted-foreground">{t.attachments.full}</p>
        ) : (
          <>
            <label htmlFor={id} className="font-(weight:--weight-bold) text-heading">{busy ? t.attachments.uploading : t.attachments.add}</label>
            <Input id={id} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" aria-disabled={busy} onClick={(e) => busy && e.preventDefault()} onChange={add} aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`} aria-invalid={!!error} />
            <p id={`${id}-hint`} className="text-(length:--text-meta) text-muted-foreground">{t.attachments.hint}</p>
          </>
        )}
        {error && <p id={`${id}-error`} role="alert" className="ezi-field-error text-(length:--text-meta) font-(weight:--weight-strong) text-danger-icon">{error}</p>}
      </div>
      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          title={t.attachments.removeTitle}
          description={`${label(removing)} · ${detail(removing)}. ${t.attachments.removeBody}`}
          confirmLabel={t.attachments.remove}
          destructive
          onConfirm={async () => {
            const r = await api.attachments.remove(removing.id);
            if (r.success) toast.success(t.attachments.removed);
            return r;
          }}
        />
      )}
    </Card>
  );
}
