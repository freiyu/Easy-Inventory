"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Field } from "@/components/shared/form-field";
import { ItemPicker } from "@/components/shared/item-picker";
import { PageHeader } from "@/components/shared/page-header";
import { CardsSkeleton, EmptyState, LoadGate } from "@/components/shared/states";
import { useGet } from "@/lib/api";
import type { TrendItem, Trends } from "@/lib/api/admin";
import type { ItemDto } from "@/lib/api/master";
import { formatNumber } from "@/lib/format";
import { storedLang, t } from "@/lib/strings";

const heading = "text-(length:--text-section) leading-tight font-(weight:--weight-heavy) text-heading";

/** "2026-12" as "Des 26" / "Dec 26". */
const shortMonth = (key: string) =>
  new Intl.DateTimeFormat(storedLang() === "id" ? "id-ID" : "en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`));

export default function TrendsPage() {
  const [itemId, setItemId] = useState("");
  const [item, setItem] = useState<ItemDto>();
  const load = useGet<Trends>("/trends", itemId ? { itemId } : {});
  const pick = (id: string, picked?: ItemDto) => { setItemId(id); setItem(picked); };

  return (
    <>
      <PageHeader title={t.trends.title} description={t.trends.description} />
      <LoadGate load={load} skeleton={<CardsSkeleton />}>
        {load.data && (
          <div className="flex flex-col gap-(--panel-gap)">
            <Card size="sm" className="gap-4">
              <h2 className={`px-(--card-spacing) ${heading}`}>{t.trends.itemTitle}</h2>
              <div className="px-(--card-spacing) sm:max-w-md">
                <Field label={t.fields.item} hint={t.trends.pickHint}>
                  {(p) => <ItemPicker {...p} value={itemId} item={item} onChange={(x) => pick(x ? String(x.id) : "", x ?? undefined)} />}
                </Field>
              </div>
              {load.data.item && <ItemTrend item={load.data.item} />}
            </Card>
            <TopItems rows={load.data.top} onPick={(id) => pick(String(id))} />
          </div>
        )}
      </LoadGate>
    </>
  );
}

const PLOT = 160;

/** One bar per month, the figure above each; one series, so no legend. Scrolls sideways on a phone. */
function ItemTrend({ item }: { item: TrendItem }) {
  const max = Math.max(1, ...item.monthly.map((m) => m.quantity));
  const step = 100 / item.monthly.length;
  const title = t.trends.monthlyTitle(item.unit);
  const figures = [
    [t.trends.currentStock, `${formatNumber(item.currentStock)} ${item.unit}`],
    [t.trends.outLast90, `${formatNumber(item.outLast90)} ${item.unit}`],
    [t.trends.runOut, item.daysLeft === null ? t.trends.noForecast : t.trends.days(item.daysLeft)],
  ];
  return (
    <div className="flex flex-col gap-4 px-(--card-spacing)">
      <dl className="grid gap-4 sm:grid-cols-3">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt className="text-(length:--text-table) text-muted-foreground">{label}</dt>
            <dd className="tabular text-(length:--text-body) font-(weight:--weight-bold) text-heading">{value}</dd>
          </div>
        ))}
      </dl>
      <h3 className="text-(length:--text-body) font-(weight:--weight-bold) text-heading">{item.itemName} · {title}</h3>
      {/* On a narrow screen the chart scrolls: start at the newest month. */}
      <div key={item.itemId} ref={(el) => { if (el) el.scrollLeft = el.scrollWidth; }} className="overflow-x-auto">
        <svg role="img" aria-label={`${title}: ${item.monthly.map((m) => `${shortMonth(m.month)} ${m.quantity}`).join(", ")}`}
          width="100%" height={PLOT + 48} className="min-w-[44rem] text-(length:--text-table)">
          {item.monthly.map((m, i) => {
            const height = Math.round((m.quantity / max) * PLOT);
            const middle = `${(i + 0.5) * step}%`;
            return (
              <g key={m.month}>
                <title>{`${shortMonth(m.month)}: ${formatNumber(m.quantity)} ${item.unit}`}</title>
                <text x={middle} y={PLOT - height + 18} textAnchor="middle" className="tabular fill-foreground">{formatNumber(m.quantity)}</text>
                {/* The nested svg clips the lower round corners, so the bar stands flat on the baseline. */}
                <svg x={`${(i + 0.25) * step}%`} y={PLOT + 24 - height} width={`${step / 2}%`} height={height}>
                  <rect width="100%" height={height + 4} rx={4} className="fill-primary" />
                </svg>
                <text x={middle} y={PLOT + 44} textAnchor="middle" className="fill-muted-foreground">{shortMonth(m.month)}</text>
              </g>
            );
          })}
          <line x1="0" x2="100%" y1={PLOT + 24} y2={PLOT + 24} className="stroke-border" />
        </svg>
      </div>
    </div>
  );
}

function TopItems({ rows, onPick }: { rows: Trends["top"]; onPick: (itemId: number) => void }) {
  if (rows.length === 0) return <EmptyState title={t.trends.emptyTitle} body={t.trends.emptyBody} />;
  const max = rows[0].transactions;
  return (
    <Card size="sm" className="gap-0 overflow-hidden p-0">
      <h2 className={`px-5 pt-4 sm:px-7 ${heading}`}>{t.trends.topTitle}</h2>
      <p className="px-5 pb-3 sm:px-7 text-(length:--text-table) text-muted-foreground">{t.trends.topCaption}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t.fields.item}</TableHead>
            <TableHead className="hidden w-1/2 sm:table-cell" aria-hidden />
            <TableHead className="text-right">{t.trends.colTransactions}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.itemId}>
              <TableCell className="whitespace-normal">
                <button type="button" onClick={() => onPick(r.itemId)} className="text-left font-(weight:--weight-bold) text-link hover:underline">{r.itemName}</button>
              </TableCell>
              <TableCell className="hidden sm:table-cell" aria-hidden>
                <svg width="100%" height="12">
                  <rect width={`${(r.transactions / max) * 100}%`} height="12" rx={4} className="fill-primary" />
                </svg>
              </TableCell>
              <TableCell className="tabular text-right">{formatNumber(r.transactions)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
