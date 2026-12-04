// Requirement 6.4 (rules confirmed 2026-12-04): serialized assets. The invariant under test everywhere: for a serialized
// item, the number of Available units is exactly its stock, and the ledger agrees.
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma } from "../db";
import { addUser, Client, ledgerMismatches, masterData, resetData, setupAccounts, startServer, TODAY, type Body } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let staffId: number;
let data: Awaited<ReturnType<typeof masterData>>;
let laptop: number;
let paper: number;

const inDays = (n: number) => new Date(Date.parse(TODAY) + n * 86_400_000).toISOString().slice(0, 10);
const units = async (item = laptop) => (await admin.ok("GET", `/items/${item}/assets`)) as Body[];
const unit = async (serial: string, item = laptop) => (await units(item)).find((u) => u.serial === serial)!;
const statuses = async () => Object.fromEntries((await units()).map((u) => [u.serial, u.status]));
const stock = async (item = laptop) => (await admin.ok("GET", `/items/${item}`)).currentStock as number;

/** Stock, units and ledger must always agree. */
async function consistent() {
  const available = (await units()).filter((u) => u.status === "Available").length;
  expect(await stock()).toBe(available);
  expect(await ledgerMismatches()).toEqual([]);
}

const code = async (r: Promise<{ status: number; body: Body }>) => (await r).body.error?.code;
const incoming = (lines: object[]) => ({ date: TODAY, supplierId: data.supplierId, notes: "", lines });
const outgoing = (lines: object[]) => ({ date: TODAY, destination: "Ruang", notes: "", lines });
const request = (quantity: number) => ({ borrowerId: staffId, lines: [{ itemId: laptop, quantity }], loanDate: TODAY, expectedReturnDate: inDays(5), purpose: "x", notes: "", submit: true });

