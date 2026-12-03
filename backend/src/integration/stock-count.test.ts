// P5-T2: stock count (REQUIREMENT 5.3). One open session, differences against the stock at the time of counting,
// and one all-or-nothing adjustment.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { prisma } from "../db";
import { Client, ledgerMismatches, masterData, resetData, setupAccounts, startServer, TODAY } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let office: Awaited<ReturnType<typeof masterData>>;
let paper: number, pen: number, stapler: number, kettle: number, kitchen: number, tools: number;

beforeAll(async () => {
  await resetData();
  server = await startServer();
  ({ admin, staff } = await setupAccounts(server.base));
  office = await masterData(admin, [{ name: "Paper", stock: 12 }, { name: "Pen", stock: 4 }, { name: "Stapler", stock: 5 }]);
  [paper, pen, stapler] = office.itemIds;
  kitchen = (await admin.ok("POST", "/categories", { name: "Kitchen", code: "KIT" })).id;
  tools = (await admin.ok("POST", "/subcategories", { name: "Alat", code: "ALT" })).id;
  kettle = (await admin.ok("POST", "/items", { name: "Kettle", categoryId: kitchen, subcategoryId: tools, unit: "pcs", openingStock: 2, minimumStock: 1, lastPurchasePrice: 0, supplierId: null })).id;
  await prisma.item.update({ where: { id: paper }, data: { location: "Cabinet A" } });
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  for (const c of await prisma.stockCount.findMany({ where: { status: "Open" } })) await admin.ok("POST", `/stock-counts/${c.id}/cancel`);
});

const open = (body: object = { scope: "all" }) => admin.ok("POST", "/stock-counts", body);
const count = (id: number, itemId: number, counted: number | null) => admin.ok("PUT", `/stock-counts/${id}/items/${itemId}`, { counted });
const stockOf = async (id: number) => (await prisma.item.findUniqueOrThrow({ where: { id } })).currentStock;
const out = (itemId: number, quantity: number) => admin.ok("POST", "/stock/out", { date: TODAY, destination: "x", lines: [{ itemId, quantity }], notes: "" });
const adjust = (itemId: number, physical: number) => admin.ok("POST", "/stock/adjustment", { date: TODAY, itemId, physical, reason: "test" });
const ids = (c: { lines: { itemId: number }[] }) => c.lines.map((l) => l.itemId).sort((a, b) => a - b);

