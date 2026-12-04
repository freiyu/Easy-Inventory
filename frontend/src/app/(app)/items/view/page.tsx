"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Pencil, Power, PowerOff, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { QrCode } from "@/components/shared/qr-code";
import { AssetCard } from "@/components/items/asset-card";
import { ItemPhoto } from "@/components/items/item-photo";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { PageHeader } from "@/components/shared/page-header";
import { ActiveBadge, StockBadge } from "@/components/shared/status-badge";
import { MovementTimeline } from "@/components/shared/movement-timeline";
import { ItemStockPanel } from "@/components/shared/stock-panel";
import { LoadGate, RecordNotFound, TableSkeleton } from "@/components/shared/states";
import { useQueryId } from "@/hooks/use-query-id";
import { api, useCurrentUser, useGet } from "@/lib/api";
import type { ItemDto } from "@/lib/api/master";
import { downloadQrPng } from "@/lib/qr-png";
import { formatDateTime, formatIDR, formatNumber } from "@/lib/format";
import { t } from "@/lib/strings";
import type { Role } from "@/lib/types";

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-(length:--text-meta) text-muted-foreground">{label}</dt>
      <dd className="text-(length:--text-body) font-(weight:--weight-bold) text-heading">{children}</dd>
    </div>
  );
}

function ItemView() {
  const id = useQueryId();
  const user = useCurrentUser();
  const load = useGet<ItemDto>(id ? `/items/${id}` : null);
  if (!user) return null;
  if (load.errorStatus === 404) return <RecordNotFound backHref="/items" backLabel={t.items.notFoundBack} />;
  return <LoadGate load={load} skeleton={<TableSkeleton />}>{load.data && <ItemDetail item={load.data} role={user.role} />}</LoadGate>;
}

