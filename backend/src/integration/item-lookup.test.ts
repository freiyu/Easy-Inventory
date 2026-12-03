// P6-T2: find an item by the code in its QR label (REQUIREMENT 5.4). Staff never get codes or stock numbers.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../db";
import { Client, masterData, resetData, setupAccounts, startServer, TODAY } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let projector: number;
let code: string;

beforeAll(async () => {
  await resetData();
  server = await startServer();
  let staffId: number;
  ({ admin, staff, staffId } = await setupAccounts(server.base));
  [projector] = (await masterData(admin, [{ name: "Proyektor", stock: 4 }])).itemIds;
  code = (await admin.ok("GET", `/items/${projector}`)).code;
  const loan = await staff.ok("POST", "/loans", { borrowerId: staffId, lines: [{ itemId: projector, quantity: 1 }], loanDate: TODAY, expectedReturnDate: TODAY, purpose: "x", notes: "", submit: true });
  await admin.ok("POST", `/loans/${loan.id}/approve`);
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

const find = (who: Client, value: string) => who.get(`/items/lookup?code=${encodeURIComponent(value)}`);

describe("item lookup by code", () => {
  it("gives Admin the item with its numbers, also when typed in lower case with spaces", async () => {
    for (const typed of [code, ` ${code.toLowerCase()} `]) {
      const r = await find(admin, typed);
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ id: projector, name: "Proyektor", code, currentStock: 4, reserved: 1, availableForLoan: 3, lendable: true, status: "Active" });
    }
  });

  it("gives Staff only what identifies the item and whether it is available", async () => {
    const r = await find(staff, code);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.data).sort()).toEqual(["categoryName", "id", "lendable", "name", "photoVersion", "status", "stockStatus", "subcategoryName", "unit"]);
    expect(JSON.stringify(r.body)).not.toContain(code);
  });

  it("says nothing can be borrowed when all stock is reserved, without sending a number", async () => {
    await prisma.item.update({ where: { id: projector }, data: { currentStock: 1 } }); // the one unit is reserved
    for (const who of [admin, staff]) expect((await find(who, code)).body.data.lendable).toBe(false);
    await prisma.item.update({ where: { id: projector }, data: { currentStock: 4 } });
  });

  it("hides an inactive item from Staff but not from Admin", async () => {
    await prisma.item.update({ where: { id: projector }, data: { status: "Inactive" } });
    expect((await find(staff, code)).status).toBe(404);
    expect((await find(admin, code)).body.data.status).toBe("Inactive");
  });

  it("answers 404 for an unknown code and refuses an empty or oversized one", async () => {
    for (const who of [admin, staff]) {
      expect((await find(who, "OFF-ELK-9999")).status).toBe(404);
      expect((await find(who, "  ")).body.error.code).toBe("VALIDATION_ERROR");
      expect((await find(who, "X".repeat(65))).body.error.code).toBe("VALIDATION_ERROR");
      expect((await who.get("/items/lookup?code=a&code=b")).body.error.code).toBe("VALIDATION_ERROR");
    }
    expect((await new Client(server.base).get(`/items/lookup?code=${code}`)).status).toBe(401);
  });
});
