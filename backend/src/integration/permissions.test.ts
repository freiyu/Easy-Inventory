// Every route of the router, as a visitor and as Staff (PRD 3.2, 6.7). The list is read from Express, so a route added
// later is treated as Admin only until it is named below.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../db";
import { api } from "../routes";
import { addUser, Client, masterData, resetData, setupAccounts, startServer, TODAY, type Body } from "./helpers";

const PUBLIC = ["GET /setup/status", "POST /setup/first-admin", "POST /auth/login", "POST /auth/logout", "GET /update/idle"];
const STAFF = [
  "GET /auth/me", "POST /auth/change-password", "GET /dashboard/summary",
  "GET /items", "GET /items/lookup", "GET /items/:id", "GET /items/:id/photo", "GET /categories", "GET /subcategories",
  ...["/loans", "/purchase-requests"].flatMap((p) => [`GET ${p}`, `GET ${p}/:id`, `POST ${p}`, `PUT ${p}/:id`, `POST ${p}/:id/submit`, `POST ${p}/:id/cancel`]),
];

const routes = (api.stack as unknown as { route?: { path: string; methods: Record<string, boolean> } }[])
  .flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`) : []));
const url = (route: string) => route.split(" ")[1].replace(":itemId", "1").replace(":type", "stock").replace(":id", "1");
const call = (who: Client, route: string) => who.call(route.split(" ")[0], url(route), route.startsWith("GET") ? undefined : {});

/** Every property name anywhere in a response. */
const keys = (v: Body): string[] =>
  Array.isArray(v) ? v.flatMap(keys) : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : [];

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let other: Client;
let item: number;
let code: string;
let loan: number;
let purchase: number;

beforeAll(async () => {
  await resetData();
  server = await startServer();
  let staffId: number;
  ({ admin, staff, staffId } = await setupAccounts(server.base));
  other = (await addUser(admin, server.base, "Staff Two", "staff2@test.example", "Staff")).client;
  const data = await masterData(admin, [{ name: "Proyektor", stock: 7 }]);
  [item] = data.itemIds;
  code = (await admin.ok("GET", `/items/${item}`)).code;
  loan = (await staff.ok("POST", "/loans", { borrowerId: staffId, lines: [{ itemId: item, quantity: 2 }], loanDate: TODAY, expectedReturnDate: TODAY, purpose: "x", notes: "", submit: true })).id;
  await admin.ok("POST", `/loans/${loan}/approve`);
  await admin.ok("POST", `/loans/${loan}/issue`);
  const line = (await admin.ok("GET", `/loans/${loan}`)).lines[0].id;
  await admin.ok("POST", `/loans/${loan}/return`, { returnDate: TODAY, notes: "", lines: [{ lineId: line, good: 1, damaged: 0, lost: 0 }] });
  purchase = (await staff.ok("POST", "/purchase-requests", { requesterId: staffId, lines: [{ itemId: item, quantity: 3 }], reason: "x", neededBy: TODAY, notes: "", submit: true })).id;
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

describe("permissions on every route", () => {
  it("knows every route named in the allow lists", () => {
    expect(routes.length).toBeGreaterThan(70);
    expect([...PUBLIC, ...STAFF].filter((r) => !routes.includes(r))).toEqual([]);
  });

  it("answers 401 to a visitor everywhere but the public routes", async () => {
    const visitor = new Client(server.base);
    const open: string[] = [];
    for (const r of routes.filter((r) => !PUBLIC.includes(r))) if ((await call(visitor, r)).status !== 401) open.push(r);
    expect(open).toEqual([]);
  });

  it("answers 403 to Staff on every Admin route", async () => {
    const open: string[] = [];
    for (const r of routes.filter((r) => !PUBLIC.includes(r) && !STAFF.includes(r))) if ((await call(staff, r)).status !== 403) open.push(r);
    expect(open).toEqual([]);
  });

  // availableForLoan is the one stock number Staff receive: the loan form needs it for its limit (PRD v10).
  it("sends Staff no price, supplier, item code or stock number", async () => {
    const paths = ["/auth/me", "/dashboard/summary", "/items", `/items/${item}`, `/items/lookup?code=${code}`, "/categories", "/subcategories",
      "/loans", `/loans/${loan}`, "/purchase-requests", `/purchase-requests/${purchase}`];
    for (const path of paths) {
      const r = await staff.get(path);
      expect(r.status, path).toBe(200);
      expect(keys(r.body.data).filter((k) => /price|cost|supplier|^code$|itemCode|currentStock|minimumStock|systemStock|reserved|movements|balance|quantityChange|openingStock|^stock$/i.test(k)), path).toEqual([]);
      // The item detail alone may carry the code, in `barcode`, to draw the QR label (BR-35).
      const { barcode, ...rest } = r.body.data;
      expect(barcode, path).toBe(path === `/items/${item}` ? code : undefined);
      const text = JSON.stringify(Array.isArray(r.body.data) ? r.body.data : rest);
      if (Array.isArray(r.body.data)) expect(r.body.data.length, `${path} is empty, so nothing was checked`).toBeGreaterThan(0);
      expect(text.includes(code), `${path} shows the item code`).toBe(false);
      expect(text.includes("Toko Test"), `${path} shows the supplier`).toBe(false);
    }
  });

  it("hides one Staff member's loans and requests from another", async () => {
    for (const path of [`/loans/${loan}`, `/purchase-requests/${purchase}`]) expect((await other.get(path)).status, path).toBe(404);
    for (const path of ["/loans", "/purchase-requests"]) expect((await other.get(path)).body.data, path).toEqual([]);
  });
});
