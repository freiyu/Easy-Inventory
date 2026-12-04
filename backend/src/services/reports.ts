// Dashboard, expense summary, the three reports and the Excel exports (PRD 4.1, 4.7 to 4.9, 7.5).
import XLSX from "xlsx";
import { DUE_SOON_DAYS, daysOverdue, dueInDays, forecastDays, loanDisplayStatus, monthsBetween, safeCell, stockStatus } from "../domain/rules";
import { fail, notFound } from "../http";
import { ALL_ROWS, filterId, filterValue, paged, searchRows, type Query } from "../list";
import { monthKey, t, type LoanStatus } from "../shared";
import { isAdmin, localDay, log, num, reservedByItem, toDate, ymd, ymdOrNull, type Ctx } from "./core";
import { oneCount } from "./counts";
import { itemRows, listItems } from "./master";
import { ledger } from "./stock";

const STOCK_ORDER = { Out: 0, Low: 1, Safe: 2 };
const briefInclude = { borrower: { select: { name: true } }, lines: { orderBy: { id: "asc" }, include: { item: { select: { name: true } } } } } as const;
type BriefRow = { id: number; number: string; borrower: { name: string }; status: string; expectedReturnDate: Date; lines: { quantity: number; item: { name: string } }[] };

const loanBrief = (c: Ctx, l: BriefRow) => {
  const expected = ymd(l.expectedReturnDate);
  const status = l.status as LoanStatus;
  return {
    id: l.id, number: l.number, borrowerName: l.borrower.name, summary: l.lines.map((x) => `${x.item.name} x${x.quantity}`).join(", "), expectedReturnDate: expected,
    dueInDays: dueInDays(status, expected, c.today), status: loanDisplayStatus(status, expected, c.today), daysOverdue: daysOverdue(status, expected, c.today),
  };
};

// ---------------------------------------------------------------- trends (requirement 6.2)

/**
 * The 10 items that went out most often in the last 12 months (counted in transactions: units differ), and for one
 * item its quantity per month and a run-out forecast. Consumption is posted OUT only: no voided ones, no loans.
 */
export async function trends(c: Ctx, q: Query) {
  const [year, month] = c.today.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 12, 1)); // eleven months before this one
  const months = monthsBetween(monthKey(ymd(first)), monthKey(c.today));
  const out = { transaction: { type: "OUT", status: "Posted", date: { gte: first, lte: toDate(c.today) } } };
  const itemId = filterId(q, "itemId");
  const [lines, one] = await Promise.all([
    c.tx.stockTransactionItem.findMany({
      where: out,
      select: { itemId: true, transactionId: true, quantityChange: true, transaction: { select: { date: true } }, item: { select: { name: true, unit: true } } },
    }),
    itemId ? c.tx.item.findUnique({ where: { id: itemId }, select: { id: true, name: true, unit: true, currentStock: true } }) : null,
  ]);
  if (itemId && !one) throw notFound();

  const used = new Map<number, { name: string; unit: string; transactions: Set<number> }>();
  for (const l of lines) {
    const row = used.get(l.itemId) ?? { ...l.item, transactions: new Set<number>() };
    used.set(l.itemId, row);
    row.transactions.add(l.transactionId);
  }
  const top = [...used]
    .map(([id, r]) => ({ itemId: id, itemName: r.name, unit: r.unit, transactions: r.transactions.size }))
    .sort((a, b) => b.transactions - a.transactions || a.itemName.localeCompare(b.itemName))
    .slice(0, 10);
  if (!one) return { months, top, item: null };

  const mine = lines.filter((l) => l.itemId === one.id);
  const since90 = toDate(c.today).getTime() - 89 * 86_400_000; // today and the 89 days before
  const quantity = (rows: typeof mine) => rows.reduce((sum, l) => sum - l.quantityChange, 0);
  const outLast90 = quantity(mine.filter((l) => l.transaction.date.getTime() >= since90));
  return {
    months, top,
    item: {
      itemId: one.id, itemName: one.name, unit: one.unit, currentStock: one.currentStock,
      monthly: months.map((m) => ({ month: m, quantity: quantity(mine.filter((l) => monthKey(ymd(l.transaction.date)) === m)) })),
      outLast90, daysLeft: forecastDays(one.currentStock, outLast90),
    },
  };
}