function ItemDetail({ item, role }: { item: ItemDto; role: Role }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState<"toggle" | "delete" | null>(null);
  const isAdmin = role === "Admin";
  const lines = item.movements ?? [];
  const reserved = item.reserved ?? 0;
  const active = item.status === "Active";
  const qrValue = isAdmin ? item.code : item.barcode;

  return (
    <>
      <PageHeader
        title={item.name}
        crumbs={[{ label: t.nav.items, href: "/items" }, { label: isAdmin ? (item.code ?? item.name) : item.name }]}
        badge={<><StockBadge status={item.stockStatus} role={role} />{isAdmin && !active && <ActiveBadge status="Inactive" />}</>}
        description={isAdmin ? `${item.code} · ${item.categoryName}` : item.categoryName}
        actions={isAdmin && (
          <>
            <Link href={`/items/edit?id=${item.id}`} className={buttonVariants({ variant: "outline" })}><Pencil aria-hidden="true" />{t.items.edit}</Link>
            <Button variant="outline" onClick={() => setConfirm("toggle")}>{active ? <PowerOff aria-hidden="true" /> : <Power aria-hidden="true" />}{active ? t.items.deactivate : t.items.activate}</Button>
            <Button variant="destructive" onClick={() => setConfirm("delete")}><Trash2 aria-hidden="true" />{t.items.delete}</Button>
          </>
        )}
      />

      {/* Phones read stock, photo and QR, then details; from 1024 px the photo column sits at the right. */}
      <div className="grid items-start gap-(--panel-gap) lg:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr]">
        {isAdmin ? (
          <ItemStockPanel
            label={t.items.currentStock} stock={item.currentStock ?? 0} value={formatNumber(item.currentStock ?? 0)} unit={item.unit}
            minimum={item.minimumStock ?? 0} status={item.stockStatus} minimumLabel={`${t.items.colMinimum} ${formatNumber(item.minimumStock ?? 0)}`}
            figures={[
              { label: t.items.minimumStock, value: formatNumber(item.minimumStock ?? 0) },
              { label: t.items.reserved, value: formatNumber(reserved) },
              { label: t.items.availableForLoan, value: formatNumber(item.availableForLoan) },
            ]}
          />
        ) : (
          <Card size="sm" className="gap-3">
            <h2 className="px-(--card-spacing) text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.items.stockCard}</h2>
            <p className="flex flex-col items-start gap-3 px-(--card-spacing) text-(length:--text-body) text-muted-foreground">
              <StockBadge status={item.stockStatus} role={role} />
              {t.items.staffStockNote}
            </p>
          </Card>
        )}

        <Card size="sm" className="gap-3 px-(--card-spacing) lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <ItemPhoto id={item.id} name={item.name} version={item.photoVersion} emptyLabel={t.items.photoNone} className="h-45 w-full rounded-2xl border-0" />
          {qrValue && (
            <>
              {/* The label to print is the name and the QR code alone; the buttons are not part of it. */}
              <div className="print-label">
                <p className="hidden text-(length:--text-body) font-(weight:--weight-bold) print:block print:text-black">{item.name}</p>
                {/* Staff scan the QR but never read the code: no printed code line for them. */}
                <QrCode value={qrValue} showText={isAdmin} label={`${t.items.qrCard}: ${item.name}`} className="w-full px-6 py-5 print:border-0 print:p-2 [&_svg]:max-w-45" />
              </div>
              <div className="flex flex-col gap-3 print:hidden">
                {/* The file name uses the item name, never the code: Staff must not learn the code from it. */}
                <Button variant="outline" aria-label={`${t.items.qrDownload}: ${item.name}`} onClick={() => downloadQrPng(qrValue, `qr-${item.name}.png`, isAdmin ? qrValue : undefined)}><Download aria-hidden="true" />{t.items.qrDownload}</Button>
                <Button variant="outline" onClick={() => window.print()}><Printer aria-hidden="true" />{t.items.printLabel}</Button>
              </div>
            </>
          )}
        </Card>

        <Card size="sm" className="gap-4">
          <h2 className="px-(--card-spacing) text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.items.detailsCard}</h2>
          <dl className="grid gap-x-6 gap-y-4 px-(--card-spacing) sm:grid-cols-2">
            <Detail label={t.fields.category}>{item.categoryName}</Detail>
            <Detail label={t.fields.subcategory}>{item.subcategoryName}</Detail>
            <Detail label={t.fields.unit}>{item.unit}</Detail>
            {isAdmin && (
              <>
                <Detail label={t.fields.preferredSupplier}>{item.supplierName ?? "-"}</Detail>
                <Detail label={t.items.lastPrice}>{formatIDR(item.lastPurchasePrice ?? 0)}</Detail>
                <Detail label={t.fields.location}>{item.location || "-"}</Detail>
                <Detail label={t.common.status}><ActiveBadge status={item.status} /></Detail>
                <Detail label={t.items.createdAt}>{item.createdAt ? formatDateTime(item.createdAt) : "-"}</Detail>
                <Detail label={t.items.updatedAt}>{item.updatedAt ? formatDateTime(item.updatedAt) : "-"}</Detail>
                {item.notes && <div className="sm:col-span-2"><Detail label={t.common.notes}>{item.notes}</Detail></div>}
              </>
            )}
          </dl>
        </Card>
      </div>

      {isAdmin && <AssetCard item={item} className="mt-(--panel-gap)" />}

      {isAdmin && (
        <Card size="sm" className="mt-(--panel-gap) gap-3">
          <h2 className="px-(--card-spacing) text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading">{t.items.movements}</h2>
          <div className="px-(--card-spacing)">
            {lines.length === 0
              ? <p className="border-t py-6 text-(length:--text-body) text-muted-foreground">{t.items.movementsEmpty}</p>
              : <MovementTimeline movements={lines} />}
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={confirm === "toggle"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={active ? t.items.deactivateTitle(item.name) : t.items.activateTitle(item.name)}
        description={active ? t.items.deactivateBody : t.items.activateBody}
        confirmLabel={active ? t.items.deactivate : t.items.activate}
        onConfirm={async () => {
          const r = await api.items.setStatus(item.id, active ? "deactivate" : "activate");
          if (r.success) toast.success(active ? t.items.deactivated : t.items.activated);
          return r;
        }}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t.items.deleteTitle(item.name)}
        description={t.items.deleteBody}
        confirmLabel={t.items.delete}
        destructive
        onConfirm={async () => {
          const r = await api.items.remove(item.id);
          if (r.success) { toast.success(t.items.deleted); router.replace("/items"); }
          return r;
        }}
      />
    </>
  );
}

export default function ItemViewPage() {
  return <Suspense fallback={<TableSkeleton />}><ItemView /></Suspense>;
}
