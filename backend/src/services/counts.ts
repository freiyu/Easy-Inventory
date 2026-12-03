// Stock count (REQUIREMENT 5.3, v1.3): Admins count shelves in one open session, then adjust stock once.
import type { Prisma } from "../db";
import { Prisma as PrismaNs } from "../generated/prisma/client";
import { fail, notFound } from "../http";
import { paged, type Query } from "../list";
import type { CountInput } from "../schemas";
import { t } from "../shared";
import { assertActive, iso, isoOrNull, lockItems, lockRow, log, nextNumber, postTransaction, toDate, write, type Ctx, type SessionUser } from "./core";

const e = t.errors;
const name = { select: { name: true } } as const;
const include = {
  createdBy: name, closedBy: name, transaction: { select: { number: true } },
  lines: { include: { item: { select: { name: true, code: true, unit: true, status: true, location: true } } } },
} satisfies Prisma.StockCountInclude;
type Row = Prisma.StockCountGetPayload<{ include: typeof include }>;

function dto(s: Row) {
  const lines = s.lines
    .map((l) => ({
      itemId: l.itemId, name: l.item.name, code: l.item.code, unit: l.item.unit, itemActive: l.item.status === "Active", location: l.item.location,
      systemStock: l.systemStock, counted: l.counted, difference: l.counted === null ? null : l.counted - l.systemStock!,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const counted = lines.filter((l) => l.counted !== null);
  const differences = counted.filter((l) => l.difference !== 0).length;
  return {
    id: s.id, number: s.number, status: s.status as "Open" | "Approved" | "Cancelled", scope: s.scope, scopeLabel: s.scopeLabel,
    createdAt: iso(s.createdAt), createdByName: s.createdBy.name, closedAt: isoOrNull(s.closedAt), closedByName: s.closedBy?.name ?? "-",
    transactionId: s.transactionId, transactionNumber: s.transaction?.number ?? null,
    totals: { items: lines.length, counted: counted.length, differences, matching: counted.length - differences, notCounted: lines.length - counted.length },
    lines,
  };
}

export async function oneCount(c: Ctx, id: number) {
  const s = await c.tx.stockCount.findUnique({ where: { id }, include });
  if (!s) throw notFound();
  return dto(s);
}

export async function listCounts(c: Ctx, q: Query) {
  const rows = (await c.tx.stockCount.findMany({ include })).map((s) => {
    const { lines: _lines, ...head } = dto(s);
    return head;
  });
  return paged(rows, q, { number: (r) => r.number, createdAt: (r) => r.createdAt, status: (r) => r.status }, "number:desc");
}

/** The active items a scope covers, and the label kept with the session. */
async function scopeOf(c: Ctx, input: CountInput): Promise<{ where: Prisma.ItemWhereInput; label: string }> {
  const bad = (field: string, message: string) => fail("VALIDATION_ERROR", e.fix, { [field]: message });
  if (input.scope === "category") {
    const g = input.categoryId ? await c.tx.category.findUnique({ where: { id: input.categoryId } }) : null;
    if (!g) throw bad("categoryId", t.validation.selectCategory);
    return { where: { categoryId: g.id }, label: g.name };
  }
  if (input.scope === "subcategory") {
    const g = input.subcategoryId ? await c.tx.subcategory.findUnique({ where: { id: input.subcategoryId } }) : null;
    if (!g) throw bad("subcategoryId", t.validation.selectSubcategory);
    return { where: { subcategoryId: g.id }, label: g.name };
  }
  if (input.scope === "location") {
    if (!input.location) throw bad("location", t.validation.selectLocation);
    return { where: { location: input.location }, label: input.location };
  }
  if (input.scope === "items") {
    const ids = [...new Set(input.itemIds ?? [])];
    if (ids.length === 0) throw bad("itemIds", t.validation.selectItems);
    const picked = await c.tx.item.findMany({ where: { id: { in: ids }, status: "Active" }, select: { name: true }, orderBy: { name: "asc" } });
    if (picked.length !== ids.length) throw bad("itemIds", e.countItemsGone);
    const names = picked.map((i) => i.name).join(", ");
    return { where: { id: { in: ids } }, label: names.length > 200 ? `${names.slice(0, 197)}...` : names };
  }
  return { where: {}, label: "" };
}

export async function createCount(actor: SessionUser, input: CountInput) {
  const create = () => write(actor, async (c) => {
    const { where, label } = await scopeOf(c, input);
    const items = await c.tx.item.findMany({ where: { ...where, status: "Active" }, select: { id: true }, orderBy: { id: "asc" } });
    if (items.length === 0) {
      const field = input.scope === "category" ? "categoryId" : input.scope === "subcategory" ? "subcategoryId" : input.scope === "location" ? "location" : "scope";
      throw fail("VALIDATION_ERROR", e.countEmpty, { [field]: e.countEmpty });
    }
    if (await c.tx.stockCount.findFirst({ where: { openGuard: true } })) throw fail("CONFLICT", e.countOpen);
    const made = await c.tx.stockCount.create({
      data: {
        number: await nextNumber(c.tx, "SO", c.today), status: "Open", openGuard: true, scope: input.scope, scopeLabel: label, createdById: actor.id,
        lines: { create: items.map((i) => ({ itemId: i.id })) },
      },
    });
    await log(c, "Stock count started", "Stock", made.number);
    return oneCount(c, made.id);
  });
  try {
    return await create();
  } catch (err) {
    // Two sessions started at once: the unique open_guard stops the second.
    if (err instanceof PrismaNs.PrismaClientKnownRequestError && err.code === "P2002") throw fail("CONFLICT", e.countOpen);
    throw err;
  }
}

/** Locks the session, so saving a count, approving and cancelling cannot overlap. */
async function openCount(c: Ctx, id: number) {
  await lockRow(c.tx, "stock_counts", id);
  const s = await c.tx.stockCount.findUniqueOrThrow({ where: { id }, include });
  if (s.status !== "Open") throw fail("BUSINESS_RULE_VIOLATION", e.countClosed);
  return s;
}

/** Saves (or clears) one physical count with the system stock of this moment. */
export function saveCount(actor: SessionUser, id: number, itemId: number, counted: number | null) {
  return write(actor, async (c) => {
    const s = await openCount(c, id);
    const line = s.lines.find((l) => l.itemId === itemId);
    if (!line) throw notFound();
    const stock = counted === null ? null : (await lockItems(c.tx, [itemId])).get(itemId)!.currentStock;
    await c.tx.stockCountItem.update({ where: { id: line.id }, data: { counted, systemStock: stock, countedAt: counted === null ? null : c.now } });
    return oneCount(c, id);
  });
}

/** One ADJUSTMENT with every difference, or nothing at all. Admins may approve their own count. */
export function approveCount(actor: SessionUser, id: number) {
  return write(actor, async (c) => {
    const s = await openCount(c, id);
    const counted = s.lines.filter((l) => l.counted !== null);
    if (counted.length === 0) throw fail("BUSINESS_RULE_VIOLATION", e.countNothing);
    const changes = counted.map((l) => ({ itemId: l.itemId, change: l.counted! - l.systemStock! })).filter((x) => x.change !== 0);
    let transactionId: number | null = null;
    if (changes.length > 0) {
      const items = await lockItems(c.tx, changes.map((x) => x.itemId));
      const negative = changes.filter((x) => items.get(x.itemId)!.currentStock + x.change < 0).map((x) => items.get(x.itemId)!.name);
      const inactive = changes.filter((x) => items.get(x.itemId)!.status !== "Active").map((x) => items.get(x.itemId)!.name);
      if (negative.length || inactive.length) throw fail("BUSINESS_RULE_VIOLATION", e.countBlocked(negative.join(", "), inactive.join(", ")));
      assertActive(items.values());
      transactionId = await postTransaction(c, { type: "ADJUSTMENT", date: c.today, reason: t.stockCount.reason(s.number), lines: changes });
    }
    await c.tx.stockCount.update({ where: { id }, data: { status: "Approved", openGuard: null, closedById: actor.id, closedAt: c.now, transactionId } });
    await log(c, "Stock count approved", "Stock", s.number);
    return oneCount(c, id);
  });
}

export function cancelCount(actor: SessionUser, id: number) {
  return write(actor, async (c) => {
    const s = await openCount(c, id);
    await c.tx.stockCount.update({ where: { id }, data: { status: "Cancelled", openGuard: null, closedById: actor.id, closedAt: c.now } });
    await log(c, "Stock count cancelled", "Stock", s.number);
    return oneCount(c, id);
  });
}