beforeAll(async () => {
  await resetData();
  server = await startServer();
  ({ admin, staff, staffId } = await setupAccounts(server.base));
  data = await masterData(admin, [{ name: "Laptop", stock: 2 }, { name: "Kertas", stock: 5 }]);
  [laptop, paper] = data.itemIds;
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

test("marking needs exactly one serial per unit in stock, each different, and moves no stock", async () => {
  const mark = (serials: string[]) => admin.post(`/items/${laptop}/serialize`, { serials });
  expect(await code(mark(["A1"]))).toBe("VALIDATION_ERROR");
  expect(await code(mark(["A1", " a1 "]))).toBe("VALIDATION_ERROR"); // trimmed, case does not count
  const before = await prisma.stockTransaction.count();
  expect((await mark(["A1", "A2"])).status).toBe(200);
  expect(await prisma.stockTransaction.count()).toBe(before);
  expect(await statuses()).toEqual({ A1: "Available", A2: "Available" });
  expect((await admin.ok("GET", `/items/${laptop}`)).serialized).toBe(true);
  expect(await code(mark(["B1", "B2"]))).toBe("BUSINESS_RULE_VIOLATION"); // already marked
  await consistent();
});

test("every stock change on a serialized item must name its units", async () => {
  for (const r of [
    admin.post("/stock/in", incoming([{ itemId: laptop, quantity: 1, unitPrice: 1 }])),
    admin.post("/stock/out", outgoing([{ itemId: laptop, quantity: 1 }])),
    admin.post("/stock/adjustment", { date: TODAY, itemId: laptop, physical: 5, reason: "x" }),
  ]) expect(["VALIDATION_ERROR", "BUSINESS_RULE_VIOLATION"]).toContain(await code(r));
  await consistent();
  expect(await stock()).toBe(2);
});

test("incoming adds units, a used serial is refused, and voiding removes them so the number is free again", async () => {
  const line = (serials: string[]) => [{ itemId: laptop, quantity: serials.length, unitPrice: 10, serials, warrantyEnd: inDays(20) }];
  expect(await code(admin.post("/stock/in", incoming(line(["A3", "a1"]))))).toBe("CONFLICT");
  expect(await stock()).toBe(2); // nothing half done

  const tx = await admin.ok("POST", "/stock/in", incoming(line(["A3", "A4"])));
  expect((await admin.ok("GET", `/stock/transactions/${tx.id}`)).lines[0].serials).toEqual(["A3", "A4"]);
  expect(await unit("A3")).toMatchObject({ status: "Available", purchaseDate: TODAY, warranty: "soon" });
  await consistent();

  await admin.ok("POST", `/stock/transactions/${tx.id}/void`, { reason: "salah" });
  expect(Object.keys(await statuses()).sort()).toEqual(["A1", "A2"]);
  await admin.ok("POST", "/stock/in", incoming(line(["A3"])));
  await consistent();
});

test("outgoing retires the chosen units; voiding brings exactly those back", async () => {
  const a2 = await unit("A2");
  const tx = await admin.ok("POST", "/stock/out", outgoing([{ itemId: laptop, quantity: 1, assetIds: [a2.id] }]));
  expect((await statuses()).A2).toBe("Retired");
  expect(await code(admin.post("/stock/out", outgoing([{ itemId: laptop, quantity: 1, assetIds: [a2.id] }])))).toBe("BUSINESS_RULE_VIOLATION");
  await consistent();
  await admin.ok("POST", `/stock/transactions/${tx.id}/void`, { reason: "salah" });
  expect((await statuses()).A2).toBe("Available");
  await consistent();
});

test("a loan is requested by quantity, the Admin picks units at issue, and each unit comes back with its own condition", async () => {
  const loan = await staff.ok("POST", "/loans", request(3));
  await admin.ok("POST", `/loans/${loan.id}/approve`);
  const none = await admin.post(`/loans/${loan.id}/issue`);
  // No units at all (desktop, older web): the item is named and no field, so the client shows it.
  expect(none.body.error.message).toContain("Laptop");
  expect(none.body.error.fields ?? {}).toEqual({});
  const [a1, a2, a3] = [await unit("A1"), await unit("A2"), await unit("A3")];
  const lineId = (await admin.ok("GET", `/loans/${loan.id}`)).lines[0].id;
  await admin.ok("POST", `/loans/${loan.id}/issue`, { assets: [{ lineId, assetIds: [a1.id, a2.id, a3.id] }] });
  expect(await unit("A1")).toMatchObject({ status: "Borrowed", holderName: "Staff One" });
  // The borrower sees the serials they hold, and nothing else about units.
  expect((await staff.ok("GET", `/loans/${loan.id}`)).lines[0].units.map((u: Body) => u.serial)).toEqual(["A1", "A2", "A3"]);
  expect((await staff.get(`/items/${laptop}/assets`)).status).toBe(403);
  await consistent();

  const back = (assets: object[]) => ({ returnDate: TODAY, notes: "", lines: [{ lineId, assets }] });
  expect(await code(admin.post(`/loans/${loan.id}/return`, { returnDate: TODAY, notes: "", lines: [{ lineId, good: 1, damaged: 0, lost: 0 }] }))).toBe("BUSINESS_RULE_VIOLATION");
  await admin.ok("POST", `/loans/${loan.id}/return`, back([{ assetId: a1.id, condition: "good" }, { assetId: a2.id, condition: "damaged" }]));
  expect(await statuses()).toMatchObject({ A1: "Available", A2: "Damaged", A3: "Borrowed" });
  expect((await admin.ok("GET", `/loans/${loan.id}`)).lines[0]).toMatchObject({ good: 1, damaged: 1, lost: 0, outstanding: 1 });
  expect(await code(admin.post(`/loans/${loan.id}/return`, back([{ assetId: a1.id, condition: "good" }])))).toBe("BUSINESS_RULE_VIOLATION");
  await consistent();

  // An old client sends no lines: everything still out comes back as good.
  await admin.ok("POST", `/loans/${loan.id}/return`, { returnDate: TODAY, notes: "" });
  expect((await statuses()).A3).toBe("Available");
  await consistent();
});

test("status changes are adjustments with a reason; Retired is final and a loaned unit must be returned first", async () => {
  const set = (id: number, status: string) => admin.post(`/assets/${id}/status`, { status, reason: "cek" });
  const a2 = await unit("A2"); // damaged
  const before = await stock();
  expect((await set(a2.id, "Available")).status).toBe(200); // repaired
  expect(await stock()).toBe(before + 1);
  expect((await set(a2.id, "Lost")).status).toBe(200);
  expect((await set(a2.id, "Retired")).status).toBe(200); // no stock change, still recorded
  expect(await code(set(a2.id, "Available"))).toBe("BUSINESS_RULE_VIOLATION");
  const last = (await admin.ok("GET", "/stock/transactions?pageSize=1&sort=number:desc&type=ADJUSTMENT"))[0];
  expect(last.reason).toBe("cek");
  await consistent();

  await admin.ok("POST", `/items/${laptop}/assets`, { serials: ["A5"], reason: "ditemukan" });
  await consistent();
});

test("a void is refused once one of its units has moved again", async () => {
  const tx = await admin.ok("POST", "/stock/in", incoming([{ itemId: laptop, quantity: 1, unitPrice: 1, serials: ["B1"] }]));
  await admin.ok("POST", `/assets/${(await unit("B1")).id}/status`, { status: "Damaged", reason: "jatuh" });
  const r = await admin.post(`/stock/transactions/${tx.id}/void`, { reason: "salah" });
  expect(r.body.error.code).toBe("BUSINESS_RULE_VIOLATION");
  expect(r.body.error.message).toContain("B1");
  await consistent();
});

test("two issues racing for the same unit: one wins", async () => {
  const loans = [await staff.ok("POST", "/loans", request(1)), await staff.ok("POST", "/loans", request(1))];
  for (const l of loans) await admin.ok("POST", `/loans/${l.id}/approve`);
  const a1 = await unit("A1");
  const results = await Promise.all(loans.map(async (l) => {
    const lineId = (await admin.ok("GET", `/loans/${l.id}`)).lines[0].id;
    return admin.post(`/loans/${l.id}/issue`, { assets: [{ lineId, assetIds: [a1.id] }] });
  }));
  expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
  await consistent();
});

test("marking is refused while units are out or reserved, and can be undone only before anything moved", async () => {
  const loan = await staff.ok("POST", "/loans", { ...request(1), lines: [{ itemId: paper, quantity: 1 }] });
  await admin.ok("POST", `/loans/${loan.id}/approve`);
  const serials = ["K1", "K2", "K3", "K4", "K5"];
  expect(await code(admin.post(`/items/${paper}/serialize`, { serials }))).toBe("BUSINESS_RULE_VIOLATION");
  await admin.ok("POST", `/loans/${loan.id}/cancel`);
  await admin.ok("POST", `/items/${paper}/serialize`, { serials });
  expect((await admin.del(`/items/${paper}/serialize`)).status).toBe(200);
  expect((await admin.ok("GET", `/items/${paper}`)).serialized).toBe(false);
  expect(await units(paper)).toEqual([]);
  expect(await code(admin.del(`/items/${laptop}/serialize`))).toBe("BUSINESS_RULE_VIOLATION");
});

test("serial and notes can be corrected; serialized items stay out of stock counts and receipts need serials", async () => {
  const a1 = await unit("A1");
  await admin.ok("PUT", `/assets/${a1.id}`, { serial: "A1-fix", purchaseDate: null, warrantyEnd: inDays(-1), notes: "n" });
  expect(await unit("A1-fix")).toMatchObject({ warranty: "expired", notes: "n" });
  expect(await code(admin.put(`/assets/${a1.id}`, { serial: "a3", purchaseDate: null, warrantyEnd: null, notes: "" }))).toBe("CONFLICT");

  const count = await admin.ok("POST", "/stock-counts", { name: "Semua", scope: "all" });
  expect(count.lines.map((l: Body) => l.itemId)).not.toContain(laptop);
  expect(await code(admin.post(`/stock-counts/${count.id}/items`, { itemIds: [laptop] }))).toBe("VALIDATION_ERROR");

  const pr = await staff.ok("POST", "/purchase-requests", { requesterId: staffId, lines: [{ itemId: laptop, quantity: 1 }], reason: "x", neededBy: TODAY, notes: "", submit: true });
  await admin.ok("POST", `/purchase-requests/${pr.id}/approve`);
  const receive = (extra: object) => admin.post(`/purchase-requests/${pr.id}/receive`, { date: TODAY, supplierId: data.supplierId, notes: "", lines: [{ unitPrice: 1, ...extra }] });
  expect(await code(receive({}))).toBe("BUSINESS_RULE_VIOLATION");
  expect((await receive({ serials: ["x".repeat(65)] })).body.error.fields).toHaveProperty(["lines.0.serials"]);
  expect((await receive({ serials: ["C1"] })).status).toBe(200);
  await consistent();
});

test("Staff reach no unit endpoint", async () => {
  const { client } = await addUser(admin, server.base, "Staff Two", "staff2@test.example", "Staff");
  const a = await unit("C1");
  for (const r of [
    client.get(`/items/${laptop}/assets`), client.post(`/items/${laptop}/serialize`, { serials: [] }), client.post(`/items/${laptop}/assets`, { serials: ["Z"], reason: "x" }),
    client.put(`/assets/${a.id}`, {}), client.post(`/assets/${a.id}/status`, {}), client.del(`/items/${laptop}/serialize`),
  ]) expect((await r).status).toBe(403);
  expect(await staff.ok("GET", `/items/${laptop}`)).not.toHaveProperty("serialized");
});

test("reservations, CSV import and the reorder list keep working around serialized items", async () => {
  const free = (await admin.ok("GET", `/items/${laptop}`)).availableForLoan as number;
  const loan = await staff.ok("POST", "/loans", request(free));
  await admin.ok("POST", `/loans/${loan.id}/approve`); // everything reserved
  const [first] = (await units()).filter((u) => u.status === "Available");
  expect(await code(admin.post("/stock/out", outgoing([{ itemId: laptop, quantity: 1, assetIds: [first.id] }])))).toBe("INSUFFICIENT_STOCK");
  await admin.ok("POST", `/loans/${loan.id}/cancel`);

  const csv = "name,category,subcategory,unit,opening_stock\nMonitor,Elektronik Test,Perangkat Test,pcs,3";
  const cat = (await admin.ok("GET", "/categories"))[0].name;
  const sub = (await admin.ok("GET", "/subcategories"))[0].name;
  await admin.ok("POST", "/items/import", { csv: csv.replace("Elektronik Test", cat).replace("Perangkat Test", sub) });
  expect((await admin.ok("GET", "/items?search=Monitor"))[0].serialized).toBe(false); // imported items are ordinary
  await consistent();
});

test("an old list shows a newly marked item and skips it on Save; a movement from before the mark cannot be voided", async () => {
  const pen = (await admin.ok("POST", "/items", { name: "Pena", categoryId: data.categoryId, subcategoryId: data.subcategoryId, unit: "pcs", openingStock: 0, minimumStock: 0, lastPurchasePrice: 0, supplierId: null })).id as number;
  const list = await admin.ok("POST", "/stock-counts", { name: "Lama", scope: "items", itemIds: [pen, paper] });
  const tx = await admin.ok("POST", "/stock/in", incoming([{ itemId: pen, quantity: 1, unitPrice: 1 }]));
  await admin.ok("POST", `/items/${pen}/serialize`, { serials: ["P1"] });
  await admin.ok("PUT", `/stock-counts/${list.id}/items/${paper}`, { counted: 5 });
  const saved = await admin.ok("POST", `/stock-counts/${list.id}/save`);
  expect(saved.lines.find((l: Body) => l.itemId === pen).serialized).toBe(true);
  expect(saved.saves[0].lines.map((l: Body) => l.itemId)).toEqual([paper]);

  const r = await admin.post(`/stock/transactions/${tx.id}/void`, { reason: "salah" });
  expect(r.body.error.message).toContain("after this transaction");
  expect((await admin.del(`/items/${paper}/serialize`)).body.error.code).toBe("BUSINESS_RULE_VIOLATION"); // never marked
});

test("a lost unit stays out of stock, borrowed units block marking, a received new item is ordinary, and a voided receipt keeps the mark", async () => {
  const add = async (name: string, openingStock: number) =>
    (await admin.ok("POST", "/items", { name, categoryId: data.categoryId, subcategoryId: data.subcategoryId, unit: "pcs", openingStock, minimumStock: 0, lastPurchasePrice: 0, supplierId: null })).id as number;
  const radio = await add("Radio", 1);
  const loan = await staff.ok("POST", "/loans", { ...request(1), lines: [{ itemId: radio, quantity: 1 }] });
  await admin.ok("POST", `/loans/${loan.id}/approve`);
  await admin.ok("POST", `/loans/${loan.id}/issue`);
  expect(await code(admin.post(`/items/${radio}/serialize`, { serials: [] }))).toBe("BUSINESS_RULE_VIOLATION"); // borrowed

  const camera = await add("Kamera", 0);
  await admin.ok("POST", `/items/${camera}/serialize`, { serials: [] });
  const tx = await admin.ok("POST", "/stock/in", incoming([{ itemId: camera, quantity: 1, unitPrice: 1, serials: ["CAM-1"] }]));
  await admin.ok("POST", `/stock/transactions/${tx.id}/void`, { reason: "salah" });
  expect(await units(camera)).toEqual([]);
  expect(await code(admin.del(`/items/${camera}/serialize`))).toBe("BUSINESS_RULE_VIOLATION"); // stock has moved (rule 8)

  await admin.ok("POST", "/stock/in", incoming([{ itemId: camera, quantity: 1, unitPrice: 1, serials: ["CAM-1"] }]));
  const out = await staff.ok("POST", "/loans", { ...request(1), lines: [{ itemId: camera, quantity: 1 }] });
  await admin.ok("POST", `/loans/${out.id}/approve`);
  const [unitOut] = await units(camera);
  const lineId = (await admin.ok("GET", `/loans/${out.id}`)).lines[0].id;
  await admin.ok("POST", `/loans/${out.id}/issue`, { assets: [{ lineId, assetIds: [unitOut.id] }] });
  await admin.ok("POST", `/loans/${out.id}/return`, { returnDate: TODAY, notes: "", lines: [{ lineId, assets: [{ assetId: unitOut.id, condition: "lost" }] }] });
  expect((await units(camera))[0].status).toBe("Lost");
  expect(await stock(camera)).toBe(0);

  const pr = await staff.ok("POST", "/purchase-requests", { requesterId: staffId, lines: [{ itemId: null, quantity: 2, newItem: { name: "Tripod", categoryId: data.categoryId, subcategoryId: data.subcategoryId, unit: "pcs" } }], reason: "x", neededBy: TODAY, notes: "", submit: true });
  await admin.ok("POST", `/purchase-requests/${pr.id}/approve`);
  await admin.ok("POST", `/purchase-requests/${pr.id}/receive`, { date: TODAY, supplierId: data.supplierId, notes: "", lines: [{ unitPrice: 1, minimumStock: 0 }] });
  expect((await admin.ok("GET", "/items?search=Tripod"))[0].serialized).toBe(false);
  expect(await ledgerMismatches()).toEqual([]);
});