describe("stock count", () => {
  it("is for Admins only", async () => {
    const c = await open();
    for (const [method, path] of [["GET", "/stock-counts"], ["POST", "/stock-counts"], ["GET", `/stock-counts/${c.id}`], ["PUT", `/stock-counts/${c.id}/items/${paper}`],
      ["POST", `/stock-counts/${c.id}/approve`], ["POST", `/stock-counts/${c.id}/cancel`], ["GET", `/stock-counts/${c.id}/export`]]) {
      expect((await staff.call(method, path, method === "GET" ? undefined : { scope: "all", counted: 1 })).status, `${method} ${path}`).toBe(403);
    }
  });

  it("takes its items from the scope: all, area, type or location", async () => {
    for (const [body, expected, label] of [
      [{ scope: "all" }, [paper, pen, stapler, kettle], ""],
      [{ scope: "category", categoryId: kitchen }, [kettle], "Kitchen"],
      [{ scope: "subcategory", subcategoryId: tools }, [kettle], "Alat"],
      [{ scope: "location", location: "Cabinet A" }, [paper], "Cabinet A"],
    ] as const) {
      const c = await open(body);
      expect(c.number).toMatch(/^SO-\d{6}-\d{4}$/);
      expect([c.status, c.scope, c.scopeLabel]).toEqual(["Open", body.scope, label]);
      expect(ids(c)).toEqual(expected);
      await admin.ok("POST", `/stock-counts/${c.id}/cancel`);
    }
    expect((await admin.post("/stock-counts", { scope: "location", location: "Nowhere" })).body.error.code).toBe("VALIDATION_ERROR");
    expect((await admin.post("/stock-counts", { scope: "category" })).body.error.fields).toHaveProperty("categoryId");
  });

  it("allows only one open session, even when two are started at once", async () => {
    const results = await Promise.all([admin.post("/stock-counts", { scope: "all" }), admin.post("/stock-counts", { scope: "all" })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await admin.post("/stock-counts", { scope: "all" })).status).toBe(409);
    expect(await prisma.stockCount.count({ where: { status: "Open" } })).toBe(1);
  });

  it("adjusts once by the difference seen at counting time, keeping later movements", async () => {
    const [p0, n0, s0] = [await stockOf(paper), await stockOf(pen), await stockOf(stapler)];
    const c = await open();
    await count(c.id, paper, p0 - 2);
    await count(c.id, pen, n0); // matches
    const saved = await count(c.id, stapler, 9);
    expect(saved.totals).toEqual({ items: 4, counted: 3, differences: 2, matching: 1, notCounted: 1 });
    await out(paper, 3); // after the count: must stay deducted

    const done = await Promise.all([admin.post(`/stock-counts/${c.id}/approve`), admin.post(`/stock-counts/${c.id}/approve`)]);
    expect(done.map((r) => r.status).sort()).toEqual([200, 422]);
    expect([await stockOf(paper), await stockOf(pen), await stockOf(stapler)]).toEqual([p0 - 2 - 3, n0, 9]);
    const view = await admin.ok("GET", `/stock-counts/${c.id}`);
    expect([view.status, view.closedByName]).toEqual(["Approved", "Admin One"]);
    const tx = await prisma.stockTransaction.findUniqueOrThrow({ where: { id: view.transactionId }, include: { lines: true } });
    expect([tx.type, tx.number, tx.lines.length]).toEqual(["ADJUSTMENT", view.transactionNumber, 2]);
    expect(tx.reason).toContain(c.number);
    expect(await stockOf(stapler) - s0).toBe(9 - s0);
    expect((await admin.put(`/stock-counts/${c.id}/items/${pen}`, { counted: 1 })).status).toBe(422);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it("refuses the whole approval and names every item that would go negative or is inactive", async () => {
    await adjust(paper, 10);
    const c = await open();
    await count(c.id, paper, 2); // -8
    await count(c.id, pen, 6);
    await count(c.id, kettle, 3);
    await out(paper, 5); // 5 left, so -8 would go below zero
    await admin.ok("POST", `/items/${pen}/deactivate`);
    const kettleBefore = await stockOf(kettle);

    const r = await admin.post(`/stock-counts/${c.id}/approve`);
    expect(r.status).toBe(422);
    expect(r.body.error.message).toContain("Paper");
    expect(r.body.error.message).toContain("Pen");
    expect([await stockOf(paper), await stockOf(pen), await stockOf(kettle)]).toEqual([5, 4, kettleBefore]);
    expect((await admin.ok("GET", `/stock-counts/${c.id}`)).status).toBe("Open");
    await admin.ok("POST", `/items/${pen}/activate`);

    // Counting again takes the current stock, and a cleared entry is left alone.
    await count(c.id, paper, 4);
    await count(c.id, pen, null);
    await admin.ok("POST", `/stock-counts/${c.id}/approve`);
    expect([await stockOf(paper), await stockOf(pen), await stockOf(kettle)]).toEqual([4, 4, 3]);
  });

  it("needs a counted item, and posts nothing when everything matches", async () => {
    const c = await open();
    expect((await admin.post(`/stock-counts/${c.id}/approve`)).status).toBe(422);
    await count(c.id, kettle, await stockOf(kettle));
    const before = await prisma.stockTransaction.count();
    const done = await admin.ok("POST", `/stock-counts/${c.id}/approve`);
    expect([done.status, done.transactionId]).toEqual(["Approved", null]);
    expect(await prisma.stockTransaction.count()).toBe(before);
  });

  it("rejects bad counts and items outside the session", async () => {
    const c = await open({ scope: "category", categoryId: kitchen });
    for (const counted of [-1, 1.5, "2"]) expect((await admin.put(`/stock-counts/${c.id}/items/${kettle}`, { counted })).status).toBe(422);
    expect((await admin.put(`/stock-counts/${c.id}/items/${paper}`, { counted: 1 })).status).toBe(404);
  });

  it("keeps a counted item from being deleted, and exports the result", async () => {
    const extra = (await admin.ok("POST", "/items", { name: "Unused", categoryId: kitchen, subcategoryId: tools, unit: "pcs", openingStock: 0, minimumStock: 1, lastPurchasePrice: 0, supplierId: null })).id;
    const spare = (await admin.ok("POST", "/items", { name: "Spare", categoryId: kitchen, subcategoryId: tools, unit: "pcs", openingStock: 0, minimumStock: 1, lastPurchasePrice: 0, supplierId: null })).id;
    const c = await open({ scope: "category", categoryId: kitchen });
    await count(c.id, extra, 0);
    expect((await admin.del(`/items/${extra}`)).status).toBe(409);
    expect((await admin.del(`/items/${spare}`)).status).toBe(200); // never counted
    const file = await admin.get(`/stock-counts/${c.id}/export`);
    const wb = XLSX.read(Buffer.from(file.raw!));
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    expect(rows[0]).toEqual(["Code", "Item", "Unit", "System at count", "Counted", "Difference"]);
    expect(rows.find((r) => r[1] === "Unused")!.slice(3)).toEqual([0, 0, 0]);
    const list = (await admin.get("/stock-counts")).body.data;
    expect(list[0]).toMatchObject({ id: c.id, status: "Open", totals: { counted: 1 } });
    expect(list[0].lines).toBeUndefined();
    expect(office.itemIds).toHaveLength(3);
  });
});

describe("stock count of chosen items", () => {
  it("takes exactly the items picked, and labels the session with their names", async () => {
    const c = await open({ scope: "items", itemIds: [kettle, paper, kettle] });
    expect([c.scope, c.scopeLabel]).toEqual(["items", "Kettle, Paper"]);
    expect(ids(c)).toEqual([paper, kettle].sort((a, b) => a - b));
    await count(c.id, kettle, (await stockOf(kettle)) + 1);
    expect((await admin.put(`/stock-counts/${c.id}/items/${pen}`, { counted: 1 })).status).toBe(404);
  });

  it("refuses no items, unknown items and inactive items", async () => {
    await admin.ok("POST", `/items/${stapler}/deactivate`);
    for (const itemIds of [undefined, [], [999999], [paper, stapler], ["1"]]) {
      const r = await admin.post("/stock-counts", { scope: "items", itemIds });
      expect(r.body.error?.code, JSON.stringify(itemIds)).toBe("VALIDATION_ERROR");
    }
    expect(await prisma.stockCount.count({ where: { status: "Open" } })).toBe(0);
    await admin.ok("POST", `/items/${stapler}/activate`);
  });
});