// ---------------------------------------------------------------- dashboard

export async function dashboardSummary(c: Ctx) {
  const today = toDate(c.today);
  const overdueWhere = { status: "Borrowed", expectedReturnDate: { lt: today } };
  const dueSoonWhere = { status: "Borrowed", expectedReturnDate: { gte: today, lte: new Date(today.getTime() + DUE_SOON_DAYS * 86_400_000) } };
  if (!isAdmin(c)) {
    // Staff: own loans and how many items can be requested; no stock numbers, no money (PRD 3.2).
    const [mine, items, reserved] = await Promise.all([
      c.tx.loan.findMany({ where: { borrowerId: c.actor.id, status: { in: ["Pending Approval", "Approved", "Borrowed"] } }, include: briefInclude, orderBy: { id: "desc" } }),
      c.tx.item.findMany({ where: { status: "Active" }, select: { id: true, currentStock: true } }),
      reservedByItem(c.tx),
    ]);
    const active = mine.map((l) => loanBrief(c, l));
    const overdue = active.filter((l) => l.status === "Overdue");
    return {
      // The Loans menu badge: overdue plus due soon, own loans only (v1.3).
      badges: { items: 0, loans: overdue.length + active.filter((l) => l.dueInDays !== null).length, purchases: 0 },
      staff: {
        activeLoans: active, overdueCount: overdue.length, overdueFirst: overdue[0] ?? null,
        requestable: items.filter((i) => i.currentStock - (reserved.get(i.id) ?? 0) > 0).length, activeItems: items.length,
      },
    };
  }
  const [items, statusCounts, overdueLoans, dueSoonLoans, purchasesPending, loansPendingForMe] = await Promise.all([
    c.tx.item.findMany({ where: { status: "Active" }, select: { id: true, name: true, currentStock: true, minimumStock: true, category: { select: { name: true } } } }),
    c.tx.loan.groupBy({ by: ["status"], where: { status: { in: ["Pending Approval", "Approved", "Borrowed"] } }, _count: true }),
    c.tx.loan.findMany({ where: overdueWhere, include: briefInclude, orderBy: { expectedReturnDate: "asc" } }),
    c.tx.loan.findMany({ where: dueSoonWhere, include: briefInclude, orderBy: { expectedReturnDate: "asc" } }),
    c.tx.purchaseRequest.count({ where: { status: "Pending Approval", requesterId: { not: c.actor.id } } }),
    c.tx.loan.count({ where: { status: "Pending Approval", borrowerId: { not: c.actor.id } } }),
  ]);
  const stock = { Safe: 0, Low: 0, Out: 0 };
  for (const i of items) stock[stockStatus(i.currentStock, i.minimumStock)]++;
  const count = (s: string) => statusCounts.find((r) => r.status === s)?._count ?? 0;
  const loans = { pending: count("Pending Approval"), approved: count("Approved"), borrowed: count("Borrowed"), overdue: overdueLoans.length, active: 0 };
  loans.active = loans.pending + loans.approved + loans.borrowed;
  return {
    badges: { items: stock.Low + stock.Out, loans: overdueLoans.length + dueSoonLoans.length, purchases: purchasesPending },
    admin: {
      pendingApprovals: loansPendingForMe + purchasesPending,
      stock, attention: stock.Low + stock.Out, loans,
      needsAttention: items
        .filter((i) => stockStatus(i.currentStock, i.minimumStock) !== "Safe")
        .sort((a, b) => a.currentStock - b.currentStock)
        .slice(0, 6)
        .map((i) => ({ id: i.id, name: i.name, categoryName: i.category.name, currentStock: i.currentStock, minimumStock: i.minimumStock, stockStatus: stockStatus(i.currentStock, i.minimumStock) })),
      overdueLoans: overdueLoans.map((l) => loanBrief(c, l)),
      dueSoonLoans: dueSoonLoans.map((l) => loanBrief(c, l)),
    },
  };
}

// ----------------------------------------------------------------- expenses

