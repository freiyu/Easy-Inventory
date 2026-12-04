// Stock counts (REQUIREMENT 5.3, v1.3): Admins keep named lists of items, count them whenever they like and save.
// Each save adjusts stock once and is kept in the count's history.
import type { Prisma } from "../db";
import { fail, notFound } from "../http";
import { paged, searchRows, type Query } from "../list";
import type { CountInput } from "../schemas";
import { t } from "../shared";
import { iso, lockItems, lockRow, log, nextNumber, postTransaction, write, type Ctx, type SessionUser } from "./core";

const e = t.errors;
const person = { select: { name: true } } as const;
const itemFields = { select: { name: true, code: true, unit: true, status: true, location: true, serialized: true } } as const;
const include = {
  createdBy: person,
  lines: { include: { item: itemFields } },
  saves: { orderBy: { id: "desc" }, include: { savedBy: person, transaction: { select: { number: true } }, lines: { include: { item: itemFields } } } },
} satisfies Prisma.StockCountInclude;
type Row = Prisma.StockCountGetPayload<{ include: typeof include }>;

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

function dto(s: Row) {
  const lines = s.lines
    .map((l) => ({
      itemId: l.itemId, name: l.item.name, code: l.item.code, unit: l.item.unit, itemActive: l.item.status === "Active", location: l.item.location, serialized: l.item.serialized,
      systemStock: l.systemStock, counted: l.counted, difference: l.counted === null ? null : l.counted - l.systemStock!,
    }))
    .sort(byName);
  const counted = lines.filter((l) => l.counted !== null);
  const saves = s.saves.map((x) => ({
    id: x.id, savedAt: iso(x.savedAt), savedByName: x.savedBy?.name ?? "-", transactionId: x.transactionId, transactionNumber: x.transaction?.number ?? null,
    lines: x.lines
      .map((l) => ({ itemId: l.itemId, name: l.item.name, code: l.item.code, unit: l.item.unit, systemStock: l.systemStock, counted: l.counted, difference: l.counted - l.systemStock }))
      .sort(byName),
  }));
  return {
    id: s.id, number: s.number, name: s.name, createdAt: iso(s.createdAt), createdByName: s.createdBy.name,
    lastSavedAt: saves[0]?.savedAt ?? null, saveCount: saves.length,
    totals: { items: lines.length, counted: counted.length, differences: counted.filter((l) => l.difference !== 0).length, notCounted: lines.length - counted.length },
    lines, saves,
  };
}

export async function oneCount(c: Ctx, id: number) {
  const s = await c.tx.stockCount.findUnique({ where: { id }, include });
  if (!s) throw notFound();
  return dto(s);
}

export async function listCounts(c: Ctx, q: Query) {
  // shortcut: every count is read with its history, then cut to the page; select totals instead if counts pile up.
  let rows = (await c.tx.stockCount.findMany({ include })).map((s) => {
    const { lines: _lines, saves: _saves, ...head } = dto(s);
    return head;
  });
  rows = searchRows(rows, q, (r) => [r.name, r.number]);
  return paged(rows, q, { name: (r) => r.name, createdAt: (r) => r.createdAt, lastSavedAt: (r) => r.lastSavedAt ?? "" }, "createdAt:desc");
}

const bad = (field: string, message: string) => fail("VALIDATION_ERROR", e.fix, { [field]: message });

/** The chosen items, each once; all must exist and be active. */
async function chosen(c: Ctx, itemIds: number[]) {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) throw bad("itemIds", t.validation.selectItems);
  const found = await c.tx.item.findMany({ where: { id: { in: ids }, status: "Active" }, select: { id: true, serialized: true } });
  if (found.length !== ids.length) throw bad("itemIds", e.countItemsGone);
  if (found.some((i) => i.serialized)) throw bad("itemIds", e.countSerialized); // counted by unit instead (6.4)
  return ids;
}

/** The active items a new count starts with. */
async function startItems(c: Ctx, input: CountInput): Promise<number[]> {
  if (input.scope === "items") return chosen(c, input.itemIds ?? []);
  let where: Prisma.ItemWhereInput = {};
  let field = "scope";
  if (input.scope === "category") {
    field = "categoryId";
    if (!input.categoryId || !(await c.tx.category.findUnique({ where: { id: input.categoryId } }))) throw bad(field, t.validation.selectCategory);
    where = { categoryId: input.categoryId };
  } else if (input.scope === "subcategory") {
    field = "subcategoryId";
    if (!input.subcategoryId || !(await c.tx.subcategory.findUnique({ where: { id: input.subcategoryId } }))) throw bad(field, t.validation.selectSubcategory);
    where = { subcategoryId: input.subcategoryId };
  } else if (input.scope === "location") {
    field = "location";
    if (!input.location) throw bad(field, t.validation.selectLocation);
    where = { location: input.location };
  }
  const items = await c.tx.item.findMany({ where: { ...where, status: "Active", serialized: false }, select: { id: true }, orderBy: { id: "asc" } });
  if (items.length === 0) throw bad(field, e.countEmpty);
  return items.map((i) => i.id);
}

export function createCount(actor: SessionUser, input: CountInput) {
  return write(actor, async (c) => {
    const ids = await startItems(c, input);
    const made = await c.tx.stockCount.create({
      data: { number: await nextNumber(c.tx, "SO", c.today), name: input.name, createdById: actor.id, lines: { create: ids.map((itemId) => ({ itemId })) } },
    });
    await log(c, "Stock count created", "Stock", made.number, made.name);
    return oneCount(c, made.id);
  });
}

