// Loans (PRD 4.6, 6.2, BR-07 to BR-13, BR-19, BR-20, BR-24). Returns may be partial (BR-10, v1.3).
// Who may do what is decided once, by loanActions (domain/rules.ts); every write checks it.
import type { Prisma } from "../db";
import { availableForLoan, daysOverdue, dueInDays, loanActions, loanDisplayStatus, returnFloor, totalsByItem, type LoanAction } from "../domain/rules";
import { fail, forbidden, notFound } from "../http";
import { filterId, filterValue, paged, searchRows, type Query } from "../list";
import type { LoanInput, ReturnInput } from "../schemas";
import { dayDiff, t, type LoanDisplayStatus, type LoanStatus } from "../shared";
import {
  assertActive, iso, isAdmin, isoOrNull, localDay, lockItems, lockRow, log, nextNumber, once, postTransaction, reader, requestKey, reservedByItem, moveAssets, pickedUnits, type AssetOp,
  toDate, write, ymd, ymdOrNull, type Ctx, type SessionUser,
} from "./core";

const e = t.errors;
const name = { select: { name: true } } as const;
const loanInclude = {
  borrower: name, approvedBy: name, issuedBy: name, receivedBy: name,
  lines: {
    orderBy: { id: "asc" },
    include: { item: { select: { name: true, unit: true, currentStock: true, serialized: true } }, assets: { where: { status: "Borrowed" }, orderBy: { id: "asc" }, select: { id: true, serial: true } } },
  },
  returns: { orderBy: { id: "asc" }, include: { receivedBy: name, lines: { orderBy: { loanItemId: "asc" } } } },
} satisfies Prisma.LoanInclude;
type LoanRow = Prisma.LoanGetPayload<{ include: typeof loanInclude }>;

type Counts = { good: number; damaged: number; lost: number };
const NOTHING: Counts = { good: 0, damaged: 0, lost: 0 };
const units = (x: Counts) => x.good + x.damaged + x.lost;

/** What has come back so far, per loan line. */
export function returnedByLine(rows: (Counts & { loanItemId: number })[]) {
  const sum = new Map<number, Counts>();
  for (const r of rows) {
    const s = sum.get(r.loanItemId) ?? NOTHING;
    sum.set(r.loanItemId, { good: s.good + r.good, damaged: s.damaged + r.damaged, lost: s.lost + r.lost });
  }
  return sum;
}

function loanDto(c: Ctx, l: LoanRow, reserved: Map<number, number>) {
  const status = l.status as LoanStatus;
  const expected = ymd(l.expectedReturnDate);
  const back = returnedByLine(l.returns.flatMap((r) => r.lines));
  const lines = l.lines.map((x) => ({
    id: x.id, itemId: x.itemId, itemName: x.item.name, unit: x.item.unit, quantity: x.quantity,
    ...(back.get(x.id) ?? NOTHING), outstanding: x.quantity - units(back.get(x.id) ?? NOTHING),
    // The units out on this line (6.4): the borrower sees their own serials, nothing else about units.
    serialized: x.item.serialized, units: x.assets,
    // Admin only: stock on hand and what can still be lent (BR-07). Staff never get stock numbers.
    ...(isAdmin(c) ? { currentStock: x.item.currentStock, availableForLoan: availableForLoan(x.item.currentStock, reserved.get(x.itemId) ?? 0) } : {}),
  }));
  return {
    id: l.id, number: l.number, borrowerId: l.borrowerId, status, loanDate: ymd(l.loanDate), expectedReturnDate: expected,
    purpose: l.purpose, notes: l.notes, rejectReason: l.rejectReason,
    approvedBy: l.approvedById, approvedAt: isoOrNull(l.approvedAt), issuedBy: l.issuedById, issuedAt: isoOrNull(l.issuedAt),
    returnedAt: ymdOrNull(l.returnedAt), receivedBy: l.receivedById, returnNotes: l.returnNotes,
    createdAt: iso(l.createdAt), updatedAt: iso(l.updatedAt),
    borrowerName: l.borrower.name, approvedByName: l.approvedBy?.name ?? "-", issuedByName: l.issuedBy?.name ?? "-", receivedByName: l.receivedBy?.name ?? "-",
    displayStatus: loanDisplayStatus(status, expected, c.today), daysOverdue: daysOverdue(status, expected, c.today), dueInDays: dueInDays(status, expected, c.today),
    returnFloor: returnFloor(ymd(l.loanDate), l.issuedAt ? localDay(l.issuedAt) : null),
    itemsSummary: lines.map((x) => `${x.itemName} x${x.quantity}`).join(", "),
    lines,
    returns: l.returns.map((r) => ({
      id: r.id, returnDate: ymd(r.returnDate), receivedByName: r.receivedBy?.name ?? "-", notes: r.notes,
      lines: r.lines.map((x) => ({ lineId: x.loanItemId, itemName: l.lines.find((y) => y.id === x.loanItemId)!.item.name, good: x.good, damaged: x.damaged, lost: x.lost })),
    })),
    allowedActions: loanActions({ status, borrowerId: l.borrowerId }, c.actor),
  };
}