/** PRD 4.7: line totals of posted (not voided) IN transactions in the period, at most 12 months. */
export async function expenseSummary(c: Ctx, q: Query) {
  const from = filterValue(q, "from"), to = filterValue(q, "to");
  const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (!isDate(from) || !isDate(to)) {
    throw fail("VALIDATION_ERROR", t.errors.fix, { from: t.validation.required(t.common.from), to: t.validation.required(t.common.to) });
  }
  if (to! < from!) throw fail("VALIDATION_ERROR", t.expenses.rangeInvalid, { to: t.expenses.rangeInvalid });
  const keys = monthsBetween(monthKey(from!), monthKey(to!));
  if (keys.length > 12) throw fail("VALIDATION_ERROR", t.expenses.rangeTooLong, { to: t.expenses.rangeTooLong });
  const ins = await c.tx.stockTransaction.findMany({
    where: { type: "IN", status: "Posted", date: { gte: toDate(from!), lte: toDate(to!) } },
    select: { date: true, lines: { select: { total: true } } },
  });
  const months = keys.map((k) => {
    const inMonth = ins.filter((x) => monthKey(ymd(x.date)) === k);
    return { month: k, count: inMonth.length, value: inMonth.reduce((n, x) => n + x.lines.reduce((m, l) => m + (num(l.total) ?? 0), 0), 0) };
  });
  return { total: months.reduce((n, r) => n + r.value, 0), count: ins.length, months };
}

// ------------------------------------------------------------------ reports

export async function stockReport(c: Ctx, q: Query) {
  const categoryId = filterId(q, "categoryId");
  const subcategoryId = filterId(q, "subcategoryId");
  let rows = await itemRows(c.tx, { status: "Active", ...(categoryId ? { categoryId } : {}), ...(subcategoryId ? { subcategoryId } : {}) }, true);
  const status = filterValue(q, "stockStatus");
  if (status) rows = rows.filter((i) => i.stockStatus === status);
  rows = searchRows(rows, q, (i) => [i.name, i.code]);
  return paged(rows, q, {
    code: (r) => r.code ?? "", name: (r) => r.name, category: (r) => r.categoryName, subcategory: (r) => r.subcategoryName, unit: (r) => r.unit,
    stock: (r) => r.currentStock ?? 0, minimum: (r) => r.minimumStock ?? 0, status: (r) => STOCK_ORDER[r.stockStatus],
  }, "code:asc");
}

export const movementsReport = (c: Ctx, q: Query) => ledger(c, q, { report: true });

export async function loansReport(c: Ctx, q: Query) {
  const from = filterValue(q, "from"), to = filterValue(q, "to");
  const loans = await c.tx.loan.findMany({
    where: from || to ? { loanDate: { gte: from ? toDate(from) : undefined, lte: to ? toDate(to) : undefined } } : {},
    include: { returns: { select: { lines: true } }, ...briefInclude },
  });
  const total = (rows: { good: number; damaged: number; lost: number }[], k: "good" | "damaged" | "lost") => rows.reduce((n, x) => n + x[k], 0);
  let rows = loans.map((l) => ({
    good: total(l.returns.flatMap((r) => r.lines), "good"), damaged: total(l.returns.flatMap((r) => r.lines), "damaged"), lost: total(l.returns.flatMap((r) => r.lines), "lost"),
    id: l.id, number: l.number, borrowerName: l.borrower.name, summary: l.lines.map((x) => `${x.item.name} x${x.quantity}`).join(", "),
    loanDate: ymd(l.loanDate), expectedReturnDate: ymd(l.expectedReturnDate), returnedAt: ymdOrNull(l.returnedAt),
    status: loanDisplayStatus(l.status as LoanStatus, ymd(l.expectedReturnDate), c.today),
  }));
  const status = filterValue(q, "status");
  if (status) rows = rows.filter((r) => r.status === status);
  rows = searchRows(rows, q, (r) => [r.number, r.borrowerName, r.summary]);
  return paged(rows, q, {
    number: (r) => r.number, borrower: (r) => r.borrowerName, loanDate: (r) => r.loanDate,
    expected: (r) => r.expectedReturnDate, returned: (r) => r.returnedAt ?? "", status: (r) => r.status,
  }, "number:desc");
}

