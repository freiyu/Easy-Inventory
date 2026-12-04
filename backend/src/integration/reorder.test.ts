// Requirement 6.1: purchase request drafts from Low and Out items, one per preferred supplier.
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma } from "../db";
import { masterData, resetData, setupAccounts, startServer, TODAY, type Client } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let staffId: number;
let adminId: number;
let base: Awaited<ReturnType<typeof masterData>>;
let second: number;
const id: Record<string, number> = {};

beforeAll(async () => {
  await resetData();
  server = await startServer();
  ({ admin, staff, staffId, adminId } = await setupAccounts(server.base));
  base = await masterData(admin, []);
  second = (await admin.ok("POST", "/suppliers", { name: "Agen Dua" })).id;
  const add = async (name: string, stock: number, minimumStock: number, supplierId: number | null, status = "Active") => {
    id[name] = (await admin.ok("POST", "/items", {
      name, categoryId: base.categoryId, subcategoryId: base.subcategoryId, unit: "pcs", openingStock: stock, minimumStock, lastPurchasePrice: 1000, supplierId, status,
    })).id;
  };
  await add("Low", 3, 5, base.supplierId);
  await add("Out", 0, 4, second);
  await add("Loose", 1, 2, null);
  await add("Safe", 9, 2, base.supplierId);
  await add("Gone", 0, 4, base.supplierId, "Inactive");
  await add("Asked", 0, 3, base.supplierId);
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

const request = (itemId: number, submit: boolean) =>
  admin.ok("POST", "/purchase-requests", { requesterId: staffId, lines: [{ itemId, quantity: 1 }], reason: "x", neededBy: TODAY, notes: "", submit });
const draft = (lines: { itemId: number; quantity: number }[], extra: object = {}) =>
  ({ requesterId: staffId, reason: "Restock", neededBy: TODAY, notes: "", lines, ...extra });

test("the preview lists Low and Out items without an open request, grouped by supplier", async () => {
  const cancelled = await request(id.Low, true);
  await staff.ok("POST", `/purchase-requests/${cancelled.id}/cancel`); // its requester; a closed request does not cover the item
  await request(id.Asked, false); // a draft does

  const groups = await admin.ok("GET", "/purchase-requests/reorder");
  expect(groups.map((g: { supplierName: string; supplierId: number | null }) => [g.supplierName, g.supplierId])).toEqual([["Agen Dua", second], ["Toko Test", base.supplierId], ["-", null]]);
  expect(groups.flatMap((g: { lines: { itemName: string; quantity: number }[] }) => g.lines.map((l) => [l.itemName, l.quantity]))).toEqual([["Out", 8], ["Low", 7], ["Loose", 3]]);
});

test("an item that is already requested stops the whole batch", async () => {
  const before = await prisma.purchaseRequest.count();
  const r = await admin.post("/purchase-requests/reorder", draft([{ itemId: id.Low, quantity: 7 }, { itemId: id.Asked, quantity: 1 }]));
  expect(r.status).toBe(409);
  expect(r.body.error.message).toContain("Asked");
  expect(await prisma.purchaseRequest.count()).toBe(before);
});

test("one draft per supplier, once, with the supplier hidden from Staff", async () => {
  const body = draft([{ itemId: id.Low, quantity: 20 }, { itemId: id.Out, quantity: 8 }, { itemId: id.Loose, quantity: 3 }], { clientRequestId: "reorder-1" });
  const created = await admin.ok("POST", "/purchase-requests/reorder", body);
  expect(created).toHaveLength(3);
  expect(await admin.ok("POST", "/purchase-requests/reorder", body)).toEqual(created);

  const drafts = await Promise.all(created.map((p: { id: number }) => admin.ok("GET", `/purchase-requests/${p.id}`)));
  expect(drafts.map((p) => [p.status, p.supplierId, p.requesterId, p.lines.map((l: { itemName: string; quantity: number }) => `${l.itemName} ${l.quantity}`)])).toEqual([
    ["Draft", base.supplierId, staffId, ["Low 20"]], ["Draft", second, staffId, ["Out 8"]], ["Draft", null, staffId, ["Loose 3"]],
  ]);
  const seen = (await staff.get(`/purchase-requests/${created[0].id}`)).body.data;
  expect(seen).not.toHaveProperty("supplierId");
  expect(JSON.stringify(seen)).not.toContain("Toko Test");
  expect((await admin.ok("GET", "/purchase-requests/reorder"))).toEqual([]);
});

test("editing a draft drops the suggested supplier once the items no longer match it", async () => {
  const [p] = (await admin.ok("GET", "/purchase-requests?status=Draft&sort=number:asc")).filter((r: { supplierId: number | null }) => r.supplierId === second);
  const edit = (itemId: number) => staff.ok("PUT", `/purchase-requests/${p.id}`, { requesterId: staffId, lines: [{ itemId, quantity: 2 }], reason: "x", neededBy: TODAY, notes: "", submit: false });
  expect((await edit(id.Out), (await admin.ok("GET", `/purchase-requests/${p.id}`)).supplierId)).toBe(second);
  expect((await edit(id.Safe), (await admin.ok("GET", `/purchase-requests/${p.id}`)).supplierId)).toBeNull();
});

test("an Admin cancels a Staff member's draft, which puts its items back on the reorder list", async () => {
  const [p] = (await admin.ok("GET", "/purchase-requests?status=Draft")).filter((r: { supplierId: number | null }) => r.supplierId === base.supplierId && r.supplierId !== null);
  expect((await admin.ok("GET", `/purchase-requests/${p.id}`)).allowedActions).toEqual(["cancel"]);
  expect((await admin.ok("POST", `/purchase-requests/${p.id}/cancel`)).status).toBe("Cancelled");
});

test("an Admin approves a draft made in their own name once it is sent (BR-29)", async () => {
  await admin.ok("POST", "/items", { name: "Mine", categoryId: base.categoryId, subcategoryId: base.subcategoryId, unit: "pcs", openingStock: 0, minimumStock: 1, lastPurchasePrice: 0, supplierId: null });
  const [line] = (await admin.ok("GET", "/purchase-requests/reorder"))[0].lines;
  const [p] = await admin.ok("POST", "/purchase-requests/reorder", draft([{ itemId: line.itemId, quantity: 1 }], { requesterId: adminId }));
  await admin.ok("POST", `/purchase-requests/${p.id}/submit`);
  expect((await admin.ok("POST", `/purchase-requests/${p.id}/approve`)).status).toBe("Approved");
});