/** Staff see only their own loans (PRD 3.2); anything else looks like it does not exist. */
const visibleWhere = (c: Ctx): Prisma.LoanWhereInput => (isAdmin(c) ? {} : { borrowerId: c.actor.id });

// The status tabs: "Borrowed" includes overdue loans, "closed" is Rejected plus Cancelled.
const inTab = (s: LoanDisplayStatus, v: string) =>
  v === "closed" ? s === "Rejected" || s === "Cancelled" : v === "Borrowed" ? s === "Borrowed" || s === "Overdue" : s === v;

export async function listLoans(c: Ctx, q: Query) {
  const where: Prisma.LoanWhereInput = visibleWhere(c);
  const borrowerId = filterId(q, "borrowerId");
  if (isAdmin(c) && borrowerId) where.borrowerId = borrowerId;
  const from = filterValue(q, "from"), to = filterValue(q, "to");
  if (from || to) where.loanDate = { gte: from ? toDate(from) : undefined, lte: to ? toDate(to) : undefined };
  const [loans, reserved] = await Promise.all([c.tx.loan.findMany({ where, include: loanInclude }), isAdmin(c) ? reservedByItem(c.tx) : new Map()]);
  let rows = loans.map((l) => loanDto(c, l, reserved));
  const status = filterValue(q, "status");
  if (status) rows = rows.filter((l) => inTab(l.displayStatus, status));
  rows = searchRows(rows, q, (l) => [l.number, l.borrowerName, l.purpose, ...l.lines.map((x) => x.itemName)]);
  return paged(rows, q, {
    number: (r) => r.number, borrower: (r) => r.borrowerName, loanDate: (r) => r.loanDate, expected: (r) => r.expectedReturnDate, status: (r) => r.displayStatus,
  }, "number:desc");
}

export async function oneLoan(c: Ctx, id: number) {
  const l = await c.tx.loan.findFirst({ where: { id, ...visibleWhere(c) }, include: loanInclude });
  if (!l) throw notFound();
  return loanDto(c, l, isAdmin(c) ? await reservedByItem(c.tx, l.lines.map((x) => x.itemId)) : new Map());
}

// ---------------------------------------------------------------------- checks

/** Borrower active, Staff only for themselves, items exist and are active (BR-24). */
async function checkBasics(c: Ctx, input: LoanInput) {
  const borrower = await c.tx.user.findUnique({ where: { id: input.borrowerId } });
  if (!borrower || borrower.status !== "Active") throw fail("VALIDATION_ERROR", e.fix, { borrowerId: t.validation.selectBorrower });
  if (!isAdmin(c) && borrower.id !== c.actor.id) throw forbidden();
  const items = await c.tx.item.findMany({ where: { id: { in: input.lines.map((l) => l.itemId) } } });
  if (items.length !== new Set(input.lines.map((l) => l.itemId)).size) throw notFound();
  assertActive(items);
}

