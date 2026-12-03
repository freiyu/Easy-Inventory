// P4-T4: loans due from today to 3 days ahead, on the dashboard, in the menu badge and on each loan.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../db";
import { addUser, Client, masterData, resetData, setupAccounts, startServer, TODAY } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
const ids: Record<string, number> = {};

const day = (n: number) => new Date(Date.parse(TODAY) + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  await resetData();
  server = await startServer();
  const accounts = await setupAccounts(server.base);
  ({ admin, staff } = accounts);
  const other = await addUser(admin, server.base, "Staff Two", "staff2@test.example", "Staff");
  const [item] = (await masterData(admin, [{ name: "Proyektor", stock: 20 }])).itemIds;

  const make = async (key: string, borrowerId: number, due: number, issue = true) => {
    const l = await admin.ok("POST", "/loans", {
      borrowerId, lines: [{ itemId: item, quantity: 1 }], loanDate: TODAY, expectedReturnDate: TODAY, purpose: "Rapat", notes: "", submit: true,
    });
    await admin.ok("POST", `/loans/${l.id}/approve`);
    if (issue) await admin.ok("POST", `/loans/${l.id}/issue`);
    // The API refuses past dates on a new loan, so the due date is moved in the database.
    await prisma.loan.update({ where: { id: l.id }, data: { loanDate: new Date(day(-10)), expectedReturnDate: new Date(day(due)) } });
    ids[key] = l.id;
  };
  await make("late", accounts.staffId, -1);
  await make("in3", accounts.staffId, 3);
  await make("today", other.id, 0);
  await make("in4", accounts.staffId, 4);
  await make("notIssued", accounts.staffId, 1, false);
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

describe("due soon", () => {
  it("lists due-soon loans on the Admin dashboard and counts them with the overdue ones in the badge", async () => {
    const d = await admin.ok("GET", "/dashboard/summary");
    expect(d.admin.dueSoonLoans.map((l: { id: number; dueInDays: number }) => [l.id, l.dueInDays])).toEqual([[ids.today, 0], [ids.in3, 3]]);
    expect(d.admin.dueSoonLoans[0].borrowerName).toBe("Staff Two");
    expect(d.admin.overdueLoans.map((l: { id: number }) => l.id)).toEqual([ids.late]);
    expect(d.badges.loans).toBe(3);
  });

  it("gives Staff a loan badge for their own loans only", async () => {
    const d = await staff.ok("GET", "/dashboard/summary");
    expect(d.badges).toEqual({ items: 0, loans: 2, purchases: 0 });
    expect(d.admin).toBeUndefined();
    const mine = Object.fromEntries(d.staff.activeLoans.map((l: { id: number; dueInDays: number | null }) => [l.id, l.dueInDays]));
    expect(mine).toEqual({ [ids.late]: null, [ids.in3]: 3, [ids.in4]: null, [ids.notIssued]: null });
  });

  it("puts dueInDays on the loan list and detail", async () => {
    expect((await admin.ok("GET", `/loans/${ids.in3}`)).dueInDays).toBe(3);
    const rows = (await admin.get("/loans?pageSize=100")).body.data;
    expect(rows.find((r: { id: number }) => r.id === ids.in4).dueInDays).toBeNull();
  });
});