// --------------------------------------------------------------- Excel export

/** Every row of a list in one query, with the same filters and sort (PRD 7.5: exports respect the active filters). */
async function allRows<T>(list: (q: Query) => Promise<{ rows: T[] }>, q: Query): Promise<T[]> {
  return (await list({ ...q, page: 1, pageSize: ALL_ROWS })).rows;
}

/** PRD 4.9: dates are real date cells, not text. "YYYY-MM-DD" is a calendar day, so it is kept as UTC midnight. */
const day = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : "");

function workbook(sheet: string, header: string[], rows: unknown[][]): Buffer {
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows.map((r) => r.map(safeCell))], { cellDates: true, UTC: true, dateNF: "yyyy-mm-dd" });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31));
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });
}

const ic = t.items, rc = t.reports;

/** PRD 4.12: every export is logged. */
const logExport = (c: Ctx, what: string) => log(c, "Excel exported", "Reports", what);

export async function exportItems(c: Ctx, q: Query) {
  const rows = await allRows((p) => listItems(c, p), q);
  await logExport(c, "items");
  return workbook(t.nav.items, [ic.colCode, ic.colName, ic.colCategory, t.fields.subcategory, ic.colUnit, ic.colStock, ic.colMinimum, ic.stockStatusFilter, t.fields.lastPrice, ic.colSupplier, ic.colLocation, t.fields.status],
    rows.map((r) => [
      r.code, r.name, r.categoryName, r.subcategoryName, r.unit, r.currentStock, r.minimumStock, t.status.stockAdmin[r.stockStatus], r.lastPurchasePrice,
      r.supplierId ? r.supplierName : "", r.location, t.status.active[r.status as "Active" | "Inactive"],
    ]));
}

export async function exportReport(c: Ctx, type: string, q: Query) {
  if (["stock", "movements", "loans"].includes(type)) await logExport(c, `report ${type}`);
  if (type === "stock") {
    const rows = await allRows((p) => stockReport(c, p), q);
    return workbook(rc.stockCaption, [rc.colCode, rc.colItem, rc.colCategory, t.fields.subcategory, rc.colUnit, rc.colStock, rc.colMinimum, rc.colStatus],
      rows.map((r) => [r.code, r.name, r.categoryName, r.subcategoryName, r.unit, r.currentStock, r.minimumStock, t.status.stockAdmin[r.stockStatus]]));
  }
  if (type === "movements") {
    const rows = await allRows((p) => movementsReport(c, p), q);
    return workbook(rc.movementsCaption, [rc.colDate, rc.colItem, rc.colType, rc.colChange, rc.colBalance, rc.colUser, rc.colRef],
      rows.map((r) => [day(r.date), r.itemName, t.status.txType[r.type], r.quantityChange, r.balanceAfter, r.userName, r.number]));
  }
  if (type === "loans") {
    const rows = await allRows((p) => loansReport(c, p), q);
    return workbook(rc.loansCaption, [rc.colLoan, rc.colBorrower, rc.colItem, rc.colLoanDate, rc.colExpected, rc.colReturned, rc.colGood, rc.colDamaged, rc.colLost, rc.colStatus],
      rows.map((r) => [r.number, r.borrowerName, r.summary, day(r.loanDate), day(r.expectedReturnDate), day(r.returnedAt), r.good, r.damaged, r.lost, t.status.loan[r.status]]));
  }
  throw fail("NOT_FOUND", t.errors.notFound);
}

export async function exportCount(c: Ctx, id: number): Promise<Buffer> {
  const s = await oneCount(c, id);
  const sc = t.stockCount;
  await logExport(c, `stock count ${s.number}`);
  return workbook(s.number, [sc.colDate, sc.colCode, sc.colItem, sc.colUnit, sc.colSystem, sc.colCounted, sc.colDifference],
    s.saves.flatMap((x) => x.lines.map((l) => [day(localDay(new Date(x.savedAt))), l.code, l.name, l.unit, l.systemStock, l.counted, l.difference])));
}