/** BR-08: quantity <= available for loan, re-checked under the item locks inside the transaction. */
async function checkAvailable(c: Ctx, lines: { itemId: number; quantity: number }[], excludeLoanId?: number) {
  const items = await lockItems(c.tx, lines.map((l) => l.itemId));
  assertActive(items.values());
  const reserved = await reservedByItem(c.tx, [...items.keys()], excludeLoanId);
  for (const [itemId, qty] of totalsByItem(lines)) {
    const avail = availableForLoan(items.get(itemId)!.currentStock, reserved.get(itemId) ?? 0);
    if (qty > avail) {
      const msg = e.insufficient(avail);
      throw fail("INSUFFICIENT_STOCK", msg, { [`lines.${lines.findIndex((l) => l.itemId === itemId)}.quantity`]: msg });
    }
  }
}

const VERB: Record<LoanAction, [string, LoanStatus]> = {
  edit: ["edited", "Draft"], submit: ["submitted", "Draft"], cancel: ["cancelled", "Pending Approval"], approve: ["approved", "Pending Approval"],
  reject: ["rejected", "Pending Approval"], issue: ["issued", "Approved"], return: ["returned", "Borrowed"],
};

/** Locks the loan, loads it (only if this user may see it) and checks that the action is allowed now. */
async function load(c: Ctx, id: number, action: LoanAction) {
  await lockRow(c.tx, "loans", id);
  const loan = await c.tx.loan.findFirst({ where: { id, ...visibleWhere(c) }, include: { lines: true } });
  if (!loan) throw notFound();
  const status = loan.status as LoanStatus;
  if (!loanActions({ status, borrowerId: loan.borrowerId }, c.actor).includes(action)) {
    if (action === "reject" && loan.borrowerId === c.actor.id) throw fail("BUSINESS_RULE_VIOLATION", e.selfApprove);
    if (action === "cancel" && status === "Borrowed") throw fail("BUSINESS_RULE_VIOLATION", e.cancelBorrowed);
    const [verb, need] = VERB[action];
    const stateOk = action === "cancel" ? ["Draft", "Pending Approval", "Approved"].includes(status) : status === need;
    throw stateOk ? forbidden() : fail("BUSINESS_RULE_VIOLATION", e.loanState(verb, t.status.loan[need]));
  }
  return loan;
}

// ---------------------------------------------------------------------- writes

const lineData = (input: LoanInput) => input.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity }));

export function createLoan(actor: SessionUser, input: LoanInput) {
  const find = async (k: string) => {
    const l = await reader(actor).tx.loan.findUnique({ where: { clientRequestId: requestKey(actor, k)! }, select: { id: true } });
    return l?.id ?? null;
  };
  const create = () => write(actor, async (c) => {
    await checkBasics(c, input);
    if (input.submit) await checkAvailable(c, input.lines);
    const loan = await c.tx.loan.create({
      data: {
        number: await nextNumber(c.tx, "LN", c.today), borrowerId: input.borrowerId, status: input.submit ? "Pending Approval" : "Draft",
        loanDate: toDate(input.loanDate), expectedReturnDate: toDate(input.expectedReturnDate), purpose: input.purpose, notes: input.notes,
        rejectReason: "", returnNotes: "", clientRequestId: requestKey(actor, input.clientRequestId), lines: { create: lineData(input) },
      },
    });
    await log(c, input.submit ? "Loan submitted" : "Loan draft saved", "Loans", loan.number);
    return loan.id;
  });
  return once(input.clientRequestId, find, create).then((id) => oneLoan(reader(actor), id));
}

export function updateLoanDraft(actor: SessionUser, id: number, input: LoanInput) {
  return write(actor, async (c) => {
    const loan = await load(c, id, "edit");
    await checkBasics(c, input);
    if (input.submit) await checkAvailable(c, input.lines);
    await c.tx.loanItem.deleteMany({ where: { loanId: id } });
    await c.tx.loan.update({
      where: { id },
      data: {
        borrowerId: input.borrowerId, loanDate: toDate(input.loanDate), expectedReturnDate: toDate(input.expectedReturnDate),
        purpose: input.purpose, notes: input.notes, status: input.submit ? "Pending Approval" : "Draft", lines: { create: lineData(input) },
      },
    });
    await log(c, input.submit ? "Loan submitted" : "Loan draft saved", "Loans", loan.number);
    return oneLoan(c, id);
  });
}

