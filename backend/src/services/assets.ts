// Serialized assets (requirement 6.4): registration, the unit list and status changes. Stock still changes only through
// postTransaction, which also guards that Available units equal the stock.
import { warrantyState } from "../domain/rules";
import { fail, notFound } from "../http";
import { filterValue, type Query } from "../list";
import { t } from "../shared";
import { assertActive, lockItems, log, moveAssets, newUnits, postTransaction, toDate, write, ymdOrNull, type AssetStatus, type Ctx, type SessionUser } from "./core";

const e = t.errors;

export async function listAssets(c: Ctx, itemId: number, q: Query = {}) {
  if (!(await c.tx.item.findUnique({ where: { id: itemId }, select: { id: true } }))) throw notFound();
  const status = filterValue(q, "status");
  const rows = await c.tx.asset.findMany({
    where: { itemId, ...(status ? { status } : {}) },
    orderBy: { serial: "asc" },
    include: {
      loanItem: { select: { loanId: true, loan: { select: { number: true, borrower: { select: { name: true } } } } } },
      moves: { where: { OR: [{ transactionId: { not: null } }, { loanReturnId: { not: null } }] }, select: { id: true }, take: 1 },
    },
  });
  return rows.map((a) => ({
    id: a.id, serial: a.serial, status: a.status as AssetStatus, purchaseDate: ymdOrNull(a.purchaseDate), warrantyEnd: ymdOrNull(a.warrantyEnd),
    warranty: warrantyState(ymdOrNull(a.warrantyEnd), c.today), notes: a.notes,
    loanId: a.loanItem?.loanId ?? null, loanNumber: a.loanItem?.loan.number ?? "", holderName: a.loanItem?.loan.borrower.name ?? "",
    moved: a.moves.length > 0,
  }));
}

/** Marks an item as tracked per unit: one serial for every unit in stock, and no units out or reserved. Posts nothing. */
export function serializeItem(actor: SessionUser, itemId: number, serials: string[]) {
  return write(actor, async (c) => {
    const item = (await lockItems(c.tx, [itemId])).get(itemId)!;
    if (item.serialized) throw fail("BUSINESS_RULE_VIOLATION", e.assetAlready);
    const open = await c.tx.loanItem.findMany({
      where: { itemId, loan: { status: { in: ["Approved", "Borrowed"] } } },
      select: { quantity: true, loan: { select: { status: true } }, returned: { select: { good: true, damaged: true, lost: true } } },
    });
    if (open.some((l) => l.loan.status === "Approved" || l.quantity > l.returned.reduce((n, r) => n + r.good + r.damaged + r.lost, 0))) {
      throw fail("BUSINESS_RULE_VIOLATION", e.assetLoansOpen);
    }
    const ops = newUnits(item.currentStock, serials, "serials", {});
    const last = await c.tx.stockTransactionItem.aggregate({ where: { itemId }, _max: { id: true } });
    await c.tx.item.update({ where: { id: itemId }, data: { serialized: true, serializedAfter: last._max.id ?? 0 } });
    await moveAssets(c, itemId, ops, {});
    // Numbers typed on stock-count lists no longer apply.
    await c.tx.stockCountItem.updateMany({ where: { itemId }, data: { counted: null, systemStock: null, countedAt: null } });
    await log(c, "Item tracked by serial number", "Items", item.code);
    return listAssets(c, itemId);
  });
}

/** Undoes the mark while nothing has happened to any unit since. */
export function unserializeItem(actor: SessionUser, itemId: number) {
  return write(actor, async (c) => {
    const item = (await lockItems(c.tx, [itemId])).get(itemId)!;
    if (!item.serialized) throw fail("BUSINESS_RULE_VIOLATION", e.notSerialized(item.name));
    // The ledger is checked too: voiding a receipt deletes its units and their moves.
    const ledger = await c.tx.stockTransactionItem.findFirst({ where: { itemId, id: { gt: item.serializedAfter ?? 0 } }, select: { id: true } });
    if (ledger || (await listAssets(c, itemId)).some((a) => a.moved)) throw fail("BUSINESS_RULE_VIOLATION", e.assetHistory);
    await c.tx.asset.deleteMany({ where: { itemId } });
    await c.tx.item.update({ where: { id: itemId }, data: { serialized: false, serializedAfter: null } });
    await log(c, "Item serial tracking removed", "Items", item.code);
    return null;
  });
}

export function addAssets(actor: SessionUser, itemId: number, input: { serials: string[]; reason: string; warrantyEnd: string | null }) {
  return write(actor, async (c) => {
    const item = (await lockItems(c.tx, [itemId])).get(itemId)!;
    assertActive([item]);
    if (!item.serialized) throw fail("BUSINESS_RULE_VIOLATION", e.notSerialized(item.name));
    const assets = newUnits(input.serials.length, input.serials, "serials", { warrantyEnd: input.warrantyEnd });
    await postTransaction(c, { type: "ADJUSTMENT", date: c.today, reason: input.reason, lines: [{ itemId, change: assets.length, assets }] });
    await log(c, "Stock adjusted", "Stock", item.code, input.reason);
    return listAssets(c, itemId);
  });
}

async function unit(c: Ctx, id: number) {
  const found = await c.tx.asset.findUnique({ where: { id }, select: { itemId: true } });
  if (!found) throw notFound();
  const item = (await lockItems(c.tx, [found.itemId])).get(found.itemId)!;
  const asset = await c.tx.asset.findUnique({ where: { id } }); // read again under the item lock
  if (!asset) throw notFound();
  return { asset, item };
}

/** Typing mistakes can be corrected (rule 8). */
export function updateAsset(actor: SessionUser, id: number, input: { serial: string; purchaseDate: string | null; warrantyEnd: string | null; notes: string }) {
  return write(actor, async (c) => {
    const { asset, item } = await unit(c, id);
    if (await c.tx.asset.findFirst({ where: { itemId: item.id, serial: input.serial, id: { not: id } }, select: { id: true } })) throw fail("CONFLICT", e.serialTaken(input.serial));
    await c.tx.asset.update({
      where: { id },
      data: { serial: input.serial, notes: input.notes, purchaseDate: input.purchaseDate ? toDate(input.purchaseDate) : null, warrantyEnd: input.warrantyEnd ? toDate(input.warrantyEnd) : null },
    });
    await log(c, "Asset updated", "Items", item.code, asset.serial === input.serial ? input.serial : `${asset.serial} -> ${input.serial}`);
    return listAssets(c, item.id);
  });
}

/** One unit changes status: an ADJUSTMENT with a reason (rule 3), also when the stock number stays the same. */
export function setAssetStatus(actor: SessionUser, id: number, input: { status: "Available" | "Damaged" | "Lost" | "Retired"; reason: string }) {
  return write(actor, async (c) => {
    const { asset, item } = await unit(c, id);
    assertActive([item]);
    const from = asset.status as AssetStatus;
    if (from === "Retired") throw fail("BUSINESS_RULE_VIOLATION", e.assetRetired);
    if (from === "Borrowed") throw fail("BUSINESS_RULE_VIOLATION", e.assetOnLoan);
    if (from === input.status) throw fail("BUSINESS_RULE_VIOLATION", e.assetSame);
    const change = Number(input.status === "Available") - Number(from === "Available");
    await postTransaction(c, { type: "ADJUSTMENT", date: c.today, reason: input.reason, lines: [{ itemId: item.id, change, assets: [{ id, from: [from], to: input.status }] }] });
    await log(c, "Stock adjusted", "Stock", item.code, input.reason);
    return listAssets(c, item.id);
  });
}
