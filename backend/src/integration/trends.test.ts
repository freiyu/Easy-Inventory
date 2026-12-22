// Requirement 6.2: consumption trends. Only OUT transactions that were not voided count; loans do not.
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma } from "../db";
import { masterData, resetData, setupAccounts, startServer, TODAY, type Body, type Client } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let ids: number[];

/** The date `n` days before today. */
const ago = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const out = (date: string, lines: [number, number][]) =>
  admin.ok("POST", "/stock/out", { date, destination: "Ruang", notes: "", lines: lines.map(([itemId, quantity]) => ({ itemId, quantity })) });

beforeAll(async () => {
  await resetData();
  server = await startServer();
  let staffId: number;
  ({ admin, staff, staffId } = await setupAccounts(server.base));
  ids = (await masterData(admin, [{ name: "Kertas", stock: 100 }, { name: "Tinta", stock: 50 }, { name: "Diam", stock: 5 }])).itemIds;
  const [paper, ink, idle] = ids;
  await out(TODAY, [[paper, 4], [ink, 30]]);
  await out(TODAY, [[paper, 5]]);
  await out(ago(200), [[paper, 20]]); // in the 12 months, outside the 90 days
  // Dated in the future (saved before such dates were refused): not part of any trend yet.
  const later = await out(TODAY, [[ink, 1]]);
  await prisma.stockTransaction.update({ where: { id: later.id }, data: { date: new Date(`${ago(-40)}T00:00:00Z`) } });
  const mistake = await out(TODAY, [[paper, 7], [idle, 1]]);
  await admin.ok("POST", `/stock/transactions/${mistake.id}/void`, { reason: "salah" });
  const loan = await staff.ok("POST", "/loans", { borrowerId: staffId, lines: [{ itemId: idle, quantity: 2 }], loanDate: TODAY, expectedReturnDate: TODAY, purpose: "x", notes: "", submit: true });
  await admin.ok("POST", `/loans/${loan.id}/approve`);
  await admin.ok("POST", `/loans/${loan.id}/issue`);
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

test("the most frequent items, counted in transactions", async () => {
  const data = await admin.ok("GET", "/trends");
  expect(data.months).toHaveLength(12);
  expect(data.months[11]).toBe(TODAY.slice(0, 7));
  expect(data.top.map((r: Body) => [r.itemName, r.transactions])).toEqual([["Kertas", 3], ["Tinta", 1]]);
  expect(data.item).toBeNull();
});

test("one item: quantity per month and when the stock would run out", async () => {
  const { item } = await admin.ok("GET", `/trends?itemId=${ids[0]}`);
  const perMonth = Object.fromEntries(item.monthly.map((m: Body) => [m.month, m.quantity]));
  expect(item.monthly).toHaveLength(12);
  expect(perMonth[TODAY.slice(0, 7)]).toBe(9);
  expect(perMonth[ago(200).slice(0, 7)]).toBe(20);
  expect(item.monthly.reduce((sum: number, m: Body) => sum + m.quantity, 0)).toBe(29);
  // 71 left, 9 went out in the last 90 days: 71 * 90 / 9
  expect([item.currentStock, item.outLast90, item.daysLeft]).toEqual([71, 9, 710]);
});

test("without outgoing data the forecast says nothing, and an unknown item is not found", async () => {
  expect((await admin.ok("GET", `/trends?itemId=${ids[2]}`)).item).toMatchObject({ outLast90: 0, daysLeft: null });
  expect((await admin.get("/trends?itemId=999999")).status).toBe(404);
  expect((await staff.get("/trends")).status).toBe(403);
});