export function submitLoan(actor: SessionUser, id: number) {
  return write(actor, async (c) => {
    const loan = await load(c, id, "submit");
    await checkAvailable(c, loan.lines);
    await c.tx.loan.update({ where: { id }, data: { status: "Pending Approval" } });
    await log(c, "Loan submitted", "Loans", loan.number);
    return oneLoan(c, id);
  });
}

/** Cancelling an Approved loan releases its reservation, because reservations are computed (PRD 6.1). */
export function cancelLoan(actor: SessionUser, id: number) {
  return write(actor, async (c) => {
    const loan = await load(c, id, "cancel");
    await c.tx.loan.update({ where: { id }, data: { status: "Cancelled" } });
    await log(c, "Loan cancelled", "Loans", loan.number);
    return oneLoan(c, id);
  });
}

/** Approval reserves the quantities (PRD 4.6); stock changes at issue (BR-09). */
export function approveLoan(actor: SessionUser, id: number) {
  return write(actor, async (c) => {
    const loan = await load(c, id, "approve");
    await checkAvailable(c, loan.lines, loan.id);
    await c.tx.loan.update({ where: { id }, data: { status: "Approved", approvedById: actor.id, approvedAt: c.now } });
    await log(c, "Loan approved", "Loans", loan.number);
    return oneLoan(c, id);
  });
}

export function rejectLoan(actor: SessionUser, id: number, reason: string) {
  return write(actor, async (c) => {
    const loan = await load(c, id, "reject");
    await c.tx.loan.update({ where: { id }, data: { status: "Rejected", rejectReason: reason, approvedById: actor.id, approvedAt: c.now } });
    await log(c, "Loan rejected", "Loans", loan.number, reason);
    return oneLoan(c, id);
  });
}

/** BR-08, BR-09: stock decreases at issue, checked against current stock inside the transaction. */
export function issueLoan(actor: SessionUser, id: number, picks: { lineId: number; assetIds: number[] }[] = []) {
  return write(actor, async (c) => {
    const loan = await load(c, id, "issue");
    const items = await lockItems(c.tx, loan.lines.map((l) => l.itemId));
    assertActive(items.values());
    await postTransaction(c, {
      type: "LOAN_ISSUE", date: c.today, loanId: loan.id, notes: loan.number,
      lines: loan.lines.map((l) => ({
        itemId: l.itemId, change: -l.quantity,
        assets: items.get(l.itemId)!.serialized
          ? pickedUnits(l.quantity, picks.find((p) => p.lineId === l.id)?.assetIds, `assets.${l.id}`, { from: ["Available"], to: "Borrowed", loanItemId: l.id })
          : undefined,
      })),
    });
    await c.tx.loan.update({ where: { id }, data: { status: "Borrowed", issuedById: actor.id, issuedAt: c.now } });
    await log(c, "Loan issued", "Loans", loan.number);
    return oneLoan(c, id);
  });
}

/**
 * BR-10, BR-11, BR-20: one return, possibly partial. Only good units go back to stock; the loan is Completed when
 * nothing is still out.
 */
