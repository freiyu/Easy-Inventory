"use client";
// Scan an item's QR label from a photo or a typed code (REQUIREMENT 5.4). The photo is read here and never sent.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ScanLine } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared/form-field";
import { InlineAlert } from "@/components/shared/inline-alert";
import { StockBadge } from "@/components/shared/status-badge";
import { api, useCurrentUser } from "@/lib/api";
import type { LookupDto } from "@/lib/api/master";
import { formatNumber } from "@/lib/format";
import { readQrFromFile } from "@/lib/qr-decode";
import { t } from "@/lib/strings";
import { cn } from "@/lib/utils";

type Problem = "unreadable" | "unopenable" | "unknown" | { message: string } | null;

/**
 * "Scan" and its dialog. With `onFound` the item goes straight to the caller (a form adds a line);
 * without it the dialog shows what can be done with the item.
 */
export function ScanButton({ iconOnly, onFound, className }: { iconOnly?: boolean; onFound?: (item: LookupDto) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size={iconOnly ? "icon" : "default"} aria-label={iconOnly ? t.scan.button : undefined} className={className} onClick={() => setOpen(true)}>
        <ScanLine className={cn(iconOnly && "size-5.5")} aria-hidden="true" />
        {!iconOnly && t.scan.button}
      </Button>
      {open && <ScanDialog onClose={() => setOpen(false)} onFound={onFound} />}
    </>
  );
}

function ScanDialog({ onClose, onFound }: { onClose: () => void; onFound?: (item: LookupDto) => void }) {
  const isAdmin = useCurrentUser()?.role === "Admin";
  const [item, setItem] = useState<LookupDto | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const file = useRef<HTMLInputElement>(null);
  // Reading and looking up take a moment; a dialog closed meanwhile must not still add a line.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const find = async (value: string) => {
    setBusy(true);
    const r = await api.items.lookup(value);
    if (!alive.current) return;
    setBusy(false);
    // A refused value (an address from some other QR, say) is simply not one of our codes.
    if (!r.success) return setProblem(r.status === 404 || r.error.code === "VALIDATION_ERROR" ? "unknown" : { message: r.error.message });
    setProblem(null);
    if (!onFound) return setItem(r.data);
    onFound(r.data);
    onClose();
  };

  const read = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const photo = e.target.files?.[0];
    e.target.value = ""; // the same photo can be chosen again
    if (!photo) return;
    setProblem(null);
    setBusy(true);
    const found = await readQrFromFile(photo).catch(() => undefined);
    if (!alive.current) return;
    setBusy(false);
    if (found) await find(found);
    else setProblem(found === null ? "unreadable" : "unopenable");
  };

  const message = !problem ? null
    : typeof problem === "object" ? problem.message
    : problem === "unknown" ? (isAdmin ? t.scan.unknownAdmin : t.scan.unknownStaff)
    : t.scan[problem];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        {item ? (
          <Result item={item} isAdmin={isAdmin} onClose={onClose} onAgain={() => { setItem(null); setCode(""); }} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t.scan.title}</DialogTitle>
              <DialogDescription>{t.scan.help}</DialogDescription>
            </DialogHeader>
            {message && <InlineAlert tone={problem === "unknown" ? "warning" : "danger"} role="alert">{message}</InlineAlert>}
            <p role="status" className="empty:sr-only">{busy ? t.scan.reading : ""}</p>
            <input ref={file} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={read} />
            <Button type="button" disabled={busy} onClick={() => file.current?.click()}>
              <span className="sm:hidden">{t.scan.take}</span>
              <span className="hidden sm:inline">{t.scan.choose}</span>
            </Button>
            {/* stopPropagation: the dialog can sit inside a page form, and React bubbles events through portals. */}
            <form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (code.trim()) void find(code); }} noValidate>
              <Field label={t.scan.typeLabel}>
                {(p) => (
                  <span className="flex gap-2">
                    <Input {...p} autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
                    <Button type="submit" variant="outline" disabled={busy || !code.trim()}>{t.scan.find}</Button>
                  </span>
                )}
              </Field>
            </form>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>{t.common.close}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Result({ item, isAdmin, onClose, onAgain }: { item: LookupDto; isAdmin: boolean; onClose: () => void; onAgain: () => void }) {
  const active = item.status === "Active";
  const { lendable } = item;
  const link = (href: string, label: string, primary?: boolean) => (
    <Link href={href} onClick={onClose} className={buttonVariants({ variant: primary ? "default" : "outline" })}>{label}</Link>
  );
  const numbers: [string, number | undefined][] = [[t.scan.inStock, item.currentStock], [t.scan.reserved, item.reserved], [t.scan.lendable, item.availableForLoan]];

  return (
    <>
      <DialogHeader>
        <span className="flex flex-wrap items-center gap-2 pr-10">
          <DialogTitle>{item.name}</DialogTitle>
          <StockBadge status={item.stockStatus} role={isAdmin ? "Admin" : "Staff"} />
        </span>
        <DialogDescription>
          {isAdmin ? <span className="font-mono">{item.code}</span> : `${item.categoryName}, ${item.subcategoryName}`}
        </DialogDescription>
      </DialogHeader>
      {isAdmin && (
        <dl className="grid grid-cols-3 gap-3">
          {numbers.map(([term, value]) => (
            <div key={term} className="flex flex-col gap-0.5">
              <dt className="text-(length:--text-meta) text-muted-foreground">{term}</dt>
              <dd className="tabular text-(length:--text-section) font-(weight:--weight-heavy) text-heading">{formatNumber(value ?? 0)}</dd>
            </div>
          ))}
        </dl>
      )}
      {!active && <InlineAlert tone="warning" role="note">{t.scan.inactive}</InlineAlert>}
      {active && !lendable && <p className="text-(length:--text-label)">{t.scan.notAvailable}</p>}
      <div className="flex flex-col gap-2">
        {active && lendable && link(`/loans/new?item=${item.id}`, isAdmin ? t.scan.loan : t.scan.requestLoan, true)}
        {active && isAdmin && (item.currentStock ?? 0) > 0 && link(`/stock/out?item=${item.id}`, t.scan.outgoing)}
        {link(`/items/view?id=${item.id}`, t.scan.openItem)}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onAgain}>{t.scan.again}</Button>
      </DialogFooter>
    </>
  );
}
