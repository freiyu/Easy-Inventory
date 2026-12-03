// P4-T3: a loan returned in parts, each unit good, damaged or lost (BR-10, v1.3). Only good units go back to stock.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { prisma } from "../db";
import { Client, ledgerMismatches, masterData, resetData, setupAccounts, startServer, TODAY } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let staffId: number;
let projector: number;
let cable: number;

beforeAll(async () => {
  await resetData();
  server = await startServer();
  ({ admin, staff, staffId } = await setupAccounts(server.base));
  [projector, cable] = (await masterData(admin, [{ name: "Proyektor", stock: 20 }, { name: "Kabel", stock: 40 }])).itemIds;
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

/** 3 projectors and 4 cables, issued. */
async function borrowed() {
  const made = await staff.ok("POST", "/loans", {
    borrowerId: staffId, lines: [{ itemId: projector, quantity: 3 }, { itemId: cable, quantity: 4 }],
    loanDate: TODAY, expectedReturnDate: TODAY, purpose: "Rapat", notes: "", submit: true,
  });
  await admin.ok("POST", `/loans/${made.id}/approve`);
  const loan = await admin.ok("POST", `/loans/${made.id}/issue`);
  return { id: loan.id as number, number: loan.number as string, p: loan.lines[0].id as number, c: loan.lines[1].id as number };
}
const stock = async () => (await prisma.item.findMany({ where: { id: { in: [projector, cable] } }, orderBy: { id: "asc" } })).map((i) => i.currentStock);
const returnTxCount = (loanId: number) => prisma.stockTransaction.count({ where: { loanId, type: "LOAN_RETURN" } });
const line = (lineId: number, good = 0, damaged = 0, lost = 0) => ({ lineId, good, damaged, lost });
const send = (id: number, lines?: unknown[], extra: object = {}) => admin.post(`/loans/${id}/return`, { returnDate: TODAY, notes: "", lines, ...extra });

describe("partial returns", () => {
  it("adds only good units to stock and completes when nothing is still out", async () => {
    const l = await borrowed();
    const [p0, c0] = await stock();

    const first = await admin.ok("POST", `/loans/${l.id}/return`, { returnDate: TODAY, notes: "first", lines: [line(l.p, 1), line(l.c, 2, 1)] });
    expect(first.status).toBe("Borrowed");
    expect(first.returnedAt).toBeNull();
    expect(await stock()).toEqual([p0 + 1, c0 + 2]);
    expect(first.lines.map((x: { good: number; damaged: number; lost: number; outstanding: number }) => [x.good, x.damaged, x.lost, x.outstanding]))
      .toEqual([[1, 0, 0, 2], [2, 1, 0, 1]]);

    // Damaged and lost only: recorded, no stock movement.
    await admin.ok("POST", `/loans/${l.id}/return`, { returnDate: TODAY, notes: "", lines: [line(l.p, 0, 1), line(l.c, 0, 0, 1)] });
    expect(await stock()).toEqual([p0 + 1, c0 + 2]);
    expect(await returnTxCount(l.id)).toBe(1);

    const done = await admin.ok("POST", `/loans/${l.id}/return`, { returnDate: TODAY, notes: "last", lines: [line(l.p, 1)] });
    expect(done.status).toBe("Completed");
    expect(done.returnedAt).toBe(TODAY);
    expect(done.returnNotes).toBe("last");
    expect(done.returns.map((r: { notes: string }) => r.notes)).toEqual(["first", "", "last"]);
    expect(done.returns[0].lines).toEqual([
      { lineId: l.p, itemName: "Proyektor", good: 1, damaged: 0, lost: 0 },
      { lineId: l.c, itemName: "Kabel", good: 2, damaged: 1, lost: 0 },
    ]);
    expect(done.returns[0].receivedByName).toBe("Admin One");
    expect((await send(l.id, [line(l.p, 1)])).body.error.code).toBe("BUSINESS_RULE_VIOLATION");
    expect((await staff.ok("GET", `/loans/${l.id}`)).returns).toHaveLength(3);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it("refuses more than is still out, an empty return, and lines that do not belong, changing nothing", async () => {
    const l = await borrowed();
    const other = await borrowed();
    await admin.ok("POST", `/loans/${l.id}/return`, { returnDate: TODAY, notes: "", lines: [line(l.c, 3)] });
    const before = await stock();

    const over = await send(l.id, [line(l.p, 1), line(l.c, 1, 1)]); // 1 cable still out
    expect(over.body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(over.body.error.fields)).toEqual(["lines.1.good"]);
    for (const bad of [[line(l.p)], [], [line(other.p, 1)], [line(l.p, 1), line(l.p, 1)], [line(l.p, -1, 2)]]) {
      expect((await send(l.id, bad)).body.error?.code).toBe("VALIDATION_ERROR");
    }
    expect(await stock()).toEqual(before);
    expect(await prisma.loanReturn.count({ where: { loanId: l.id } })).toBe(1);
    expect((await staff.post(`/loans/${l.id}/return`, { returnDate: TODAY, notes: "" })).status).toBe(403);
  });

  it("never records more than is out when two returns race", async () => {
    const l = await borrowed();
    const [p0] = await stock();
    const results = await Promise.all([send(l.id, [line(l.p, 2)]), send(l.id, [line(l.p, 2)])]);
    expect(results.map((r) => r.body.error?.code ?? "ok").sort()).toEqual(["VALIDATION_ERROR", "ok"]);
    expect((await stock())[0]).toBe(p0 + 2);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it("records a repeated clientRequestId once", async () => {
    const l = await borrowed();
    const [p0] = await stock();
    const again = () => send(l.id, [line(l.p, 1)], { clientRequestId: "return-1" });
    const results = await Promise.all([again(), again()]);
    results.push(await again());
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await stock())[0]).toBe(p0 + 1);
    expect(await prisma.loanReturn.count({ where: { loanId: l.id } })).toBe(1);
    // The same key on another loan is not treated as already done.
    const other = await borrowed();
    await admin.ok("POST", `/loans/${other.id}/return`, { returnDate: TODAY, notes: "", lines: [line(other.p, 1)], clientRequestId: "return-1" });
    expect(await prisma.loanReturn.count({ where: { loanId: other.id } })).toBe(1);
  });

  it("returns everything still out as good when no lines are sent (older clients)", async () => {
    const l = await borrowed();
    const [p0, c0] = await stock();
    await admin.ok("POST", `/loans/${l.id}/return`, { returnDate: TODAY, notes: "", lines: [line(l.p, 0, 1)] });
    const done = await admin.ok("POST", `/loans/${l.id}/return`, { returnDate: TODAY, notes: "" });
    expect(done.status).toBe("Completed");
    expect(await stock()).toEqual([p0 + 2, c0 + 4]);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it("puts good, damaged and lost in the loan report and its Excel export", async () => {
    const l = await borrowed();
    await admin.ok("POST", `/loans/${l.id}/return`, { returnDate: TODAY, notes: "", lines: [line(l.p, 1, 1), line(l.c, 2, 0, 1)] });
    const rows = (await admin.get("/reports/loans?pageSize=100")).body.data;
    expect(rows.find((r: { id: number }) => r.id === l.id)).toMatchObject({ good: 3, damaged: 1, lost: 1 });

    const file = await admin.get("/reports/loans/export");
    const wb = XLSX.read(Buffer.from(file.raw!));
    const sheet = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    expect(sheet[0].slice(-4)).toEqual(["Good", "Damaged", "Lost", "Status"]);
    expect(sheet.find((r) => r[0] === l.number)!.slice(-4, -1)).toEqual([3, 1, 1]);
  });
});
