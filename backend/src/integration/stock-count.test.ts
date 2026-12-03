// Live stock counts (REQUIREMENT 5.3, changed by the human 2026-12-03): named lists that are counted and saved again
// and again. Each save adjusts stock once and goes into the count's history.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { prisma } from "../db";
import { Client, ledgerMismatches, masterData, resetData, setupAccounts, startServer, TODAY } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let paper: number, pen: number, stapler: number, kettle: number, kitchen: number, tools: number;
let seq = 0;

beforeAll(async () => {
  await resetData();
  server = await startServer();
  ({ admin, staff } = await setupAccounts(server.base));
  [paper, pen, stapler] = (await masterData(admin, [{ name: "Paper", stock: 12 }, { name: "Pen", stock: 4 }, { name: "Stapler", stock: 5 }])).itemIds;
  kitchen = (await admin.ok("POST", "/categories", { name: "Kitchen", code: "KIT" })).id;
  tools = (await admin.ok("POST", "/subcategories", { name: "Alat", code: "ALT" })).id;
  kettle = await item("Kettle", 2);
  await prisma.item.update({ where: { id: paper }, data: { location: "Cabinet A" } });
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

const item = async (name: string, openingStock: number) =>
  (await admin.ok("POST", "/items", { name, categoryId: kitchen, subcategoryId: tools, unit: "pcs", openingStock, minimumStock: 1, lastPurchasePrice: 0, supplierId: null })).id as number;
const make = (body: object = {}) => admin.ok("POST", "/stock-counts", { name: `Count ${++seq}`, scope: "all", ...body });
const count = (id: number, itemId: number, counted: number | null) => admin.ok("PUT", `/stock-counts/${id}/items/${itemId}`, { counted });
const save = (id: number) => admin.ok("POST", `/stock-counts/${id}/save`);
const stockOf = async (id: number) => (await prisma.item.findUniqueOrThrow({ where: { id } })).currentStock;
const out = (itemId: number, quantity: number) => admin.ok("POST", "/stock/out", { date: TODAY, destination: "x", lines: [{ itemId, quantity }], notes: "" });
const adjust = (itemId: number, physical: number) => admin.ok("POST", "/stock/adjustment", { date: TODAY, itemId, physical, reason: "test" });
const ids = (c: { lines: { itemId: number }[] }) => c.lines.map((l) => l.itemId).sort((a, b) => a - b);

describe("stock counts", () => {
  it("are for Admins only", async () => {
    const c = await make();
    for (const [method, path] of [["GET", "/stock-counts"], ["POST", "/stock-counts"], ["GET", `/stock-counts/${c.id}`], ["PUT", `/stock-counts/${c.id}`],
      ["DELETE", `/stock-counts/${c.id}`], ["POST", `/stock-counts/${c.id}/items`], ["PUT", `/stock-counts/${c.id}/items/${paper}`],
      ["DELETE", `/stock-counts/${c.id}/items/${paper}`], ["POST", `/stock-counts/${c.id}/save`], ["GET", `/stock-counts/${c.id}/export`]]) {
      expect((await staff.call(method, path, method === "GET" ? undefined : { name: "x", scope: "all", counted: 1, itemIds: [pen] })).status, `${method} ${path}`).toBe(403);
    }
  });

  it("start with a name and the items of the chosen scope, and many can exist", async () => {
    for (const [body, expected] of [
      [{ scope: "all" }, [paper, pen, stapler, kettle]],
      [{ scope: "category", categoryId: kitchen }, [kettle]],
      [{ scope: "subcategory", subcategoryId: tools }, [kettle]],
      [{ scope: "location", location: "Cabinet A" }, [paper]],
      [{ scope: "items", itemIds: [kettle, paper, kettle] }, [paper, kettle]],
    ] as const) {
      const c = await make({ ...body, name: "  Disposables " + body.scope });
      expect(c.name).toBe(`Disposables ${body.scope}`);
      expect(c.number).toMatch(/^SO-\d{6}-\d{4}$/);
      expect(ids(c)).toEqual([...expected].sort((a, b) => a - b));
    }
    for (const bad of [{ name: "" }, { name: "x".repeat(101) }, { scope: "location", location: "Nowhere" }, { scope: "items", itemIds: [] }, { scope: "items", itemIds: [999999] }, { scope: "category" }]) {
      expect((await admin.post("/stock-counts", { name: "x", scope: "all", ...bad })).body.error?.code, JSON.stringify(bad)).toBe("VALIDATION_ERROR");
    }
  });

  it("save adjusts once by the difference seen at counting time, then starts empty again", async () => {
    await adjust(paper, 10);
    await adjust(stapler, 7);
    const c = await make({ scope: "items", itemIds: [paper, pen, stapler] });
    await count(c.id, paper, 8); // -2
    await count(c.id, pen, 4); // matches
    await count(c.id, stapler, 9); // +2
    await out(paper, 3); // after counting: stays deducted

    const results = await Promise.all([admin.post(`/stock-counts/${c.id}/save`), admin.post(`/stock-counts/${c.id}/save`)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    expect([await stockOf(paper), await stockOf(pen), await stockOf(stapler)]).toEqual([5, 4, 9]);

    const view = await admin.ok("GET", `/stock-counts/${c.id}`);
    expect(view.lines.every((l: { counted: number | null }) => l.counted === null)).toBe(true);
    expect(view.saves).toHaveLength(1);
    expect(view.saves[0].savedByName).toBe("Admin One");
    expect(view.saves[0].lines.map((l: { name: string; systemStock: number; counted: number; difference: number }) => [l.name, l.systemStock, l.counted, l.difference]))
      .toEqual([["Paper", 10, 8, -2], ["Pen", 4, 4, 0], ["Stapler", 7, 9, 2]]);
    const tx = await prisma.stockTransaction.findUniqueOrThrow({ where: { id: view.saves[0].transactionId }, include: { lines: true } });
    expect([tx.type, tx.number, tx.lines.length]).toEqual(["ADJUSTMENT", view.saves[0].transactionNumber, 2]);
    expect(tx.reason).toContain(c.name);

    // The same count is used again; everything matching records a save without a transaction.
    await count(c.id, pen, 4);
    const again = await save(c.id);
    expect(again.saves).toHaveLength(2);
    expect(again.saves[0].transactionId).toBeNull(); // newest first
    expect(await ledgerMismatches()).toEqual([]);
  });

  it("refuses the whole save and names every item that would go negative or is inactive", async () => {
    await adjust(paper, 10);
    await adjust(pen, 4 + 1);
    const c = await make();
    await count(c.id, paper, 2); // -8
    await count(c.id, pen, 9);
    await count(c.id, kettle, 7);
    await out(paper, 5);
    await admin.ok("POST", `/items/${pen}/deactivate`);
    const before = [await stockOf(paper), await stockOf(pen), await stockOf(kettle)];

    const r = await admin.post(`/stock-counts/${c.id}/save`);
    expect(r.status).toBe(422);
    expect(r.body.error.message).toContain("Paper");
    expect(r.body.error.message).toContain("Pen");
    expect([await stockOf(paper), await stockOf(pen), await stockOf(kettle)]).toEqual(before);
    const view = await admin.ok("GET", `/stock-counts/${c.id}`);
    expect([view.saves.length, view.totals.counted]).toEqual([0, 3]); // nothing lost
    await admin.ok("POST", `/items/${pen}/activate`);
  });

  it("refuses to apply a difference twice: stock adjusted or voided after counting means count again", async () => {
    const twice = await item("Twice", 10);
    const [a, b] = [await make({ scope: "items", itemIds: [twice] }), await make({ scope: "items", itemIds: [twice] })];
    await count(a.id, twice, 8);
    await count(b.id, twice, 8);
    await save(a.id);
    const refused = await admin.post(`/stock-counts/${b.id}/save`);
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toContain("Twice");
    expect(await stockOf(twice)).toBe(8);
    await count(b.id, twice, 8); // counted again: it matches now
    await save(b.id);
    expect(await stockOf(twice)).toBe(8);

    // A manual adjustment, and a void of it, are corrections too.
    await count(a.id, twice, 6);
    await adjust(twice, 7);
    expect((await admin.post(`/stock-counts/${a.id}/save`)).status).toBe(422);
    await count(a.id, twice, 6);
    const manual = await prisma.stockTransaction.findFirstOrThrow({ where: { type: "ADJUSTMENT" }, orderBy: { id: "desc" } });
    await admin.ok("POST", `/stock/transactions/${manual.id}/void`, { reason: "salah" });
    expect((await admin.post(`/stock-counts/${a.id}/save`)).status).toBe(422);
    expect(await stockOf(twice)).toBe(8);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it("let items be added and removed, and the name changed", async () => {
    const c = await make({ scope: "items", itemIds: [paper] });
    const added = await admin.ok("POST", `/stock-counts/${c.id}/items`, { itemIds: [pen, paper] });
    expect(ids(added)).toEqual([paper, pen]);
    await count(c.id, pen, 1);
    const removed = await admin.ok("DELETE", `/stock-counts/${c.id}/items/${pen}`);
    expect(ids(removed)).toEqual([paper]);
    expect((await admin.put(`/stock-counts/${c.id}/items/${pen}`, { counted: 1 })).status).toBe(404);
    expect((await admin.ok("PUT", `/stock-counts/${c.id}`, { name: "Renamed" })).name).toBe("Renamed");
    expect((await admin.put(`/stock-counts/${c.id}`, { name: " " })).body.error.code).toBe("VALIDATION_ERROR");
  });

  it("need a counted item to save, and reject bad counts", async () => {
    const c = await make();
    expect((await admin.post(`/stock-counts/${c.id}/save`)).status).toBe(422);
    for (const counted of [-1, 1.5, "2"]) expect((await admin.put(`/stock-counts/${c.id}/items/${kettle}`, { counted })).status).toBe(422);
  });

  it("keep a counted item from being deleted, export the history, and can be deleted", async () => {
    const used = await item("Used", 0);
    const spare = await item("Spare", 0);
    const c = await make({ scope: "items", itemIds: [used, spare] });
    await count(c.id, used, 3);
    expect((await admin.del(`/items/${used}`)).status).toBe(409); // a count in progress
    const saved = await save(c.id);
    await adjust(used, 0);
    expect((await admin.del(`/items/${used}`)).status).toBe(409); // in the history
    expect((await admin.del(`/items/${spare}`)).status).toBe(200); // never counted

    const file = await admin.get(`/stock-counts/${c.id}/export`);
    const wb = XLSX.read(Buffer.from(file.raw!));
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    expect(rows[0]).toEqual(["Date", "Code", "Item", "Unit", "System at count", "Counted", "Difference"]);
    expect(rows[1].slice(2)).toEqual(["Used", "pcs", 0, 3, 3]);

    const listed = (await admin.get("/stock-counts?pageSize=100")).body.data.find((x: { id: number }) => x.id === c.id);
    expect(listed).toMatchObject({ name: c.name, totals: { items: 1, counted: 0 }, saveCount: 1 });
    expect(listed.lastSavedAt).toBeTruthy();

    expect((await admin.del(`/stock-counts/${c.id}`)).status).toBe(200);
    expect((await admin.get(`/stock-counts/${c.id}`)).status).toBe(404);
    // The adjustment it posted stays in the ledger.
    expect(await prisma.stockTransaction.count({ where: { id: saved.saves[0].transactionId } })).toBe(1);
  });
});