export function returnLoan(actor: SessionUser, id: number, input: ReturnInput) {
  return write(actor, async (c) => {
    // BR-19: a repeated request must answer even when it completed the loan; the row lock serializes the two.
    await lockRow(c.tx, "loans", id);
    const key = requestKey(actor, input.clientRequestId);
    if (key && (await c.tx.loanReturn.findFirst({ where: { loanId: id, clientRequestId: key } }))) return oneLoan(c, id);
    const loan = await load(c, id, "return");
    if (input.returnDate < returnFloor(ymd(loan.loanDate), loan.issuedAt ? localDay(loan.issuedAt) : null)) {
      throw fail("VALIDATION_ERROR", e.fix, { returnDate: t.validation.returnBeforeLoan });
    }
    if (dayDiff(c.today, input.returnDate) > 0) throw fail("VALIDATION_ERROR", e.fix, { returnDate: t.validation.returnInFuture });

    const back = returnedByLine(await c.tx.loanReturnItem.findMany({ where: { loanReturn: { loanId: id } } }));
    const out = new Map(loan.lines.map((l) => [l.id, l.quantity - units(back.get(l.id) ?? NOTHING)]));
    const items = await lockItems(c.tx, loan.lines.map((l) => l.itemId));
    // Serialized lines (6.4): the counts come from the named units; without any lines, every unit still out comes back good.
    const held = await c.tx.asset.findMany({ where: { status: "Borrowed", loanItemId: { in: loan.lines.map((l) => l.id) } }, select: { id: true, loanItemId: true } });
    const given = input.lines ?? loan.lines.map((l) => ({
      lineId: l.id, good: out.get(l.id)!, damaged: 0, lost: 0,
      assets: items.get(l.itemId)!.serialized ? held.filter((a) => a.loanItemId === l.id).map((a) => ({ assetId: a.id, condition: "good" as const })) : undefined,
    }));
    const lines = given.map((x, i) => {
      const line = loan.lines.find((l) => l.id === x.lineId);
      if (!line || !items.get(line.itemId)!.serialized) return { ...x, assets: undefined };
      const named = x.assets ?? [];
      if (named.length === 0 && units(x) > 0) throw fail("VALIDATION_ERROR", e.assetsRequired(items.get(line.itemId)!.name), { [`lines.${i}.assets`]: e.assetsRequired(items.get(line.itemId)!.name) });
      if (new Set(named.map((a) => a.assetId)).size !== named.length) throw fail("VALIDATION_ERROR", e.serialDuplicate, { [`lines.${i}.assets`]: e.serialDuplicate });
      const count = (condition: string) => named.filter((a) => a.condition === condition).length;
      return { ...x, assets: named, good: count("good"), damaged: count("damaged"), lost: count("lost") };
    });
    const seen = new Set<number>();
    lines.forEach((x, i) => {
      const left = out.get(x.lineId);
      if (left === undefined || seen.has(x.lineId)) throw fail("VALIDATION_ERROR", e.fix, { [`lines.${i}.lineId`]: t.validation.selectItem });
      if (units(x) > left) {
        const msg = t.validation.returnTooMany(left);
        throw fail("VALIDATION_ERROR", msg, { [`lines.${i}.good`]: msg });
      }
      seen.add(x.lineId);
    });
    const filled = lines.filter((x) => units(x) > 0);
    if (filled.length === 0) throw fail("VALIDATION_ERROR", t.validation.returnNothing, { lines: t.validation.returnNothing });

    const itemOf = (lineId: number) => loan.lines.find((l) => l.id === lineId)!.itemId;
    const unitMoves = (x: (typeof filled)[number], conditions: ("good" | "damaged" | "lost")[]): AssetOp[] =>
      (x.assets ?? []).filter((a) => conditions.includes(a.condition)).map((a) => ({
        id: a.assetId, from: ["Borrowed"], heldBy: x.lineId, to: a.condition === "good" ? "Available" : a.condition === "damaged" ? "Damaged" : "Lost",
      }));
    const good = filled.filter((x) => x.good > 0);
    if (good.length > 0) {
      await postTransaction(c, {
        type: "LOAN_RETURN", date: input.returnDate, loanId: loan.id, notes: loan.number,
        lines: good.map((x) => ({ itemId: itemOf(x.lineId), change: x.good, assets: unitMoves(x, ["good"]) })),
      });
    }
    const record = await c.tx.loanReturn.create({
      data: {
        loanId: id, returnDate: toDate(input.returnDate), receivedById: actor.id, notes: input.notes, clientRequestId: key,
        lines: { create: filled.map((x) => ({ loanItemId: x.lineId, good: x.good, damaged: x.damaged, lost: x.lost })) },
      },
    });
    // Damaged and lost units never touch stock; their status changes with the return record.
    for (const x of filled) await moveAssets(c, itemOf(x.lineId), unitMoves(x, ["damaged", "lost"]), { loanReturnId: record.id });
    const stillOut = [...out.values()].reduce((n, q) => n + q, 0) - filled.reduce((n, x) => n + units(x), 0);
    if (stillOut === 0) {
      await c.tx.loan.update({ where: { id }, data: { status: "Completed", returnedAt: toDate(input.returnDate), receivedById: actor.id, returnNotes: input.notes } });
    }
    await log(c, stillOut === 0 ? "Loan returned" : "Loan partly returned", "Loans", loan.number);
    return oneLoan(c, id);
  });
}