/** Locks the count, so typing, saving and changing its list cannot overlap. */
async function locked(c: Ctx, id: number) {
  await lockRow(c.tx, "stock_counts", id);
  return c.tx.stockCount.findUniqueOrThrow({ where: { id }, include });
}

export function renameCount(actor: SessionUser, id: number, newName: string) {
  return write(actor, async (c) => {
    const s = await locked(c, id);
    await c.tx.stockCount.update({ where: { id }, data: { name: newName } });
    await log(c, "Stock count renamed", "Stock", s.number, newName);
    return oneCount(c, id);
  });
}

/** Removes the count and its history. The stock transactions it posted stay. */
export function deleteCount(actor: SessionUser, id: number) {
  return write(actor, async (c) => {
    const s = await locked(c, id);
    await c.tx.stockCount.delete({ where: { id } });
    await log(c, "Stock count deleted", "Stock", s.number, s.name);
    return null;
  });
}

export function addItems(actor: SessionUser, id: number, itemIds: number[]) {
  return write(actor, async (c) => {
    const s = await locked(c, id);
    const have = new Set(s.lines.map((l) => l.itemId));
    const added = (await chosen(c, itemIds)).filter((x) => !have.has(x));
    if (added.length) await c.tx.stockCountItem.createMany({ data: added.map((itemId) => ({ countId: id, itemId })) });
    return oneCount(c, id);
  });
}

export function removeItem(actor: SessionUser, id: number, itemId: number) {
  return write(actor, async (c) => {
    const line = (await locked(c, id)).lines.find((l) => l.itemId === itemId);
    if (!line) throw notFound();
    await c.tx.stockCountItem.delete({ where: { id: line.id } });
    return oneCount(c, id);
  });
}

/** Keeps (or clears) one typed count with the system stock of this moment. Nothing changes stock until saveStock. */
export function typeCount(actor: SessionUser, id: number, itemId: number, counted: number | null) {
  return write(actor, async (c) => {
    const line = (await locked(c, id)).lines.find((l) => l.itemId === itemId);
    if (!line) throw notFound();
    const item = counted === null ? null : (await lockItems(c.tx, [itemId])).get(itemId)!;
    if (item?.serialized) throw fail("BUSINESS_RULE_VIOLATION", e.countSerialized);
    const stock = item?.currentStock ?? null;
    await c.tx.stockCountItem.update({ where: { id: line.id }, data: { counted, systemStock: stock, countedAt: counted === null ? null : c.now } });
    return oneCount(c, id);
  });
}

/**
 * "Save": one ADJUSTMENT with every difference, or nothing at all; what was typed moves into the history and the
 * fields are empty again for the next time.
 */
export function saveStock(actor: SessionUser, id: number) {
  return write(actor, async (c) => {
    const s = await locked(c, id);
    const counted = s.lines.filter((l) => l.counted !== null && !l.item.serialized); // counted by unit instead (6.4)
    if (counted.length === 0) throw fail("BUSINESS_RULE_VIOLATION", e.countNothing);
    const differing = counted.filter((l) => l.counted !== l.systemStock);
    const changes = differing.map((l) => ({ itemId: l.itemId, change: l.counted! - l.systemStock! }));
    let transactionId: number | null = null;
    if (changes.length > 0) {
      const items = await lockItems(c.tx, changes.map((x) => x.itemId));
      const negative = changes.filter((x) => items.get(x.itemId)!.currentStock + x.change < 0).map((x) => items.get(x.itemId)!.name);
      const inactive = changes.filter((x) => items.get(x.itemId)!.status !== "Active").map((x) => items.get(x.itemId)!.name);
      if (negative.length || inactive.length) throw fail("BUSINESS_RULE_VIOLATION", e.countBlocked(negative.join(", "), inactive.join(", ")));
      // A correction posted after the count (another list, a manual adjustment, a void) may be this very difference:
      // applying it again would count it twice, so the item has to be counted again (human decision 2026-12-03).
      const corrected = [];
      for (const l of differing) {
        const later = await c.tx.stockTransactionItem.findFirst({
          where: { itemId: l.itemId, transaction: { type: { in: ["ADJUSTMENT", "REVERSAL"] }, createdAt: { gt: l.countedAt! } } },
          select: { id: true },
        });
        if (later) corrected.push(items.get(l.itemId)!.name);
      }
      if (corrected.length) throw fail("BUSINESS_RULE_VIOLATION", e.countCorrected(corrected.join(", ")));
      transactionId = await postTransaction(c, { type: "ADJUSTMENT", date: c.today, reason: t.stockCount.reason(s.name), lines: changes });
    }
    await c.tx.stockCountSave.create({
      data: {
        countId: id, savedById: actor.id, savedAt: c.now, transactionId,
        lines: { create: counted.map((l) => ({ itemId: l.itemId, systemStock: l.systemStock!, counted: l.counted! })) },
      },
    });
    await c.tx.stockCountItem.updateMany({ where: { countId: id }, data: { counted: null, systemStock: null, countedAt: null } });
    await log(c, "Stock count saved", "Stock", s.number, s.name);
    return oneCount(c, id);
  });
}
